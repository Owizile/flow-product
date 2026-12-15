import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { WorkspaceStore } from "../src/core/storage";
import {
  createWorkflowFromPreset,
  readWorkflowPresets,
} from "../src/core/workflow-presets";
import { HostMessageSchema, MessageSchema } from "../src/shared/messages";
import { validateWorkflowGraphForRun } from "../src/shared/workflow-graph";

const extensionRoot = process.cwd();

test("the preset catalog describes four runnable Custom examples", async () => {
  const presets = await readWorkflowPresets(extensionRoot);
  assert.deepEqual(
    presets.map(({ id, graph }) => [
      id,
      graph.nodes.length,
      graph.edges.length,
    ]),
    [
      ["linear", 2, 1],
      ["branching", 3, 2],
      ["joining", 3, 2],
      ["independent", 2, 0],
    ],
  );
  for (const { name, description, graph } of presets) {
    assert.equal(name, graph.name);
    assert.ok(description.trim());
    assert.ok(validateWorkflowGraphForRun(graph).valid);
  }
  const response = { type: "workflowPresets", presets };
  assert.deepEqual(HostMessageSchema.parse(response), response);
});

test("two copies of the same preset are independent in Custom storage", async (t) => {
  const temp = path.resolve(os.tmpdir());
  const root = await mkdtemp(path.join(temp, "flow-workflow-presets-"));
  t.after(() => {
    assert.equal(path.dirname(root), temp);
    return rm(root, { force: true, recursive: true });
  });
  const store = new WorkspaceStore(root);
  const [original] = await readWorkflowPresets(extensionRoot);
  const first = await createWorkflowFromPreset(extensionRoot, original.id);
  const second = await createWorkflowFromPreset(extensionRoot, original.id);

  assert.notEqual(first.id, original.graph.id);
  assert.notEqual(first.id, second.id);
  assert.deepEqual({ ...first, id: original.graph.id }, original.graph);
  assert.deepEqual({ ...second, id: original.graph.id }, original.graph);
  assert.deepEqual(await store.graphs(), []);

  await store.saveGraph(first);
  await store.saveGraph(second);
  await store.saveGraph({ ...first, name: "Независимая схема" });

  assert.equal((await store.readGraph(first.id)).name, "Независимая схема");
  assert.deepEqual(await store.readGraph(second.id), second);
  assert.deepEqual((await readWorkflowPresets(extensionRoot))[0], original);
});

test("preset creation accepts a catalog identifier and rejects external files", async () => {
  assert.ok(
    MessageSchema.safeParse({
      type: "createFromWorkflowPreset",
      presetId: "linear",
    }).success,
  );
  assert.equal(
    MessageSchema.safeParse({
      type: "createFromWorkflowPreset",
      presetId: "../waterfall.flow.json",
    }).success,
    false,
  );
  await assert.rejects(
    createWorkflowFromPreset(extensionRoot, "external"),
    /Встроенный пресет не найден/,
  );
});
