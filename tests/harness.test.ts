import { test } from "node:test";
import assert from "node:assert/strict";
import { CodexAdapter } from "../src/core/harness";
import {
  codexCatalogError,
  resolveCodexExecutable,
} from "../src/core/codex-executable";
import type { ToolExecutionOutcome } from "../src/shared/tool-adapter";
import type { RpcClient } from "../src/core/rpc";
import type { FlowEvent } from "../src/shared/model";
import { createWorkflow } from "../src/shared/model";
import { RunOrchestrator } from "../src/core/orchestrator";
import { WorkspaceStore } from "../src/core/storage";
import { promises as fs } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { CODEX_DEFAULT_PROVIDER } from "../src/shared/codex-models";

const completedResult = {
  schemaVersion: 1,
  runId: "run",
  nodeId: "node",
  attemptId: "attempt",
  stageId: "requirements",
  outcome: "completed",
  summary: "Generated artifacts",
  artifacts: [],
  checks: [
    { name: "fixture", result: "passed", evidence: "scripted transport" },
  ],
  blockers: [],
  handoff: "next",
};

test(
  "Codex lookup uses the bundled VS Code executable when it is missing from Windows PATH",
  { skip: process.platform !== "win32" },
  async () => {
    const tmp = await fs.mkdtemp(
      path.join(process.cwd(), ".test", "codex-lookup-"),
    );
    try {
      const architecture = process.arch === "arm64" ? "aarch64" : "x86_64";
      const standalone = path.join(tmp, "tools");
      const bundled = path.join(
        tmp,
        "extension",
        "bin",
        `windows-${architecture}`,
        "codex.exe",
      );
      const extension = path.join(tmp, "extension");
      await fs.mkdir(path.dirname(bundled), { recursive: true });
      await fs.mkdir(standalone);
      await fs.writeFile(bundled, "");
      assert.equal(
        await resolveCodexExecutable("codex", extension, standalone),
        bundled,
      );
      const fromPath = path.join(standalone, "codex.exe");
      await fs.writeFile(fromPath, "");
      assert.equal(
        await resolveCodexExecutable("codex", extension, standalone),
        fromPath,
      );
      const configured = path.join(tmp, "custom.exe");
      assert.equal(
        await resolveCodexExecutable(configured, extension, standalone),
        configured,
      );
      assert.match(codexCatalogError({ code: "ENOENT" }), /flow\.codexPath/);
      assert.match(codexCatalogError({ code: -32601 }), /Update Codex/);
      assert.match(
        codexCatalogError({ code: "ETIMEDOUT" }),
        /did not respond in time/,
      );
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  },
);
class ScriptedRpc {
  onNotification: (m: string, p: any) => void = () => {};
  onDisconnect: (e: Error) => void = () => {};
  onRequest: (m: string, p: any) => Promise<any> = async () => ({});
  requests: Array<{ method: string; params: any }> = [];
  closed = false;
  turns = 0;
  currentTurn = "turn-0";
  childStatus = "missing";
  modelPages: unknown[] = [];
  constructor(
    readonly script: (rpc: ScriptedRpc) => void | Promise<void> = () => {},
  ) {}
  async connect() {}
  async request(method: string, params: any) {
    this.requests.push({ method, params });
    if (method === "model/list") return this.modelPages.shift();
    if (method === "thread/start") return { thread: { id: "root" } };
    if (method === "turn/start") {
      this.currentTurn = `turn-${++this.turns}`;
      setTimeout(() => {
        void Promise.resolve(this.script(this)).catch((e) =>
          this.onDisconnect(e),
        );
      }, 0);
      return { turn: { id: this.currentTurn } };
    }
    if (method === "thread/read")
      return this.childStatus === "missing"
        ? {}
        : { thread: { status: { type: this.childStatus } } };
    if (method === "turn/interrupt") {
      this.emit("turn/completed", {
        turn: { id: this.currentTurn, status: "interrupted" },
      });
      return {};
    }
    return {};
  }
  close() {
    this.closed = true;
  }
  emit(m: string, p: any) {
    this.onNotification(m, {
      threadId: "root",
      turnId: this.currentTurn,
      ...p,
    });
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
      item: {
        id: "final",
        type: "agentMessage",
        text: JSON.stringify({ ...completedResult, ...(result as object) }),
      },
    });
    this.emit("turn/completed", {
      turn: { id: this.currentTurn, status: "completed" },
    });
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
function execute(
  rpc: ScriptedRpc,
  emit: (event: FlowEvent) => void = () => {},
  signal = new AbortController().signal,
) {
  return harness(rpc).execute(input, { emit, signal });
}

function assertCompleted(output: ToolExecutionOutcome) {
  assert.equal(output.status, "completed");
  if (output.status === "completed")
    assert.deepEqual(output.result, completedResult);
}

function assertInterrupted(output: ToolExecutionOutcome) {
  assert.equal(output.status, "failed");
  if (output.status === "failed")
    assert.equal(output.error.code, "transport_interrupted");
}

test("T10 adapter: persisted parent, native events, structured output, skill transport", async () => {
  const rpc = new ScriptedRpc((r) => {
    r.child("started");
    r.child("completed");
    r.complete({ outcome: "completed" });
  });
  const events: FlowEvent[] = [];
  const output = await execute(rpc, (e) => events.push(e));
  assert.equal(output.sawSubagent, true);
  assertCompleted(output);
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
test("T10 adapter: idle snapshot reconciles missing child completion event", async () => {
  const rpc = new ScriptedRpc((r) => {
    r.child("started");
    r.complete({ outcome: "completed" });
  });
  rpc.childStatus = "idle";
  const output = await execute(rpc);
  assertCompleted(output);
  assert.equal(rpc.turns, 1);
  assert.ok(rpc.closed);
});
test("T10 adapter: multiple children can complete without interrupting the stage", async () => {
  const rpc = new ScriptedRpc((r) => {
    r.child("started", "one");
    r.child("started", "two");
    r.child("completed", "two");
    r.child("completed", "one");
    r.complete({ outcome: "completed" });
  });
  const output = await execute(rpc);
  assertCompleted(output);
  assert.equal(output.sawSubagent, true);
  assert.equal(
    rpc.requests.some((r) => r.method === "turn/interrupt"),
    false,
  );
});
test("T10 adapter: active child receives continuation before reporting interrupted", async () => {
  const rpc = new ScriptedRpc((r) => {
    r.child("started", "one");
    r.child("started", "two");
    r.child("completed", "one");
    r.complete({ outcome: "completed" });
  });
  rpc.childStatus = "active";
  assertInterrupted(await execute(rpc));
  assert.equal(rpc.turns, 3);
  assert.equal(
    rpc.requests.filter((r) => r.method === "thread/start").length,
    1,
  );
  const continuation = rpc.requests.filter((r) => r.method === "turn/start")[1]
    .params;
  assert.match(
    continuation.input[0].text,
    /Reuse files and reports already generated/,
  );
  assert.equal(continuation.threadId, "root");
});
test("T10 adapter: nested collab agents are tracked and must finish", async () => {
  for (const finishHelper of [true, false]) {
    const rpc = new ScriptedRpc((r) => {
      const activity = (
        threadId: string,
        tool: string,
        receiver: string,
        status: string,
      ) =>
        r.emit("item/completed", {
          threadId,
          item: {
            id: `${tool}-${receiver}`,
            type: "collabAgentToolCall",
            tool,
            status: "completed",
            receiverThreadIds: [receiver],
            agentsStates: { [receiver]: { status } },
          },
        });
      activity("root", "spawnAgent", "one", "running");
      activity("root", "spawnAgent", "two", "running");
      activity("one", "spawnAgent", "helper", "running");
      activity("root", "wait", "one", "completed");
      activity("root", "wait", "two", "completed");
      if (finishHelper) activity("one", "wait", "helper", "completed");
      r.complete({ outcome: "completed" });
    });
    rpc.childStatus = "active";
    const execution = execute(rpc);
    if (finishHelper) assert.equal((await execution).status, "completed");
    else assertInterrupted(await execution);
  }
});
test("T10 adapter: incomplete telemetry recovers in same attempt and returns result for artifact validation", async () => {
  const rpc = new ScriptedRpc((r) => {
    r.child("started");
    r.complete({ outcome: "completed" });
  });
  const events: FlowEvent[] = [];
  const output = await execute(rpc, (e) => events.push(e));
  assertCompleted(output);
  assert.equal(rpc.turns, 3);
  assert.ok(events.some((e) => e.message.includes("checked against the artifacts")));
  assert.equal(
    rpc.requests.some((r) => r.method === "turn/interrupt"),
    false,
  );
});
test("T10 adapter: continuation collects an unfinished child and does not rerun the stage", async () => {
  const rpc = new ScriptedRpc((r) => {
    if (r.turns === 1) r.child("started");
    else r.child("completed");
    r.complete({ outcome: "completed" });
  });
  assertCompleted(await execute(rpc));
  assert.equal(rpc.turns, 2);
});
test("T10 adapter: malformed final JSON is collected with a continuation", async () => {
  const rpc = new ScriptedRpc((r) => {
    if (r.turns > 1) {
      r.complete({ outcome: "completed" });
      return;
    }
    r.child("completed");
    r.emit("item/completed", {
      item: {
        id: "text",
        type: "agentMessage",
        text: "Reports have been generated.",
      },
    });
    r.emit("turn/completed", {
      turn: { id: r.currentTurn, status: "completed" },
    });
  });
  assertCompleted(await execute(rpc));
  assert.equal(rpc.turns, 2);
});
test("T06 adapter: cancellation confirms termination of every child", async () => {
  for (const finishAll of [true, false]) {
    const control = new AbortController();
    const rpc = new ScriptedRpc((r) => {
      r.child("started", "one");
      r.child("started", "two");
      r.child("interrupted", "one");
      if (finishAll) r.child("interrupted", "two");
      control.abort();
    });
    const execution = execute(rpc, () => {}, control.signal);
    if (finishAll) assert.equal((await execution).status, "cancelled");
    else assertInterrupted(await execution);
  }
});
test("T06 adapter: cancellation during startup is honored", async () => {
  const control = new AbortController();
  const rpc = new ScriptedRpc();
  rpc.connect = async () => {
    control.abort();
  };
  const output = await execute(rpc, () => {}, control.signal);
  assert.equal(output.status, "cancelled");
  assert.equal(rpc.requests.length, 0);
  assert.ok(rpc.closed);
});
test("T06 adapter: disconnect is interrupted and not fake completion", async () => {
  const rpc = new ScriptedRpc((r) => r.onDisconnect(new Error("network lost")));
  const output = await execute(rpc);
  assertInterrupted(output);
  if (output.status === "failed")
    assert.match(output.error.message, /network lost/);
});
test("Codex adapter reports unsupported request options before starting a session", async () => {
  const rpc = new ScriptedRpc();
  const adapter = harness(rpc);
  const model = { providerId: "provider", modelId: "model" };
  for (const [request, feature] of [
    [{ ...input, model }, "modelSelection"],
    [{ ...input, allowDelegation: false }, "delegation"],
  ] as const) {
    const output = await adapter.execute(request, {
      emit: () => assert.fail("Rejected requests cannot emit execution events"),
      signal: new AbortController().signal,
    });
    assert.equal(output.status, "failed");
    if (output.status === "failed") {
      assert.equal(output.error.code, "unsupported_feature");
      assert.equal(output.error.feature, feature);
    }
  }
  assert.equal(rpc.requests.length, 0);
});

test("Codex uses a selected model and compatible effort, with inheritance when omitted", async () => {
  const rpc = new ScriptedRpc((transport) => transport.complete({}));
  rpc.modelPages = [
    { data: [], nextCursor: "second-page" },
    {
      data: [
        {
          model: "selected-model",
          displayName: "Selected Model",
          supportedReasoningEfforts: [{ reasoningEffort: "high" }],
        },
      ],
    },
  ];
  assertCompleted(
    await harness(rpc).execute(
      {
        ...input,
        model: {
          providerId: CODEX_DEFAULT_PROVIDER,
          modelId: "selected-model",
          reasoningEffort: "high",
        },
      },
      { emit: () => {}, signal: new AbortController().signal },
    ),
  );

  const [first, next, thread, turn] = rpc.requests;
  assert.equal(first.method, "model/list");
  assert.equal(next.params.cursor, "second-page");
  assert.equal(thread.method, "thread/start");
  assert.equal(thread.params.model, "selected-model");
  assert.equal("modelProvider" in thread.params, false);
  assert.equal(turn.method, "turn/start");
  assert.equal(turn.params.effort, "high");

  const defaults = new ScriptedRpc((transport) => transport.complete({}));
  assertCompleted(await execute(defaults));
  assert.deepEqual(
    defaults.requests.map(({ method }) => method),
    ["thread/start", "turn/start"],
  );
  assert.equal("model" in defaults.requests[0].params, false);
  assert.equal("effort" in defaults.requests[1].params, false);
});

test("Codex gives a stage error for an unavailable model or effort before opening a thread", async () => {
  for (const [modelId, feature] of [
    ["unavailable", "modelSelection"],
    ["available", "reasoningEffort"],
  ] as const) {
    const rpc = new ScriptedRpc();
    rpc.modelPages = [
      { data: [{ model: "available", displayName: "Available" }] },
    ];
    const outcome = await harness(rpc).execute(
      {
        ...input,
        model: {
          providerId: CODEX_DEFAULT_PROVIDER,
          modelId,
          reasoningEffort: "high",
        },
      },
      { emit: () => {}, signal: new AbortController().signal },
    );
    assert.equal(outcome.status, "failed");
    assert.equal(outcome.error.feature, feature);
    assert.match(outcome.error.message, /unavailable/);
    assert.deepEqual(
      rpc.requests.map(({ method }) => method),
      ["model/list"],
    );
  }
});
test("Codex adapter returns a public failure without exposing transport details", async () => {
  const rpc = new ScriptedRpc((r) => {
    r.emit("turn/completed", {
      turn: {
        id: r.currentTurn,
        status: "failed",
        error: { message: "private fixture transport data" },
      },
    });
  });
  const output = await execute(rpc);
  assert.equal(output.status, "failed");
  if (output.status === "failed") {
    assert.equal(output.error.code, "execution_failed");
    assert.doesNotMatch(output.error.message, /private fixture/);
  }
});
test("Codex adapter rejects a result with a different attempt identity", async () => {
  const rpc = new ScriptedRpc((r) => r.complete({ attemptId: "another" }));
  const output = await execute(rpc);
  assert.equal(output.status, "failed");
  if (output.status === "failed")
    assert.equal(output.error.code, "invalid_result");
  assert.equal(rpc.turns, 3);
});
test("T10 adapter: request forwarding emits waiting and resumed states", async () => {
  const rpc = new ScriptedRpc((r) => {
    void r
      .onRequest("item/commandExecution/requestApproval", { threadId: "root" })
      .then(() => r.complete({ outcome: "blocked" }));
  });
  const events: FlowEvent[] = [];
  const output = await execute(rpc, (e) => events.push(e));
  assert.equal(output.sawSubagent, false);
  assert.ok(events.some((e) => e.kind === "waiting_approval"));
  assert.ok(events.some((e) => e.kind === "running"));
});
test("recovery integration: missing lifecycle telemetry advances only after the real filesystem gate passes", async () => {
  const parent = path.resolve(".test/tmp");
  await fs.mkdir(parent, { recursive: true });
  for (const createReports of [true, false]) {
    const root = await fs.mkdtemp(path.join(parent, "recovery-"));
    try {
      const workflow = createWorkflow(randomUUID);
      workflow.task = "Controlled recovery integration fixture";
      await fs.mkdir(path.join(root, ".codex/agents"), { recursive: true });
      for (const node of workflow.nodes) {
        if (node.type === "agent")
          await fs.copyFile(
            path.resolve("resources/agents", `${node.role}.toml`),
            path.join(root, ".codex/agents", `${node.role}.toml`),
          );
      }
      let sessions = 0;
      const runtime = new CodexAdapter(
        "test-only",
        root,
        async () => ({}),
        5000,
        "workspace-write",
        () => {
          sessions++;
          return new ScriptedRpc(async (rpc) => {
            const prompt = rpc.requests.find((r) => r.method === "turn/start")!
              .params.input[0].text;
            const identifiers = JSON.parse(
              /Identifiers: (\{[^\n]+\})/.exec(prompt)![1],
            );
            const directory = /directory: ([^\n]+)/.exec(prompt)![1];
            const files = JSON.parse(
              /basenames: (\[[^\n]+\])/.exec(prompt)![1],
            ) as string[];
            if (createReports)
              for (const file of files)
                await fs.writeFile(
                  path.join(root, directory, file),
                  "Controlled fixture artifact",
                );
            if (rpc.turns === 1) rpc.child("started");
            rpc.complete({
              ...identifiers,
              artifacts: files.map((file) => ({
                path: `${directory}/${file}`,
                description: file,
              })),
            });
          }) as unknown as RpcClient;
        },
      );
      const run = await new RunOrchestrator(
        new WorkspaceStore(root),
        runtime,
      ).start(workflow);
      assert.equal(
        run.status,
        createReports ? "completed" : "failed",
        run.error,
      );
      assert.equal(sessions, createReports ? 6 : 1);
      if (!createReports)
        assert.equal(run.attempts[0].failurePhase, "validation");
    } finally {
      const real = await fs.realpath(root);
      if (!real.startsWith(parent + path.sep))
        throw new Error("Unsafe cleanup target");
      await fs.rm(real, { recursive: true, force: true });
    }
  }
});
