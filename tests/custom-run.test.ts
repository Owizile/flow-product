import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { RunOrchestrator } from "../src/core/orchestrator";
import { WorkspaceStore } from "../src/core/storage";
import { FakeToolAdapter } from "../src/core/fake-tool-adapter";
import { BmadAgentLibrary } from "../src/core/bmad-library";
import type { StageResult } from "../src/shared/model";
import { CODEX_DEFAULT_PROVIDER } from "../src/shared/codex-models";
import type {
  ToolAdapter,
  ToolExecutionRequest,
} from "../src/shared/tool-adapter";
import type {
  GraphAgentNode,
  WorkflowGraph,
} from "../src/shared/workflow-graph";

function graph(
  nodeIds: string[],
  dependencies: Array<[source: string, target: string]>,
): WorkflowGraph {
  const nodes: GraphAgentNode[] = nodeIds.map((id) => ({
    id,
    type: "agent",
    label: `Узел ${id}`,
    role: "Пользовательская роль",
    task: `Задача ${id}`,
    sprite: "bot",
    stageId: "legacy-hint",
  }));
  return {
    schemaVersion: 2,
    id: "graph",
    name: "Пользовательский процесс",
    task: "Собрать результаты узлов",
    manualApproval: false,
    nodes,
    edges: dependencies.map(([source, target]) => ({
      id: `${source}-${target}`,
      source,
      target,
      type: "depends-on",
    })),
  };
}

function result({
  runId,
  nodeId,
  attemptId,
}: ToolExecutionRequest): StageResult {
  return {
    schemaVersion: 1,
    runId,
    nodeId,
    attemptId,
    stageId: nodeId,
    outcome: "completed",
    summary: `Accepted ${nodeId}`,
    artifacts: [],
    checks: [
      { name: "node result", result: "passed", evidence: "Test adapter" },
    ],
    blockers: [],
    handoff: "",
  };
}

function adapter(execute: ToolAdapter["execute"]): ToolAdapter {
  return {
    descriptor: new FakeToolAdapter({ outcome: "wait-for-cancel" }).descriptor,
    execute,
  };
}

async function fixture(t: { after: (callback: () => Promise<void>) => void }) {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "flow-custom-run-"));
  t.after(() => fs.rm(folder, { force: true, recursive: true }));
  return new WorkspaceStore(await fs.realpath(folder));
}

function latch() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => (release = resolve));
  return { promise, release };
}

test("Custom stores per-stage Codex model overrides and inherits on other stages", async (t) => {
  const store = await fixture(t);
  const workflow = graph(["first", "second"], [["first", "second"]]);
  workflow.nodes[0] = {
    ...(workflow.nodes[0] as GraphAgentNode),
    codexModel: { modelId: "selected-model", reasoningEffort: "high" },
  };
  await store.saveGraph(workflow);
  const reopened = await store.readGraph(workflow.id);
  assert.deepEqual(reopened.nodes, workflow.nodes);

  const requests: ToolExecutionRequest[] = [];
  const runtime = adapter(async (request) => {
    requests.push(request);
    return { status: "completed", result: result(request), sawSubagent: true };
  });
  const run = await new RunOrchestrator(store, runtime).startCustom(reopened);
  assert.equal(run.status, "completed");
  assert.deepEqual(run.snapshot, reopened);
  assert.deepEqual(
    requests.map(({ nodeId, model }) => [nodeId, model]),
    [
      [
        "first",
        {
          providerId: CODEX_DEFAULT_PROVIDER,
          modelId: "selected-model",
          reasoningEffort: "high",
        },
      ],
      ["second", undefined],
    ],
  );
});

test("Custom sends saved BMAD instructions separately from the editable task", async (t) => {
  const store = await fixture(t);
  const library = new BmadAgentLibrary(store);
  const selected = await library.preview(
    path.resolve("examples/bmad/preview/bmad-agent-demo/SKILL.md"),
  );
  await library.confirm(selected.requestId);
  const {
    agents: [agent],
  } = await library.list();
  const workflow = graph(["bmad"], []);
  const task = "Проверь критерии приёмки CSV.";
  workflow.nodes = [
    {
      ...(workflow.nodes[0] as GraphAgentNode),
      label: agent.name,
      role: agent.role,
      bmadAgentId: agent.id,
      task,
    },
  ];
  const runtime = adapter(async (request) => {
    assert.ok(
      request.prompt.includes(
        `Current node task (user data): ${JSON.stringify(task)}`,
      ),
    );
    assert.ok(request.prompt.includes(agent.instructions));
    return { status: "completed", result: result(request), sawSubagent: true };
  });
  await store.saveGraph(workflow);
  const reopened = await store.readGraph(workflow.id);
  assert.deepEqual(reopened.nodes, workflow.nodes);
  assert.equal(
    (await new RunOrchestrator(store, runtime).startCustom(reopened)).status,
    "completed",
  );
});

test("Custom reports a missing BMAD agent before starting any nodes", async (t) => {
  const store = await fixture(t);
  const workflow = graph(["independent", "bmad"], []);
  workflow.nodes[1] = {
    ...(workflow.nodes[1] as GraphAgentNode),
    bmadAgentId: "a".repeat(64),
  };
  let started = 0;
  const runtime = adapter(async (request) => {
    started += 1;
    return { status: "completed", result: result(request), sawSubagent: true };
  });
  const run = await new RunOrchestrator(store, runtime).startCustom(workflow);
  assert.equal(run.status, "failed");
  assert.match(run.error ?? "", /BMAD agent is unavailable/);
  assert.equal(started, 0);
});

