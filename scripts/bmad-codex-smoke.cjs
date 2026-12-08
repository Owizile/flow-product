const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const {
  BmadAgentLibrary,
  BmadSkillLibrary,
  CodexAdapter,
  RunOrchestrator,
  WorkspaceStore,
} = require("../dist/runtime.cjs");

async function importPackage(library, file) {
  const { preview, requestId } = await library.preview(file);
  assert.deepEqual(preview.diagnostics, []);
  const result = await library.confirm(requestId);
  assert.equal(result.changed, false, "The approved BMAD package changed");
}

async function rejectPermissionRequest(method) {
  if (
    method === "item/commandExecution/requestApproval" ||
    method === "item/fileChange/requestApproval"
  )
    return { decision: "decline" };
  if (method === "item/permissions/requestApproval")
    return { permissions: {}, scope: "turn" };
  throw new Error("BMAD smoke cannot handle interactive request " + method);
}

async function main() {
  const root = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), "flow-bmad-codex-")),
  );
  console.log("Smoke workspace:", root);
  const store = new WorkspaceStore(root);
  const agentLibrary = new BmadAgentLibrary(store);
  const skillLibrary = new BmadSkillLibrary(store);
  const agentDir = path.join(root, "bmad-agent-demo");
  await fs.cp(
    path.join(__dirname, "../examples/bmad/preview/bmad-agent-demo"),
    agentDir,
    { recursive: true },
  );
  const skillDir = path.join(root, "bmad-smoke-criteria");
  await fs.mkdir(skillDir);
  const marker = `FLOW-BMAD-${randomUUID()}`;
  await fs.writeFile(
    path.join(skillDir, "SKILL.md"),
    `---\nname: bmad-smoke-criteria\ndescription: Check that the selected BMAD skill is applied\n---\n\nFor the demo write the acceptance criterion in the structured result summary. Set the handoff field to exactly ${marker}. Do not write any files.\n`,
  );
  await fs.writeFile(
    path.join(skillDir, "bmod.toml"),
    '[skill]\nbmod = "bmod-method"\nsource = "local:flow-codex-smoke"\n',
  );
  await importPackage(agentLibrary, path.join(agentDir, "SKILL.md"));
  await importPackage(skillLibrary, path.join(skillDir, "SKILL.md"));
  const { agents } = await agentLibrary.list();
  const { skills } = await skillLibrary.list();
  assert.equal(agents.length, 1);
  assert.equal(skills.length, 1);
  const [agent] = agents;
  const [skill] = skills;
  const nodeId = "acceptance";
  const graph = await store.saveGraph({
    schemaVersion: 2,
    id: "bmad-codex-smoke",
    name: "Проверка BMAD через Codex",
    task: "Сформулировать один проверяемый критерий для калькулятора.",
    manualApproval: false,
    nodes: [
      {
        id: nodeId,
        type: "agent",
        label: agent.name,
        role: agent.title,
        task: "Проверьте ожидаемое поведение сложения 2 + 3. Верните только структурированный результат без записи файлов.",
        sprite: "bot",
        bmadAgentId: agent.id,
        bmadSkillIds: [skill.id],
      },
    ],
    edges: [],
  });
  const reopened = await store.readGraph(graph.id);
  assert.deepEqual(reopened.nodes, graph.nodes);

  const adapter = new CodexAdapter(
    process.env.FLOW_CODEX_PATH || "codex",
    root,
    rejectPermissionRequest,
    180_000,
    "read-only",
  );
  const run = await new RunOrchestrator(store, adapter).startCustom(reopened);
  assert.equal(run.status, "completed", run.error ?? run.status);
  assert.equal(run.attempts.length, 1);
  const [attempt] = run.attempts;
  assert.equal(attempt.nodeId, nodeId);
  assert.equal(attempt.status, "completed");
  assert.equal(attempt.result.handoff, marker, "Imported skill marker missing");
  const history = await store.history();
  assert.equal(history[0]?.id, run.id);
  assert.equal(history[0]?.attempts[0]?.status, "completed");
  console.log(
    JSON.stringify({
      runId: run.id,
      runStatus: run.status,
      nodeStatus: attempt.status,
      skillConfirmed: true,
    }),
  );
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
