const vscode = require("vscode");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
exports.run = async function () {
  const root = process.env.FLOW_PROJECT_ROOT || path.resolve(__dirname, "..");
  const result = { status: "failed", checks: [] };
  try {
    const ext = vscode.extensions.getExtension("flow-education.flow-waterfall");
    assert.ok(ext, "Flow extension registered");
    await ext.activate();
    assert.equal(ext.isActive, true);
    result.checks.push("extension activated");
    const commands = await vscode.commands.getCommands(true);
    assert.ok(commands.includes("flow.open"));
    assert.ok(commands.includes("flow.installAgents"));
    result.checks.push("commands registered");
    await vscode.commands.executeCommand("flow.installAgents");
    const workspace = vscode.workspace.workspaceFolders[0].uri.fsPath;
    const roles = (
      await fs.readdir(path.join(workspace, ".codex", "agents"))
    ).filter((n) => n.endsWith(".toml"));
    assert.equal(roles.length, 6);
    assert.ok(!roles.some((n) => n.includes("_ru")));
    result.checks.push("six roles installed without RU duplicates");
    await vscode.commands.executeCommand("flow.open");
    await new Promise((resolve) => setTimeout(resolve, 1500));
    result.checks.push(
      "editor command opened Webview without activation error",
    );
    await vscode.commands.executeCommand("workbench.action.closeActiveEditor");
    result.status = "passed";
  } catch (e) {
    result.error = e.stack;
    throw e;
  } finally {
    await fs.writeFile(
      path.join(root, ".integration-probe", "vscode-host-result.json"),
      JSON.stringify(result, null, 2),
    );
  }
};
