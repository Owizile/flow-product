import { test } from "node:test";
import assert from "node:assert/strict";
import { CodexAdapter, TransportInterrupted } from "../src/core/harness";
import type { RpcClient } from "../src/core/rpc";
import type { FlowEvent } from "../src/shared/model";

class ScriptedRpc {
  onNotification: (m: string, p: any) => void = () => {};
  onDisconnect: (e: Error) => void = () => {};
  onRequest: (m: string, p: any) => Promise<any> = async () => ({});
  requests: Array<{ method: string; params: any }> = [];
  closed = false;
  constructor(readonly script: (rpc: ScriptedRpc) => void = () => {}) {}
  async connect() {}
  async request(method: string, params: any) {
    this.requests.push({ method, params });
    if (method === "thread/start") return { thread: { id: "root" } };
    if (method === "turn/start") {
      setTimeout(() => this.script(this), 0);
      return { turn: { id: "turn" } };
    }
    if (method === "turn/interrupt") {
      this.emit("turn/completed", {
        turn: { id: "turn", status: "interrupted" },
      });
      return {};
    }
    return {};
  }
  close() {
    this.closed = true;
  }
  emit(m: string, p: any) {
    this.onNotification(m, { threadId: "root", turnId: "turn", ...p });
  }
  child(kind: string, id = "child") {
    this.emit("item/completed", {
      item: {
        id: `child-${kind}`,
        type: "subAgentActivity",
        kind,
        agentThreadId: id,
      },
    });
  }
  complete(result: unknown) {
    this.emit("item/completed", {
      item: { id: "final", type: "agentMessage", text: JSON.stringify(result) },
    });
    this.emit("turn/completed", { turn: { id: "turn", status: "completed" } });
  }
}
const input = {
  runId: "run",
  nodeId: "node",
  attemptId: "attempt",
  prompt: "REAL TEST FIXTURE",
  skills: [{ name: "skill", path: "C:/test/SKILL.md" }],
};
function harness(rpc: ScriptedRpc) {
  return new CodexAdapter(
    "test-only",
    ".",
    async () => ({ decision: "decline" }),
    1000,
    "workspace-write",
    () => rpc as unknown as RpcClient,
  );
}
test("T10 adapter: persisted parent, native events, structured output, skill transport", async () => {
  const rpc = new ScriptedRpc((r) => {
    r.child("started");
    r.child("completed");
    r.complete({ outcome: "completed" });
  });
  const events: FlowEvent[] = [];
  const output = await harness(rpc).execute(
    input,
    (e) => events.push(e),
    new AbortController().signal,
  );
  assert.equal(output.sawSubagent, true);
  assert.equal(output.cancelled, false);
  assert.deepEqual(output.result, { outcome: "completed" });
  assert.ok(events.some((e) => e.kind === "subagent"));
  assert.ok(events.every((e) => e.attemptId === "attempt"));
  const start = rpc.requests.find((r) => r.method === "thread/start")!.params;
  assert.equal(start.ephemeral, false);
  assert.equal(start.sandbox, "workspace-write");
  assert.equal(start.approvalPolicy, "on-request");
  const turn = rpc.requests.find((r) => r.method === "turn/start")!.params;
  assert.equal(turn.input[1].type, "skill");
  assert.equal(turn.input[1].name, "skill");
  assert.ok(rpc.closed);
});
test("T10 adapter: root completion without child completion cannot pass", async () => {
  const rpc = new ScriptedRpc((r) => {
    r.child("started");
    r.complete({ outcome: "completed" });
  });
  await assert.rejects(
    harness(rpc).execute(input, () => {}, new AbortController().signal),
  );
  assert.ok(rpc.closed);
});
test("T10 adapter: more than one child rejected", async () => {
  const rpc = new ScriptedRpc((r) => {
    r.child("started", "one");
    r.child("started", "two");
    r.complete({ outcome: "completed" });
  });
  await assert.rejects(
    harness(rpc).execute(input, () => {}, new AbortController().signal),
  );
});
test("T06 adapter: cancellation during startup is honored", async () => {
  const control = new AbortController();
  const rpc = new ScriptedRpc();
  rpc.connect = async () => {
    control.abort();
  };
  const output = await harness(rpc).execute(input, () => {}, control.signal);
  assert.equal(output.cancelled, true);
  assert.equal(rpc.requests.length, 0);
  assert.ok(rpc.closed);
});
test("T06 adapter: disconnect is interrupted and not fake completion", async () => {
  const rpc = new ScriptedRpc((r) => r.onDisconnect(new Error("network lost")));
  await assert.rejects(
    harness(rpc).execute(input, () => {}, new AbortController().signal),
    TransportInterrupted,
  );
});
test("T10 adapter: request forwarding emits waiting and resumed states", async () => {
  const rpc = new ScriptedRpc((r) => {
    void r
      .onRequest("item/commandExecution/requestApproval", { threadId: "root" })
      .then(() => r.complete({ outcome: "blocked" }));
  });
  const events: FlowEvent[] = [];
  const output = await harness(rpc).execute(
    input,
    (e) => events.push(e),
    new AbortController().signal,
  );
  assert.equal(output.sawSubagent, false);
  assert.ok(events.some((e) => e.kind === "waiting_approval"));
  assert.ok(events.some((e) => e.kind === "running"));
});
