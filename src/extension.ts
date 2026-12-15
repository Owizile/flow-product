import {
  applyLocalization,
  localize,
  resolveLanguage,
  type LanguagePreference,
} from "./shared/localization";
import * as vscode from "vscode";
import { promises as fs } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  createWorkflow,
  WorkflowSchema,
  methodologies,
  validateWorkflow,
  type Workflow,
  type Run,
  type FlowEvent,
  type AgentNode,
} from "./shared/model";
import {
  EditorSessionSchema,
  MessageSchema,
  type EditorSession,
  type WebviewMessage,
} from "./shared/messages";
import { WorkspaceStore, inside } from "./core/storage";
import {
  createWorkflowFromPreset,
  readWorkflowPresets,
} from "./core/workflow-presets";
import {
  readWorkspacePreferences,
  writeWorkspacePreferences,
} from "./core/workspace-preferences";
import {
  readWorkspaceExecutionProfile,
  writeWorkspaceExecutionProfile,
} from "./core/workspace-execution-profile";
import { executionProfileIssue } from "./shared/execution-profile";
import {
  RunOrchestrator,
  loadRole,
  loadSkills,
  readSkill,
} from "./core/orchestrator";
import { CodexAdapter, type RequestHandler } from "./core/harness";
import { RpcClient } from "./core/rpc";
import {
  codexCatalogError,
  resolveCodexExecutable,
} from "./core/codex-executable";
import { compilePrompt } from "./core/prompt";
import { CharacterRepository, type Character } from "./core/characters";
import { createWorkflowGraphModel } from "./shared/workflow-data";
import {
  createCustomWorkflow,
  WORKFLOW_GRAPH_VERSION,
  validateWorkflowGraphForRun,
  type WorkflowGraph,
} from "./shared/workflow-graph";
import { BmadAgentLibrary } from "./core/bmad-library";
import { BmadSkillLibrary } from "./core/bmad-skill-library";

const runFile = promisify(execFile);
const editorSessionKey = "flow.editorSession";
type StateOptions = { waterfallOpened?: true; restoreEditor?: true };
let controller: FlowController | undefined;
const workspaceRuns = new Map<string, RunOrchestrator>();
function currentLanguage(): LanguagePreference {
  return resolveLanguage(vscode.workspace.getConfiguration("flow").get("language"));
}

export function activate(context: vscode.ExtensionContext): void {
  applyLocalization(currentLanguage());
  context.subscriptions.push(
    vscode.commands.registerCommand("flow.open", async () => {
      if (controller) {
        controller.panel.reveal();
        return;
      }
      const language = currentLanguage();
      applyLocalization(language);
      const root = vscode.workspace.workspaceFolders?.[0]?.uri;
      if (!root || root.scheme !== "file") {
        void vscode.window.showErrorMessage(
          localize("Flow: open a local project folder."),
        );
        return;
      }
      if (!vscode.workspace.isTrusted) {
        void vscode.window.showErrorMessage(
          localize("Flow requires a trusted workspace to start Codex."),
        );
        return;
      }
      controller = new FlowController(context, root.fsPath, language);
      await controller.initialize();
    }),
  );
  context.subscriptions.push(
    vscode.commands.registerCommand("flow.installAgents", async () => {
      const root = vscode.workspace.workspaceFolders?.[0]?.uri;
      if (!root || root.scheme !== "file" || !vscode.workspace.isTrusted) {
        void vscode.window.showErrorMessage(
          localize("Open a trusted local project."),
        );
        return;
      }
      await installAgents(context, root.fsPath);
    }),
  );
  context.subscriptions.push({
    dispose() {
      controller?.dispose();
      controller = undefined;
    },
  });
}
export function deactivate(): void {
  for (const run of workspaceRuns.values()) run.stop();
  controller?.dispose();
}

async function installAgents(
  context: vscode.ExtensionContext,
  root: string,
  notify = true,
): Promise<void> {
  const target = await inside(root, ".codex/agents", false);
  await fs.mkdir(target, { recursive: true });
  const source = vscode.Uri.joinPath(
    context.extensionUri,
    "resources",
    "agents",
  ).fsPath;
  let installed = 0,
    existing = 0;
  for (const name of (await fs.readdir(source)).filter((n) =>
    /^[a-z][a-z0-9_-]{0,99}\.toml$/.test(n),
  )) {
    const dest = await inside(root, `.codex/agents/${name}`, false);
    try {
      await fs.writeFile(dest, await fs.readFile(path.join(source, name)), {
        flag: "wx",
      });
      installed++;
    } catch (error: any) {
      if (error.code === "EEXIST") existing++;
      else throw error;
    }
  }
  if (notify)
    void vscode.window.showInformationMessage(
      localize("Flow: installed {0} roles and kept {1} existing roles.", installed, existing),
    );
}

