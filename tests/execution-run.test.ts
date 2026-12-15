import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { FakeToolAdapter } from "../src/core/fake-tool-adapter";
import { RunOrchestrator } from "../src/core/orchestrator";
import { WorkspaceStore } from "../src/core/storage";
import { CODEX_DEFAULT_PROVIDER } from "../src/shared/codex-models";
import { createWorkflow, STAGES } from "../src/shared/model";
import type { ToolExecutionRequest } from "../src/shared/tool-adapter";
import { graphFromWaterfall } from "../src/shared/workflow-graph";

const profile = { modelId: "workspace-model", reasoningEffort: "high" };
const override = { modelId: "agent-model" };
const catalog = [
  { modelId: profile.modelId, displayName: "Workspace", efforts: ["high"] },
  { modelId: override.modelId, displayName: "Agent", efforts: [] },
];

async function setup(t: TestContext) {
  const parent = path.resolve(".test/tmp");
  await fs.mkdir(parent, { recursive: true });
  const root = await fs.mkdtemp(path.join(parent, "flow-execution-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const workflow = createWorkflow(randomUUID);
  workflow.task = "Controlled execution profile fixture";
  workflow.manualApproval = false;
  const agentsDir = path.join(root, ".codex/agents");
  await fs.mkdir(agentsDir, { recursive: true });
  for (const { role } of STAGES)
    await fs.copyFile(
      path.resolve("resources", "agents", `${role}.toml`),
      path.join(agentsDir, `${role}.toml`),
    );
  const store = new WorkspaceStore(root);
  const requests: ToolExecutionRequest[] = [];
  const catalogReads: number[] = [];
  const available = [...catalog];
  const orchestrator = new RunOrchestrator(store, {
    descriptor: new FakeToolAdapter({ outcome: "wait-for-cancel" }).descriptor,
    async listModels() {
      catalogReads.push(requests.length);
      return available;
    },
    async execute(request) {
      requests.push(request);
      return {
        status: "failed",
        error: {
          code: "execution_failed",
          message: "Fixture recorded request.",
        },
        sawSubagent: false,
      };
    },
  });
  return { workflow, store, orchestrator, requests, catalogReads, available };
}

test("Custom freezes the workspace profile and gives an explicit card priority", async (t) => {
  const { workflow, orchestrator, requests, catalogReads, store } =
    await setup(t);
  const converted = graphFromWaterfall(workflow);
  const graph = {
    ...converted,
    edges: [],
    nodes: converted.nodes
      .slice(0, 2)
      .map((node, index) =>
        node.type === "agent" && index === 0
          ? { ...node, codexModel: override }
          : node,
      ),
  };
  const preference = { ...profile };
  const running = orchestrator.startCustom(graph, preference);
  preference.modelId = "changed-after-start";
  const run = await running;

  assert.deepEqual(catalogReads, [0]);
  assert.deepEqual(run.execution, { tool: "codex", requested: profile });
  assert.deepEqual((await store.history())[0].execution, run.execution);
  assert.deepEqual(
    requests
      .map(({ model }) => model)
      .sort((a, b) => a!.modelId.localeCompare(b!.modelId)),
    [
      { ...override, providerId: CODEX_DEFAULT_PROVIDER },
      { ...profile, providerId: CODEX_DEFAULT_PROVIDER },
    ],
  );
});

test("Waterfall preflight rejects an unavailable model on a later card before executing the first", async (t) => {
  const { workflow, orchestrator, requests, catalogReads } = await setup(t);
  const last = workflow.nodes.at(-1);
  assert.ok(last?.type === "agent");
  last.codexModel = { modelId: "removed-agent-model" };
  const run = await orchestrator.start(
    workflow,
    undefined,
    undefined,
    false,
    profile,
  );

  assert.equal(run.status, "failed");
  assert.match(run.error ?? "", /removed-agent-model/);
  assert.deepEqual(catalogReads, [0]);
  assert.deepEqual(requests, []);
  assert.deepEqual(run.attempts, []);
});

test("Waterfall revisions use the original profile or legacy inheritance regardless of the current selection", async (t) => {
  const { workflow, orchestrator, requests, available } = await setup(t);
  const first = await orchestrator.start(
    workflow,
    undefined,
    undefined,
    false,
    profile,
  );
  const revision = await orchestrator.start(
    workflow,
    first,
    STAGES[0].id,
    false,
    override,
  );

  assert.deepEqual(revision.execution, first.execution);
  assert.deepEqual(
    requests.map(({ model }) => model),
    [
      { ...profile, providerId: CODEX_DEFAULT_PROVIDER },
      { ...profile, providerId: CODEX_DEFAULT_PROVIDER },
    ],
  );
  available.splice(0, 1);
  const rejected = await orchestrator.start(
    workflow,
    first,
    STAGES[0].id,
    false,
    override,
  );
  assert.equal(rejected.status, "failed");
  assert.match(rejected.error ?? "", /workspace-model.*новый запуск/);
  assert.equal(requests.length, 2);

  const { execution: _, ...legacy } = first;
  const legacyRevision = await orchestrator.start(
    workflow,
    legacy,
    STAGES[0].id,
    false,
    override,
  );
  assert.equal(legacyRevision.execution, undefined);
  assert.equal(requests.length, 3);
  assert.ok(!Object.hasOwn(requests[2], "model"));
});
