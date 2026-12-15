import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { BmadSkillLibrary } from "../src/core/bmad-skill-library";
import { FakeToolAdapter } from "../src/core/fake-tool-adapter";
import { RunOrchestrator } from "../src/core/orchestrator";
import { WorkspaceStore } from "../src/core/storage";
import { HostMessageSchema, MessageSchema } from "../src/shared/messages";
import type {
  ToolAdapter,
  ToolExecutionRequest,
} from "../src/shared/tool-adapter";
import type {
  GraphAgentNode,
  WorkflowGraph,
} from "../src/shared/workflow-graph";

const instructions = "\n  Сверьте новые критерии с предыдущим результатом.\r\n";

async function fixture(t: TestContext) {
  const root = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), "flow-bmad-skill-")),
  );
  t.after(() => fs.rm(root, { force: true, recursive: true }));
  const store = new WorkspaceStore(root);
  const library = new BmadSkillLibrary(store);
  const pkg = path.join(root, "skills/review-checks");
  await fs.mkdir(pkg, { recursive: true });
  const file = path.join(pkg, "SKILL.md");
  const header =
    "---\nname: review-checks\ndescription: Check acceptance criteria\n---\n";
  await fs.writeFile(file, header + instructions);
  await fs.writeFile(
    path.join(pkg, "bmod.toml"),
    '[skill]\nbmod = "bmod-method"\nsource = "test fixture"\n',
  );
  return { file, header, library, store };
}

test("BMAD skill import keeps the approved original instructions and rejects missing resources", async (t) => {
  const { file, header, library } = await fixture(t);
  const initial = await library.preview(file);
  assert.ok(HostMessageSchema.safeParse(initial).success);
  assert.ok(
    MessageSchema.safeParse({
      type: "confirmBmadSkillImport",
      requestId: initial.requestId,
    }).success,
  );
  await fs.writeFile(
    file,
    header +
      instructions +
      "\nRead `references/missing.md` before proceeding.\n",
  );
  const changed = await library.confirm(initial.requestId);
  assert.equal(changed.changed, true);
  if (changed.changed)
    assert.equal(changed.preview.diagnostics[0]?.code, "BMAD_MISSING_RESOURCE");
  assert.deepEqual(await library.list(), { skills: [] });

  await fs.writeFile(file, header + instructions);
  const approved = await library.preview(file);
  assert.deepEqual(approved.preview.diagnostics, []);
  await library.confirm(approved.requestId);
  await library.confirm((await library.preview(file)).requestId);
  assert.equal((await library.list()).skills.length, 1);
  assert.equal((await library.list()).skills[0].instructions, instructions);
});

test("BMAD skill updates preserve assignments and reject another preview after an update", async (t) => {
  const { file, header, library, store } = await fixture(t);
  await library.confirm((await library.preview(file)).requestId);
  const [{ id }] = (await library.list()).skills;
  const otherLibrary = new BmadSkillLibrary(store);
  const otherPackage = path.join(store.root, "other/review-checks");
  await fs.cp(path.dirname(file), otherPackage, { recursive: true });
  const otherFile = path.join(otherPackage, "SKILL.md");
  await fs.writeFile(otherFile, header + "\nДругая редакция.\n");
  const stale = await otherLibrary.preview(otherFile);

  const newInstructions = "\nПроверить обновлённые критерии.\n";
  await fs.writeFile(file, header + newInstructions);
  const approved = await library.preview(file);
  assert.equal(approved.preview.conflicts?.[0]?.instructions, instructions);
  await library.confirm(approved.requestId, id);
  await assert.rejects(
    () => otherLibrary.confirm(stale.requestId, id),
    /BMAD library has changed/,
  );
  assert.equal((await otherLibrary.get(id)).instructions, newInstructions);
  assert.deepEqual(
    (await library.list()).skills.map((skill) => skill.id),
    [id],
  );
});

test("Custom sends the original BMAD skill instructions to only the assigned stage", async (t) => {
  const { file, library, store } = await fixture(t);
  await library.confirm((await library.preview(file)).requestId);
  const {
    skills: [skill],
  } = await library.list();
  const first: GraphAgentNode = {
    id: "first",
    type: "agent",
    label: "Первый этап",
    role: "Сценарист",
    task: "Сверить критерии.",
    sprite: "bot",
    bmadSkillIds: [skill.id],
  };
  const second: GraphAgentNode = {
    ...first,
    id: "second",
    label: "Второй этап",
    bmadSkillIds: undefined,
  };
  const graph: WorkflowGraph = {
    schemaVersion: 2,
    id: "graph",
    name: "Проверка BMAD",
    task: "Проверить два результата.",
    manualApproval: false,
    nodes: [first, second],
    edges: [],
  };
  await store.saveGraph(graph);
  const prompts = new Map<string, string>();
  const adapter: ToolAdapter = {
    descriptor: new FakeToolAdapter({ outcome: "wait-for-cancel" }).descriptor,
    execute: async (request: ToolExecutionRequest) => {
      prompts.set(request.nodeId, request.prompt);
      return {
        status: "completed",
        sawSubagent: true,
        result: {
          schemaVersion: 1,
          runId: request.runId,
          nodeId: request.nodeId,
          attemptId: request.attemptId,
          stageId: request.nodeId,
          outcome: "completed",
          summary: "Checked",
          artifacts: [],
          checks: [
            { name: "Stage", result: "passed", evidence: "Test adapter" },
          ],
          blockers: [],
          handoff: "",
        },
      };
    },
  };
  const orchestrator = new RunOrchestrator(store, adapter);
  const saved = await store.readGraph(graph.id);
  const run = await orchestrator.startCustom(saved);
  assert.equal(run.status, "completed");
  assert.ok(prompts.get(first.id)?.includes(instructions));
  assert.ok(prompts.has(second.id));
  assert.ok(!prompts.get(second.id)?.includes(instructions));

  first.bmadSkillIds = ["a".repeat(64)];
  prompts.clear();
  const missing = await orchestrator.startCustom(graph);
  assert.equal(missing.status, "failed");
  assert.match(missing.error ?? "", /an assigned BMAD skill is unavailable/);
  assert.equal(prompts.size, 0);
});