async function consent(message: string, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) return false;
  // VS Code message dialogs cannot be programmatically dismissed. Abort wins the race.
  let abort!: () => void;
  const cancelled = new Promise<undefined>((resolve) => {
    abort = () => resolve(undefined);
    signal.addEventListener("abort", abort, { once: true });
  });
  try {
    const choice = await Promise.race([
      vscode.window.showWarningMessage(message, { modal: true }, localize("Allow")),
      cancelled,
    ]);
    return !signal.aborted && choice === localize("Allow");
  } finally {
    signal.removeEventListener("abort", abort);
  }
}
const handleRequest: RequestHandler = async (method, p, signal) => {
  if (
    method === "item/commandExecution/requestApproval" ||
    method === "item/fileChange/requestApproval"
  ) {
    const details = method.includes("commandExecution")
      ? localize("Command: {0}\nDirectory: {1}", p.command || localize("(unspecified)"), p.cwd || "")
      : localize("File changes: {0}", p.grantRoot || p.itemId || "");
    return {
      decision: (await consent(
        localize("Codex requested an action.\n{0}\n{1}", details, p.reason || ""),
        signal,
      ))
        ? "accept"
        : "decline",
    };
  }
  if (method === "item/permissions/requestApproval") {
    const accepted = await consent(
      localize("Codex requested additional permissions for the current turn.\n{0}\n{1}", p.reason || "", JSON.stringify(p.permissions, null, 2)),
      signal,
    );
    return {
      permissions: accepted
        ? Object.fromEntries(
            Object.entries(p.permissions || {}).filter(([, v]) => v != null),
          )
        : {},
      scope: "turn",
    };
  }
  if (method === "item/tool/requestUserInput") {
    const answers: Record<string, { answers: string[] }> = {};
    for (const q of p.questions || []) {
      if (signal.aborted) {
        answers[q.id] = { answers: [] };
        continue;
      }
      let answer: string | undefined;
      if (q.options?.length) {
        const custom = localize("Enter a custom answer");
        const options: vscode.QuickPickItem[] = [
          ...q.options.map((o: any) => ({
            label: String(o.label),
            description: String(o.description || ""),
          })),
          { label: custom },
        ];
        const picked = await vscode.window.showQuickPick(options, {
          title: q.question,
          ignoreFocusOut: true,
        });
        answer =
          picked?.label === custom
            ? await vscode.window.showInputBox({
                prompt: q.question,
                ignoreFocusOut: true,
                password: !!q.isSecret,
              })
            : picked?.label;
      } else
        answer = await vscode.window.showInputBox({
          prompt: q.question,
          ignoreFocusOut: true,
          password: !!q.isSecret,
        });
      answers[q.id] = {
        answers: signal.aborted || answer === undefined ? [] : [answer],
      };
    }
    return { answers };
  }
  throw new Error(
    localize("Flow does not support request {0}. The action was not approved automatically.", method),
  );
};

