// Real integration probe. No fake events and no automatic approval grants.
const {
  CodexAdapter,
  RunOrchestrator,
  WorkspaceStore,
  createWorkflow,
  STAGES,
} = require("../dist/runtime.cjs");
const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

(async () => {
  const root = path.resolve(".smoke-workspace");
  await fs.mkdir(root, { recursive: true });
  await fs.mkdir(path.join(root, ".codex", "agents"), { recursive: true });
  for (const stage of STAGES)
    await fs.copyFile(
      path.resolve("resources", "agents", `${stage.role}.toml`),
      path.join(root, ".codex", "agents", `${stage.role}.toml`),
    );
  const workflow = createWorkflow(randomUUID);
  workflow.name = "Реальная проверка Flow";
  workflow.task =
    "Create a tiny Node.js command line program named flow-hello-local. It must print Hello Flow, use only Node built-ins, and include package.json with npm test using node:test. For local deployment install its package into ./local-install inside this workspace with npm install --prefix ./local-install . --offline --no-audit --no-fund and execute its installed bin. No network, external publishing or modifying anything outside this workspace. Keep scope minimal. Requirements and architecture are separate accepted stages. Store mandatory reports in the supplied attempt directory.";
  const adapter = new CodexAdapter(
    process.env.FLOW_CODEX_PATH || "codex",
    root,
    async (method) => {
      console.log("REQUEST_DENIED", method);
      if (
        method === "item/commandExecution/requestApproval" ||
        method === "item/fileChange/requestApproval"
      )
        return { decision: "decline" };
      if (method === "item/permissions/requestApproval")
        return { permissions: {}, scope: "turn" };
      throw new Error(
        "Smoke does not grant approvals or answer interactive questions.",
      );
    },
    360000,
  );
  const execute = adapter.execute.bind(adapter);
  adapter.execute = async (...args) => {
    const output = await execute(...args);
    await fs.writeFile(
      path.resolve(".integration-probe", "stage-harness-output.json"),
      JSON.stringify(output, null, 2),
    );
    console.log(
      "HARNESS",
      output.status,
      output.sawSubagent,
      output.error?.message,
      output.result?.outcome,
      output.result?.summary,
      output.result?.blockers,
    );
    return output;
  };
  const store = new WorkspaceStore(root);
  const orch = new RunOrchestrator(store, adapter);
  orch.onChange = (run, e) => {
    if (e) console.log(e.kind, e.message);
    else
      console.log(
        "STATE",
        run.status,
        run.attempts.at(-1)?.stageId,
        run.attempts.at(-1)?.status,
      );
  };
  const latest = process.argv.includes("--resume")
    ? (await store.history())[0]
    : undefined;
  if (latest?.status === "completed") {
    console.log("Latest real run is already completed.");
    return;
  }
  const previous = latest;
  const restart = previous
    ? STAGES.find(
        (s) =>
          !previous.attempts.some(
            (a) => a.stageId === s.id && a.status === "completed",
          ),
      )?.id
    : undefined;
  const run = await orch.start(
    previous ? previous.snapshot : workflow,
    previous,
    restart,
  );
  await fs.writeFile(
    path.resolve(".integration-probe", "real-smoke-result.json"),
    JSON.stringify(run, null, 2),
  );
  console.log(
    "RESULT",
    run.status,
    run.error || "",
    run.attempts.map((a) => `${a.stageId}:${a.status}`).join(","),
  );
  if (run.status !== "completed") process.exitCode = 1;
})().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