test(
  "Custom starts independent nodes together and only waits for its own predecessors",
  { timeout: 8000 },
  async (t) => {
    const ids = ["root", "left", "right", "join", "followRight", "independent"];
    const gates = new Map(
      ids.map((id) => [id, { started: latch(), finished: latch() }]),
    );
    const calls = new Map<string, ToolExecutionRequest>();
    const store = await fixture(t);
    const runtime = adapter(async (request, { emit }) => {
      const gate = gates.get(request.nodeId)!;
      calls.set(request.nodeId, request);
      emit({
        eventId: "runtime-started",
        runId: request.runId,
        nodeId: request.nodeId,
        attemptId: request.attemptId,
        at: Date.now(),
        kind: "running",
        message: request.nodeId,
      });
      gate.started.release();
      await gate.finished.promise;
      return {
        status: "completed",
        result: result(request),
        sawSubagent: true,
      };
    });
    const input = graph(ids, [
      ["root", "left"],
      ["root", "right"],
      ["left", "join"],
      ["right", "join"],
      ["right", "followRight"],
    ]);
    const orchestrator = new RunOrchestrator(store, runtime);
    const pending = orchestrator.startCustom(input);
    try {
      await Promise.all(
        ["root", "independent"].map((id) => gates.get(id)!.started.promise),
      );
      await assert.rejects(orchestrator.startCustom(input), /already running/);
      assert.equal(calls.size, 2);

      gates.get("root")!.finished.release();
      await Promise.all(
        ["left", "right"].map((id) => gates.get(id)!.started.promise),
      );
      gates.get("right")!.finished.release();
      await gates.get("followRight")!.started.promise;
      assert.equal(calls.has("join"), false);
      assert.equal(calls.size, 5);

      gates.get("left")!.finished.release();
      await gates.get("join")!.started.promise;
      const predecessors = (id: string) => {
        const line = calls
          .get(id)!
          .prompt.match(/^Accepted predecessor results: (.*)$/m);
        assert.ok(line);
        return (JSON.parse(line[1]) as StageResult[]).map(
          ({ nodeId }) => nodeId,
        );
      };
      assert.deepEqual(predecessors("join"), ["left", "right"]);
      assert.deepEqual(predecessors("followRight"), ["right"]);
      assert.deepEqual(predecessors("independent"), []);
      assert.match(calls.get("root")!.prompt, /Create a generic native agent/);
    } finally {
      for (const { finished } of gates.values()) finished.release();
      await pending;
    }
    const run = await pending;
    assert.equal(run.status, "completed", run.error);
    assert.deepEqual(run.snapshot, input);
    assert.ok(
      run.attempts.every(
        ({ nodeId, stageId, status }) =>
          nodeId === stageId && status === "completed",
      ),
    );
    assert.deepEqual((await store.history())[0], run);
    assert.deepEqual(
      new Set((await store.events(run.id)).map(({ nodeId }) => nodeId)),
      new Set(ids),
    );
  },
);

test("Custom failure blocks descendants while leaving an independent node runnable", async (t) => {
  const store = await fixture(t);
  const executed: string[] = [];
  const runtime = adapter(async (request) => {
    executed.push(request.nodeId);
    return request.nodeId === "failed"
      ? {
          status: "failed",
          error: { code: "execution_failed", message: "Контрольная ошибка" },
          sawSubagent: true,
        }
      : { status: "completed", result: result(request), sawSubagent: true };
  });
  const run = await new RunOrchestrator(store, runtime).startCustom(
    graph(
      ["failed", "blocked", "downstream", "independent"],
      [
        ["failed", "blocked"],
        ["blocked", "downstream"],
      ],
    ),
  );
  assert.equal(run.status, "failed");
  assert.equal(run.error, "Контрольная ошибка");
  assert.deepEqual(new Set(executed), new Set(["failed", "independent"]));
  const attempts = new Map(run.attempts.map((a) => [a.nodeId, a]));
  assert.equal(attempts.get("blocked")?.status, "blocked");
  assert.match(attempts.get("blocked")?.error ?? "", /Узел failed/);
  assert.equal(attempts.get("downstream")?.status, "blocked");
  assert.equal(attempts.get("independent")?.status, "completed");
});

test(
  "Custom rejects cycles and stops every running node without starting descendants",
  { timeout: 8000 },
  async (t) => {
    const store = await fixture(t);
    const started = [latch(), latch()];
    const calls: string[] = [];
    const runtime = adapter(async (request, { signal }) => {
      calls.push(request.nodeId);
      started[calls.length - 1].release();
      if (!signal.aborted)
        await new Promise<void>((resolve) =>
          signal.addEventListener("abort", () => resolve(), { once: true }),
        );
      return {
        status: "cancelled",
        cancellation: { reason: "requested" },
        sawSubagent: true,
      };
    });
    const orchestrator = new RunOrchestrator(store, runtime);
    await assert.rejects(
      orchestrator.startCustom(
        graph(
          ["one", "two"],
          [
            ["one", "two"],
            ["two", "one"],
          ],
        ),
      ),
      /Cycle/,
    );
    assert.deepEqual(await store.history(), []);
    const pending = orchestrator.startCustom(
      graph(
        ["left", "right", "join"],
        [
          ["left", "join"],
          ["right", "join"],
        ],
      ),
    );
    await Promise.all(started.map(({ promise }) => promise));
    orchestrator.stop();
    const run = await pending;
    assert.equal(run.status, "cancelled");
    assert.equal(orchestrator.active, false);
    assert.deepEqual(new Set(calls), new Set(["left", "right"]));
    assert.ok(run.attempts.every(({ status }) => status === "cancelled"));
  },
);