class FlowController {
  readonly panel: vscode.WebviewPanel;
  readonly store: WorkspaceStore;
  readonly orchestrator: RunOrchestrator;
  private readonly bmadLibrary: BmadAgentLibrary;
  private readonly bmadSkillLibrary: BmadSkillLibrary;
  private workflow = createWorkflow(randomUUID);
  private editorSession: EditorSession;
  private run?: Run;
  private events: FlowEvent[] = [];
  private closed = false;
  private messageQueue: Promise<void> = Promise.resolve();
  private stateQueue: Promise<void> = Promise.resolve();
  private sentEditorSession = false;
  private catalogRequest = 0;
  constructor(
    readonly context: vscode.ExtensionContext,
    readonly root: string,
    language: LanguagePreference,
  ) {
    this.store = new WorkspaceStore(root);
    this.bmadLibrary = new BmadAgentLibrary(this.store);
    this.bmadSkillLibrary = new BmadSkillLibrary(this.store);
    const cached = WorkflowSchema.safeParse(
      context.workspaceState.get("flow.editorDraft"),
    );
    if (cached.success) this.workflow = cached.data;
    const savedSession = EditorSessionSchema.safeParse(
      context.workspaceState.get(editorSessionKey),
    );
    this.editorSession = savedSession.success
      ? savedSession.data
      : { mode: cached.success ? "waterfall" : "custom" };
    const config = vscode.workspace.getConfiguration("flow");
    const existing = workspaceRuns.get(root);
    this.orchestrator = existing?.active
      ? existing
      : new RunOrchestrator(
          this.store,
          new CodexAdapter(
            config.get("codexPath", "codex"),
            root,
            handleRequest,
            config.get("stageTimeoutMinutes", 30) * 60000,
            config.get("sandboxMode", "workspace-write"),
            async () => new RpcClient(await this.codexExecutable(), root),
          ),
          consent,
        );
    workspaceRuns.set(root, this.orchestrator);
    this.panel = vscode.window.createWebviewPanel(
      "flow",
      "Flow",
      vscode.ViewColumn.One,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [
          vscode.Uri.joinPath(context.extensionUri, "dist"),
          vscode.Uri.file(path.join(root, ".waterfall-flow", "assets")),
        ],
      },
    );
    const webview = this.panel.webview;
    const js = webview.asWebviewUri(
      vscode.Uri.joinPath(context.extensionUri, "dist", "webview.js"),
    );
    const css = webview.asWebviewUri(
      vscode.Uri.joinPath(context.extensionUri, "dist", "webview.css"),
    );
    const nonce = randomUUID().replaceAll("-", "");
    webview.html = `<!doctype html><html lang="${language}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${webview.cspSource} data:; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}'; font-src ${webview.cspSource};"><link rel="stylesheet" href="${css}"></head><body><div id="root"></div><script nonce="${nonce}" src="${js}"></script></body></html>`;
    this.orchestrator.onChange = (run, e) => {
      this.run = run;
      if (e) this.events.push(e);
      void this.sendState().catch((e: Error) =>
        vscode.window.showErrorMessage(`Flow: ${e.message}`),
      );
    };
    const configChanges = vscode.workspace.onDidChangeConfiguration?.(
      (event) => {
        if (event.affectsConfiguration("flow.codexPath", vscode.Uri.file(root)))
          void this.sendCodexModels();
      },
    );
    this.panel.onDidDispose(() => {
      this.closed = true;
      configChanges?.dispose();
      this.orchestrator.stop();
      controller = undefined;
    });
    this.panel.webview.onDidReceiveMessage((raw) => {
      // Stop must not wait behind a modal dialog or preflight.
      if (raw?.type === "stop") {
        if (MessageSchema.safeParse(raw).success) this.orchestrator.stop();
        return;
      }
      this.messageQueue = this.messageQueue.then(async () => {
        try {
          const parsed = MessageSchema.parse(raw);
          await this.message(parsed);
        } catch (error: any) {
          await this.panel.webview.postMessage({
            type: "error",
            message: error.message,
          });
          void vscode.window.showErrorMessage(`Flow: ${error.message}`);
        }
      });
    });
  }
  async initialize(): Promise<void> {
    try {
      if (this.orchestrator.active && this.orchestrator.current) {
        this.run = structuredClone(this.orchestrator.current);
        if (this.run.snapshot.schemaVersion === 1)
          this.workflow = this.run.snapshot;
        this.events = await this.store.events(this.run.id);
      } else await this.store.history(true);
      await this.sendState({ restoreEditor: true });
    } catch (error: any) {
      void vscode.window.showErrorMessage(
        localize("Flow could not restore the editor: {0}", error.message),
      );
    }
  }
  dispose(): void {
    this.orchestrator.stop();
    if (!this.closed) this.panel.dispose();
  }
  private editable(): void {
    if (this.orchestrator.active)
      throw new Error(
        localize("A run is active. Wait for it to finish or select Stop before editing the process."),
      );
  }
  private async authorizeSkills(w: Workflow | WorkflowGraph): Promise<void> {
    const permitted = new Set(
      this.context.workspaceState.get<string[]>("flow.selectedSkills", []),
    );
    for (const n of w.nodes)
      if (
        n.type === "skill" &&
        (w.schemaVersion === 1 ||
          w.edges.some(
            ({ type, source }) => type === "uses-skill" && source === n.id,
          ))
      ) {
        const absolute = path.resolve(this.root, n.skillPath);
        try {
          await inside(this.root, absolute);
        } catch {
          if (!permitted.has(absolute))
            throw new Error(
              localize("Skill “{0}” is outside the project. Select its SKILL.md again under Skill.", n.label),
            );
        }
      }
  }
  private async sendState(options: StateOptions = {}): Promise<void> {
    const next = this.stateQueue
      .catch(() => {})
      .then(() => this.sendStateNow(options));
    this.stateQueue = next;
    return next;
  }
  private async sendStateNow({
    waterfallOpened,
    restoreEditor,
  }: StateOptions): Promise<void> {
    if (this.closed) return;
    const icons: Record<string, string> = {};
    for (const n of this.workflow.nodes)
      if (n.type === "agent" && n.iconPath) {
        try {
          const real = await inside(this.root, n.iconPath);
          const assets = await inside(this.root, ".waterfall-flow/assets");
          if (path.dirname(real) !== assets) continue;
          icons[n.id] = this.panel.webview
            .asWebviewUri(vscode.Uri.file(real))
            .toString();
        } catch {
          /* Missing imported asset is reported at preflight. */
        }
      }
    const history = await this.store.history();
    const characters = (await new CharacterRepository(this.store).list()).map(
      (c) => this.editorCharacter(c),
    );
    const [bmadLibrary, bmadSkillLibrary] = await Promise.all([
      this.bmadLibrary.list(),
      this.bmadSkillLibrary.list(),
    ]);
    await this.panel.webview.postMessage({
      type: "state",
      workflow: this.workflow,
      run: this.run,
      events: this.events.slice(-500),
      active: this.orchestrator.active,
      ...(waterfallOpened && { waterfallOpened }),
      ...((restoreEditor || !this.sentEditorSession) && {
        editorSession: this.editorSession,
      }),
      tool: this.orchestrator.adapter.descriptor,
      history,
      icons,
      characters,
      bmadAgents: bmadLibrary.agents,
      bmadLibraryIssue: bmadLibrary.issue,
      bmadSkills: bmadSkillLibrary.skills,
      bmadSkillLibraryIssue: bmadSkillLibrary.issue,
      preferences: await readWorkspacePreferences(this.context.workspaceState),
      executionProfile: readWorkspaceExecutionProfile(
        this.context.workspaceState,
      ),
      reduceMotion: vscode.workspace
        .getConfiguration("flow")
        .get("reduceMotion", false),
    });
    this.sentEditorSession = true;
  }
  private async previewGraph(value: unknown, saved?: true): Promise<void> {
    const result = createWorkflowGraphModel(value);
    await this.panel.webview.postMessage(
      result.valid
        ? {
            type: "graphPreview",
            graph: result.model.graph,
            ...(saved && { saved }),
          }
        : {
            type: "graphPreviewError",
            diagnostics: result.diagnostics.map(({ message }) => message),
          },
    );
  }
  private async sendWorkflowPresets(open?: true): Promise<void> {
    const catalog = await readWorkflowPresets(
      this.context.extensionUri.fsPath,
    ).then(
      (presets) => ({ presets }),
      (error: Error) => ({ presets: [], error: error.message }),
    );
    await this.panel.webview.postMessage({
      type: "workflowPresets",
      ...catalog,
      ...(open && { open }),
    });
  }
  private async pickWorkflowTemplate() {
    while (true) {
      const template = await vscode.window.showQuickPick(
        [
          {
            value: "Custom" as const,
            label: "Custom",
            description: localize("Agents and connections in any order"),
          },
          {
            value: "Waterfall" as const,
            label: "Waterfall",
            description: localize("Six sequential stages"),
          },
        ],
        { title: localize("Flow process template") },
      );
      if (template?.value !== "Custom") return template?.value;

      const custom = await vscode.window.showQuickPick(
        [
          { value: "Custom" as const, label: localize("Without a preset") },
          {
            value: "preset" as const,
            label: localize("From a preset…"),
            description: localize("Catalog of ready-made Custom graphs"),
          },
        ],
        { title: localize("New Custom process") },
      );
      if (custom) return custom.value;
    }
  }

  private async setLanguage(language: LanguagePreference): Promise<void> {
    try {
      await vscode.workspace.getConfiguration("flow").update(
        "language",
        language,
        vscode.ConfigurationTarget.Global,
      );
    } catch {
      await this.panel.webview.postMessage({
        type: "languagePreference",
        language: currentLanguage(),
        error: localize("Could not save the interface language. Try again."),
      });
      return;
    }
    await this.panel.webview.postMessage({ type: "languagePreference", language });
  }
  private async message(m: WebviewMessage): Promise<void> {
    let waterfallOpened: true | undefined;
    switch (m.type) {
      case "preferences":
        await writeWorkspacePreferences(
          this.context.workspaceState,
          m.preferences,
        );
        return;
      case "setLanguage":
        await this.setLanguage(m.language);
        return;
      case "ready":
        await this.sendState({ restoreEditor: true });
        return;
      case "editorSession":
        await this.context.workspaceState.update(editorSessionKey, m.session);
        this.editorSession = m.session;
        return;
      case "listCodexModels":
        void this.sendCodexModels();
        return;
      case "listWorkflowPresets":
        await this.sendWorkflowPresets();
        return;
      case "createFromWorkflowPreset":
        this.editable();
        await this.previewGraph(
          await createWorkflowFromPreset(
            this.context.extensionUri.fsPath,
            m.presetId,
          ),
        );
        return;
      case "saveExecutionProfile":
        await this.saveExecutionProfile(m);
        return;
      case "history":
        await this.panel.webview.postMessage({
          type: "history",
          history: await this.store.history(),
        });
        return;
      case "draft":
        if (
          !this.orchestrator.active &&
          !this.run &&
          m.workflow.id === this.workflow.id
        ) {
          this.workflow = m.workflow;
          await this.context.workspaceState.update(
            "flow.editorDraft",
            this.workflow,
          );
        }
        return;
      case "sampleSkill": {
        this.editable();
        const relative = ".agents/skills/test-calculator/SKILL.md";
        const file = await inside(this.root, relative, false);
        await fs.mkdir(path.dirname(file), { recursive: true });
        try {
          await fs.writeFile(
            file,
            await fs.readFile(
              vscode.Uri.joinPath(
                this.context.extensionUri,
                "resources",
                "skills",
                "test-calculator",
                "SKILL.md",
              ).fsPath,
            ),
            { flag: "wx" },
          );
        } catch (e: any) {
          if (e.code !== "EEXIST") throw e;
        }
        const w = WorkflowSchema.parse(m.workflow);
        if (
          !w.nodes.some((n) => n.type === "skill" && n.skillPath === relative)
        )
          w.nodes.push({
            id: randomUUID(),
            type: "skill",
            label: localize("Calculator testing"),
            skillPath: relative,
            position: { x: 40, y: 480 },
          });
        await loadSkills(this.root, w);
        this.workflow = w;
        break;
      }
      case "new": {
        this.editable();
        const template = m.template ?? (await this.pickWorkflowTemplate());
        if (!template) return;
        this.editable();
        if (template === "preset") {
          await this.sendWorkflowPresets(true);
          return;
        }
        if (template === "Custom") {
          await this.previewGraph(createCustomWorkflow(randomUUID));
          return;
        }
        await installAgents(this.context, this.root, false);
        this.workflow = createWorkflow(randomUUID);
        waterfallOpened = true;
        this.run = undefined;
        this.events = [];
        break;
      }
      case "save":
        this.editable();
        this.workflow = await this.store.saveWorkflow(m.workflow);
        void vscode.window.showInformationMessage(localize("Flow: process saved."));
        break;
      case "saveGraph": {
        this.editable();
        const graph = await this.store.saveGraph(m.graph);
        await this.panel.webview.postMessage({ type: "graphSaved", graph });
        void vscode.window.showInformationMessage(
          localize("Flow: Custom process saved."),
        );
        return;
      }
      case "duplicate": {
        const copy = WorkflowSchema.parse({
          ...m.workflow,
          id: randomUUID(),
          name: localize("{0} — copy", m.workflow.name),
        });
        await this.store.saveWorkflow(copy);
        if (this.orchestrator.active) {
          void vscode.window.showInformationMessage(
            localize("The copy was saved. You can open it for the next run when the current run finishes."),
          );
          return;
        }
        this.workflow = copy;
        this.run = undefined;
        this.events = [];
        break;
      }
      case "open": {
        this.editable();
        const [workflows, graphs] = await Promise.all([
          this.store.workflows(),
          this.store.graphs(),
        ]);
        const choice = await vscode.window.showQuickPick(
          [
            ...workflows.map((workflow) => ({
              label: workflow.name,
              description: `Waterfall · ${workflow.id}`,
              format: "waterfall" as const,
              workflow,
            })),
            ...graphs.map(({ id, name }) => ({
              label: name,
              description: `Custom · ${id}`,
              format: "custom" as const,
              id,
            })),
          ],
          { title: localize("Open a Flow process") },
        );
        if (!choice) return;
        if (choice.format === "custom") {
          await this.previewGraph(await this.store.readGraph(choice.id), true);
          return;
        }
        this.workflow = choice.workflow;
        waterfallOpened = true;
        this.run = undefined;
        this.events = [];
        break;
      }
      case "import": {
        this.editable();
        const files = await vscode.window.showOpenDialog({
          canSelectMany: false,
          filters: { [localize("Flow process")]: ["json"] },
          title: localize("Select a Flow graph"),
        });
        if (!files?.[0]) return;
        const file = files[0].fsPath;
        const value = JSON.parse(await fs.readFile(file, "utf8"));
        if (value?.schemaVersion === WORKFLOW_GRAPH_VERSION) {
          await this.previewGraph(value);
          return;
        }
        const w = WorkflowSchema.parse(value);
        w.id = randomUUID();
        for (const n of w.nodes)
          if (n.type === "skill") n.skillPath = "__reselect__/SKILL.md";
          else delete n.iconPath;
        this.workflow = w;
        waterfallOpened = true;
        this.run = undefined;
        this.events = [];
        void vscode.window.showInformationMessage(
          localize("Flow: import complete. Select local skills and icons again."),
        );
        break;
      }
      case "importBmadAgent": {
        this.editable();
        const files = await vscode.window.showOpenDialog({
          canSelectMany: false,
          filters: { [localize("BMAD agent")]: ["md"] },
          title: localize("Select the BMAD agent SKILL.md"),
        });
        if (!files?.[0]) return;
        await this.panel.webview.postMessage(
          await this.bmadLibrary.preview(files[0].fsPath),
        );
        return;
      }
      case "importBmadSkill": {
        this.editable();
        const files = await vscode.window.showOpenDialog({
          canSelectMany: false,
          filters: { [localize("BMAD skill")]: ["md"] },
          title: localize("Select the BMAD skill SKILL.md"),
        });
        if (!files?.[0]) return;
        await this.panel.webview.postMessage(
          await this.bmadSkillLibrary.preview(files[0].fsPath),
        );
        return;
      }
      case "cancelBmadSkillImport":
        this.bmadSkillLibrary.cancel(m.requestId);
        return;
      case "confirmBmadSkillImport": {
        this.editable();
        const result = await this.bmadSkillLibrary.confirm(
          m.requestId,
          m.replaceId,
        );
        if (result.changed) {
          await this.panel.webview.postMessage({
            type: "bmadSkillPreview",
            preview: result.preview,
          });
          void vscode.window.showWarningMessage(
            localize("The BMAD skill changed after preview. Select it again."),
          );
          return;
        }
        void vscode.window.showInformationMessage(
          m.replaceId
            ? localize("Flow: BMAD skill entry updated.")
            : localize("Flow: the BMAD skill is available in the inspector."),
        );
        break;
      }
      case "cancelBmadImport":
        this.bmadLibrary.cancel(m.requestId);
        return;
      case "confirmBmadImport": {
        this.editable();
        const result = await this.bmadLibrary.confirm(m.requestId, m.replaceId);
        if (result.changed) {
          await this.panel.webview.postMessage({
            type: "bmadPreview",
            preview: result.preview,
          });
          void vscode.window.showWarningMessage(
            localize("The BMAD package changed after preview. Select it again."),
          );
          return;
        }
        void vscode.window.showInformationMessage(
          m.replaceId
            ? localize("Flow: BMAD agent entry updated.")
            : localize("Flow: the BMAD agent is available in the library."),
        );
        break;
      }
      case "exportGraph":
      case "export": {
        const value = m.type === "exportGraph" ? m.graph : m.workflow;
        if (m.type === "exportGraph") {
          const result = createWorkflowGraphModel(value);
          if (!result.valid)
            throw new Error(
              result.diagnostics.map(({ message }) => message).join("\n"),
            );
        }
        const uri = await vscode.window.showSaveDialog({
          defaultUri: vscode.Uri.file(
            path.join(this.root, `${value.id}.flow.json`),
          ),
          filters: { "Flow JSON": ["json"] },
        });
        if (uri)
          await fs.writeFile(
            uri.fsPath,
            JSON.stringify(value, null, 2),
            "utf8",
          );
        return;
      }
      case "pickGraphSkill":
      case "skill": {
        this.editable();
        const files = await vscode.window.showOpenDialog({
          canSelectMany: false,
          filters: { [localize("Skill")]: ["md"] },
          title: localize("Select SKILL.md"),
        });
        if (!files?.[0]) return;
        const selected = files[0].fsPath;
        if (path.basename(selected) !== "SKILL.md")
          throw new Error(localize("Select a file named SKILL.md."));
        const relative = path.relative(this.root, selected);
        const skillPath = relative.startsWith("..") ? selected : relative;
        const label = path.basename(path.dirname(selected));
        if (m.type === "pickGraphSkill") {
          await readSkill(this.root, { label, skillPath });
          const allowed = this.context.workspaceState.get<string[]>(
            "flow.selectedSkills",
            [],
          );
          await this.context.workspaceState.update("flow.selectedSkills", [
            ...new Set([...allowed, selected]),
          ]);
          await this.panel.webview.postMessage({
            type: "graphSkill",
            requestId: m.requestId,
            node: { id: randomUUID(), type: "skill", label, skillPath },
          });
          return;
        }
        const w = WorkflowSchema.parse(m.workflow);
        const replace = w.nodes.find(
          (n) => n.type === "skill" && n.skillPath === "__reselect__/SKILL.md",
        );
        if (replace?.type === "skill") {
          replace.skillPath = skillPath;
          replace.label = label;
        } else
          w.nodes.push({
            id: randomUUID(),
            type: "skill",
            label,
            skillPath,
            position: { x: 100, y: 450 },
          });
        await loadSkills(this.root, w);
        const allowed = this.context.workspaceState.get<string[]>(
          "flow.selectedSkills",
          [],
        );
        await this.context.workspaceState.update("flow.selectedSkills", [
          ...new Set([...allowed, selected]),
        ]);
        this.workflow = w;
        break;
      }
      case "pickGraphCharacter":
      case "icon": {
        this.editable();
        const files = await vscode.window.showOpenDialog({
          canSelectMany: false,
          filters: { [localize("Icons")]: ["png", "webp"] },
        });
        if (!files?.[0]) return;
        const character = await new CharacterRepository(this.store).import(
          files[0].fsPath,
        );
        if (m.type === "pickGraphCharacter") {
          await this.panel.webview.postMessage({
            type: "graphCharacter",
            requestId: m.requestId,
            character: this.editorCharacter(character),
          });
          return;
        }
        const w = WorkflowSchema.parse(m.workflow);
        const n = w.nodes.find((n) => n.id === m.nodeId);
        if (n?.type === "agent") n.iconPath = character.path;
        this.workflow = w;
        break;
      }
      case "preview": {
        const w = WorkflowSchema.parse(m.workflow);
        await this.authorizeSkills(w);
        await loadSkills(this.root, w, m.nodeId);
        const node = w.nodes.find(
          (n): n is AgentNode => n.id === m.nodeId && n.type === "agent",
        );
        if (!node) throw new Error(localize("Select an agent."));
        const stage = methodologies[w.methodologyId]?.stages.find(
          (s) => s.id === node.stageId,
        );
        if (!stage) throw new Error(localize("Unknown stage."));
        await installAgents(this.context, this.root, false);
        const prompt = compilePrompt(
          w,
          node,
          stage,
          { id: "PREVIEW" },
          { id: "PREVIEW" },
          ".waterfall-flow/runs/PREVIEW/artifacts",
          [],
          await loadRole(this.root, node.role),
        );
        const doc = await vscode.workspace.openTextDocument({
          content: prompt,
          language: "plaintext",
        });
        await vscode.window.showTextDocument(doc, vscode.ViewColumn.Beside);
        const choice = await vscode.window.showInformationMessage(
          localize("Preview: IDs and inputs are filled in when the run starts."),
          localize("Copy"),
        );
        if (choice) await vscode.env.clipboard.writeText(prompt);
        return;
      }
      case "playGraph": {
        this.editable();
        const profile = readWorkspaceExecutionProfile(
          this.context.workspaceState,
        );
        const result = validateWorkflowGraphForRun(m.graph);
        if (!result.valid)
          throw new Error(
            result.diagnostics.map(({ message }) => message).join("\n"),
          );
        await this.authorizeSkills(result.graph);
        await this.verifyExecutable();
        this.events = [];
        void this.orchestrator.startCustom(result.graph, profile).then(
          async (run) => {
            this.run = run;
            await this.sendState();
          },
          (e) =>
            this.panel.webview.postMessage({
              type: "error",
              message: e.message,
            }),
        );
        return;
      }
      case "startFrom":
      case "play": {
        this.editable();
        const profile = readWorkspaceExecutionProfile(
          this.context.workspaceState,
        );
        const errors = validateWorkflow(m.workflow);
        if (errors.length) throw new Error(errors.join("\n"));
        this.workflow = WorkflowSchema.parse(m.workflow);
        const previous =
          m.type === "startFrom" && m.runId
            ? (await this.store.history()).find((r) => r.id === m.runId)
            : undefined;
        if (m.type === "startFrom" && m.runId && !previous)
          throw new Error(localize("The original run was not found."));
        if (previous && !previous.execution)
          void vscode.window.showWarningMessage(
            localize("The original run parameters were not saved. This retry inherits the Codex settings."),
          );
        await this.preflight(this.workflow);
        await this.store.saveWorkflow(this.workflow);
        this.events = [];
        void this.orchestrator
          .start(
            this.workflow,
            previous,
            m.type === "startFrom" ? m.stageId : undefined,
            m.type === "startFrom",
            profile,
          )
          .then(
            async (run) => {
              this.run = run;
              await this.sendState();
            },
            (e) =>
              this.panel.webview.postMessage({
                type: "error",
                message: e.message,
              }),
          );
        return;
      }
      case "retry": {
        this.editable();
        const previous = (await this.store.history()).find(
          (r) => r.id === m.runId,
        );
        if (!previous) throw new Error(localize("Run not found."));
        if (previous.snapshot.schemaVersion !== 1)
          throw new Error(localize("For Custom, run the whole graph."));
        const details = previous.execution
          ? undefined
          : localize("The original run parameters were not saved. The execution profile inherits the Codex settings.");
        const choice = await vscode.window.showWarningMessage(
          localize("Retrying creates a revision. Later results become stale. Existing changes are kept."),
          { modal: true, detail: details },
          localize("Create revision"),
        );
        if (!choice) return;
        this.workflow = previous.snapshot;
        await this.preflight(this.workflow);
        this.events = [];
        void this.orchestrator
          .start(previous.snapshot, previous, m.stageId, !!previous.startStage)
          .then(
            async (run) => {
              this.run = run;
              await this.sendState();
            },
            (e) =>
              this.panel.webview.postMessage({
                type: "error",
                message: e.message,
              }),
          );
        return;
      }
      case "selectRun": {
        this.editable();
        this.run = (await this.store.history()).find((r) => r.id === m.runId);
        if (this.run) {
          if (this.run.snapshot.schemaVersion === 1) {
            this.workflow = this.run.snapshot;
            waterfallOpened = true;
          }
          this.events = await this.store.events(this.run.id);
        }
        break;
      }
      case "artifact": {
        const file = await inside(this.root, m.path);
        await vscode.commands.executeCommand(
          "vscode.open",
          vscode.Uri.file(file),
        );
        return;
      }
      default:
        throw new Error(localize("Unknown command."));
    }
    await this.context.workspaceState.update("flow.editorDraft", this.workflow);
    await this.sendState({ waterfallOpened });
  }
  private async preflight(w: Workflow): Promise<void> {
    await this.authorizeSkills(w);
    await loadSkills(this.root, w);
    await installAgents(this.context, this.root, false);
    for (const n of w.nodes)
      if (n.type === "agent") await loadRole(this.root, n.role);
    await this.verifyExecutable();
  }
  private editorCharacter(character: Character) {
    return {
      ...character,
      url: this.panel.webview
        .asWebviewUri(vscode.Uri.file(path.resolve(this.root, character.path)))
        .toString(),
    };
  }
  private codexExecutable(): Promise<string> {
    const executable = vscode.workspace
      .getConfiguration("flow", vscode.Uri.file(this.root))
      .get("codexPath", "codex");
    return resolveCodexExecutable(
      executable,
      vscode.extensions?.getExtension("openai.chatgpt")?.extensionPath,
    );
  }
  private async saveExecutionProfile({
    requestId,
    profile,
  }: Extract<WebviewMessage, { type: "saveExecutionProfile" }>): Promise<void> {
    const fail = async (message: string) => {
      await this.panel.webview.postMessage({
        type: "executionProfileSaveError",
        requestId,
        message,
      });
    };
    if (profile) {
      const catalog = await this.sendCodexModels();
      const issue = catalog
        ? (catalog.error ?? executionProfileIssue(profile, catalog.models))
        : localize("The Codex model catalog is unavailable.");
      if (issue) return fail(issue);
    }
    try {
      await writeWorkspaceExecutionProfile(
        this.context.workspaceState,
        profile ?? undefined,
      );
    } catch {
      return fail(
        localize("Could not save the execution profile. Try again."),
      );
    }
    await this.panel.webview.postMessage({
      type: "executionProfileSaved",
      requestId,
      profile,
    });
  }
  private async sendCodexModels() {
    const adapter = this.orchestrator.adapter;
    if (!(adapter instanceof CodexAdapter) || this.closed) return;
    const request = ++this.catalogRequest;
    const response: {
      models: Awaited<ReturnType<CodexAdapter["listModels"]>>;
      error?: string;
    } = await adapter.listModels().then(
      (models) => ({ models }),
      (error: unknown) => ({ models: [], error: codexCatalogError(error) }),
    );
    if (!this.closed && request === this.catalogRequest) {
      await Promise.resolve(
        this.panel.webview.postMessage({ type: "codexModels", ...response }),
      ).catch(() => undefined);
    }
    return response;
  }
  private async verifyExecutable(): Promise<void> {
    const executable = await this.codexExecutable();
    await runFile(executable, ["--version"], {
      cwd: this.root,
      windowsHide: true,
      timeout: 15000,
    });
  }
}
