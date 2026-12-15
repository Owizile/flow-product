import { test } from "node:test";
import assert from "node:assert/strict";
import Module from "node:module";
import path from "node:path";
import { promises as fs } from "node:fs";
import { randomUUID } from "node:crypto";

test("editor host: history is metadata only; draft, characters and optional calculator skill survive reopening", async () => {
  const parent = path.resolve(".test/tmp");
  await fs.mkdir(parent, { recursive: true });
  const root = await fs.mkdtemp(path.join(parent, "editor-"));
  const commands = new Map<string, () => Promise<void>>(),
    saved = new Map<string, unknown>();
  const panels: any[] = [],
    errors: string[] = [];
  let selectedFile: string | undefined;
  let quickPickIndex = 0;
  const quickPickQueue: number[] = [];
  const quickPickMenus: string[][] = [];
  let language: string | undefined;
  const exportFile = path.join(root, "exported.flow.json");
  const uri = (file: string) => ({
    fsPath: file,
    scheme: "file",
    toString: () => `mock:${file}`,
  });
  const api: any = {
    Uri: {
      file: uri,
      joinPath: (base: any, ...parts: string[]) =>
        uri(path.join(base.fsPath, ...parts)),
    },
    ViewColumn: { One: 1, Beside: 2 },
    ConfigurationTarget: { Global: 1 },
    env: { language: "ru" },
    workspace: {
      isTrusted: true,
      workspaceFolders: [{ uri: uri(root) }],
      getConfiguration: () => ({
        get: (key: string, fallback: any) =>
          key === "language" ? (language ?? fallback) : fallback,
        update: async (key: string, value: string, target: number) => {
          assert.equal(key, "language");
          assert.equal(target, api.ConfigurationTarget.Global);
          language = value;
        },
      }),
    },
    commands: {
      registerCommand: (name: string, fn: () => Promise<void>) => {
        commands.set(name, fn);
        return { dispose() {} };
      },
    },
    window: {
      showInformationMessage: async () => {},
      showErrorMessage: async (e: string) => {
        errors.push(e);
      },
      showOpenDialog: async () =>
        selectedFile ? [uri(selectedFile)] : undefined,
      showQuickPick: async (items: Array<{ label: string }>) => {
        quickPickMenus.push(items.map(({ label }) => label));
        return items[quickPickQueue.shift() ?? quickPickIndex];
      },
      showSaveDialog: async () => uri(exportFile),
      createWebviewPanel: () => {
        const panel: any = {
          messages: [],
          reveal() {},
          webview: {
            html: "",
            cspSource: "mock:",
            asWebviewUri: (u: any) => u,
            postMessage: async (m: any) => {
              panel.messages.push(structuredClone(m));
              return true;
            },
            onDidReceiveMessage: (fn: any) => (panel.receive = fn),
          },
          onDidDispose: (fn: any) => (panel.onDispose = fn),
          dispose: () => panel.onDispose(),
        };
        panels.push(panel);
        return panel;
      },
    },
  };
  const context: any = {
    extensionUri: uri(process.cwd()),
    subscriptions: [],
    workspaceState: {
      get: (key: string, fallback: any) =>
        saved.has(key) ? saved.get(key) : fallback,
      update: async (key: string, value: unknown) => {
        saved.set(key, structuredClone(value));
      },
    },
  };
  const original = (Module as any)._load;
  let extension: any;
  try {
    (Module as any)._load = function (name: string, ...args: any[]) {
      return name === "vscode" ? api : original.call(this, name, ...args);
    };
    extension = require("../src/extension");
  } finally {
    (Module as any)._load = original;
  }
  const wait = async (condition: () => boolean) => {
    const until = Date.now() + 4000;
    while (!condition()) {
      if (Date.now() > until)
        throw new Error(`Editor response timeout: ${errors.join("; ")}`);
      await new Promise((r) => setTimeout(r, 10));
    }
  };
  const latest = (panel: any) =>
    panel.messages.filter((m: any) => m.type === "state").at(-1);
  const send = async (panel: any, message: any) => {
    const count = panel.messages.length;
    panel.receive(message);
    await wait(() => panel.messages.length > count);
    return panel.messages.at(-1);
  };
  try {
    extension.activate(context);
    await commands.get("flow.open")!();
    let panel = panels.at(-1);
    assert.match(panel.webview.html, /<html lang="en">/);
    let state = latest(panel);
    assert.deepEqual(state.editorSession, { mode: "custom" });
    assert.equal(
      state.workflow.nodes.filter((n: any) => n.type === "skill").length,
      0,
    );
    for (let i = 1; i < 6; i++) {
      assert.ok(
        state.workflow.nodes[i].position.x >
          state.workflow.nodes[i - 1].position.x,
      );
      assert.ok(
        state.workflow.nodes[i].position.y >
          state.workflow.nodes[i - 1].position.y,
      );
    }
    const draft = structuredClone(state.workflow);
    const preferences = {
      size: "large",
      panelCollapsed: true,
      focusCanvas: true,
    };
    const beforePreferences = panel.messages.length;
    panel.receive({ type: "preferences", preferences });
    await wait(
      () => (saved.get("flow.uiPreferences") as any)?.size === "large",
    );
    assert.equal(
      panel.messages.length,
      beforePreferences,
      "Preferences must not replace the graph",
    );
    draft.nodes[0].position = { x: 725, y: 385 };
    panel.receive({ type: "draft", workflow: draft });
    await wait(
      () => (saved.get("flow.editorDraft") as any)?.nodes[0].position.x === 725,
    );
    const statesBefore = panel.messages.filter(
      (m: any) => m.type === "state",
    ).length;
    const history = await send(panel, { type: "history" });
    assert.equal(history.type, "history");
    assert.equal(
      panel.messages.filter((m: any) => m.type === "state").length,
      statesBefore,
    );
    assert.deepEqual(await send(panel, { type: "setLanguage", language: "ru" }), {
      type: "languagePreference",
      language: "ru",
    });
    panel.dispose();
    await commands.get("flow.open")!();
    panel = panels.at(-1);
    assert.match(panel.webview.html, /<html lang="ru">/);
    state = latest(panel);
    assert.deepEqual(state.workflow.nodes[0].position, { x: 725, y: 385 });
    assert.equal(state.workflow.nodes[0].label, draft.nodes[0].label);
    assert.deepEqual(state.editorSession, { mode: "waterfall" });
    panel.dispose();
    language = "auto";
    await commands.get("flow.open")!();
    panel = panels.at(-1);
    assert.match(panel.webview.html, /<html lang="en">/);
    state = latest(panel);
    const migratedPreferences = {
      ...preferences,
      panelCollapsed: false,
      focusCanvas: false,
      panels: {
        library: false,
        inspector: false,
        brief: false,
        execution: false,
      },
    };
    assert.deepEqual(state.preferences, migratedPreferences);
    const panelPreferences = {
      ...migratedPreferences,
      layout: { libraryWidth: 350 },
      panels: {
        library: false,
        inspector: true,
        brief: false,
        execution: false,
      },
    };
    panel.receive({ type: "preferences", preferences: panelPreferences });
    await wait(
      () =>
        (saved.get("flow.uiPreferences") as any)?.layout?.libraryWidth === 350,
    );
    panel.dispose();
    await commands.get("flow.open")!();
    panel = panels.at(-1);
    state = latest(panel);
    assert.deepEqual(state.preferences, panelPreferences);
    assert.deepEqual(state.workflow.nodes[0].position, { x: 725, y: 385 });
    selectedFile = path.join(root, "character.png");
    await fs.writeFile(
      selectedFile,
      Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6mvkAAAAASUVORK5CYII=",
        "base64",
      ),
    );
    state = await send(panel, {
      type: "icon",
      workflow: state.workflow,
      nodeId: "requirements",
    });
    assert.equal(state.characters.length, 1);
    const characterPath = state.characters[0].path;
    assert.equal(state.workflow.nodes[0].iconPath, characterPath);
    panel.dispose();
    await commands.get("flow.open")!();
    panel = panels.at(-1);
    state = latest(panel);
    assert.equal(state.characters[0].path, characterPath);
    assert.equal(state.workflow.nodes[0].iconPath, characterPath);
    const firstTemplate = await send(panel, { type: "new" });
    assert.equal(firstTemplate.type, "graphPreview");
    assert.deepEqual(firstTemplate.graph.nodes, []);
    assert.deepEqual(quickPickMenus.slice(-2), [
      ["Custom", "Waterfall"],
      ["Without a preset", "From a preset…"],
    ]);
    quickPickIndex = 1;
    state = await send(panel, { type: "new" });
    assert.equal(state.waterfallOpened, true);
    assert.equal(state.characters.length, 1);
    assert.equal(
      state.workflow.nodes.filter((n: any) => n.type === "skill").length,
      0,
    );
    state = await send(panel, {
      type: "sampleSkill",
      workflow: state.workflow,
    });
    assert.equal(state.workflow.nodes.length, 7);
    assert.equal(state.workflow.nodes[6].label, "Calculator testing");
    assert.ok(
      (
        await fs.readFile(
          path.join(root, ".agents/skills/test-calculator/SKILL.md"),
          "utf8",
        )
      ).includes("name: test-calculator"),
    );
    state = await send(panel, { type: "new" });
    assert.equal(state.workflow.nodes.length, 6);
    assert.equal(state.characters.length, 1);
    assert.equal(
      (await fs.readdir(path.join(root, ".codex/agents"))).length,
      6,
    );

    const requirements = path.join(root, ".codex/agents/wf_requirements.toml");
    const customizedRole =
      (await fs.readFile(requirements, "utf8")) + "\n# Локальные правки\n";
    await fs.writeFile(requirements, customizedRole, "utf8");
    state = await send(panel, { type: "new" });
    assert.equal(await fs.readFile(requirements, "utf8"), customizedRole);
    const waterfall = state.workflow;
    await send(panel, { type: "save", workflow: waterfall });
    quickPickIndex = 0;
    const custom = await send(panel, { type: "new" });
    assert.equal(custom.type, "graphPreview");
    assert.deepEqual(custom.graph.nodes, []);
    assert.deepEqual(custom.graph.edges, []);
    assert.deepEqual(saved.get("flow.editorDraft"), waterfall);
    const customDraft = {
      graph: { ...custom.graph, name: "Черновик Custom" },
      dirty: true,
    };
    panel.receive({
      type: "editorSession",
      session: { mode: "custom", custom: customDraft },
    });
    await wait(
      () => (saved.get("flow.editorSession") as any)?.mode === "custom",
    );
    panel.dispose();
    await commands.get("flow.open")!();
    panel = panels.at(-1);
    assert.deepEqual(latest(panel).editorSession, {
      mode: "custom",
      custom: customDraft,
    });
    assert.deepEqual(latest(panel).workflow, waterfall);
    panel.receive({
      type: "editorSession",
      session: { mode: "waterfall", custom: customDraft },
    });
    await wait(
      () => (saved.get("flow.editorSession") as any)?.mode === "waterfall",
    );
    panel.dispose();
    await commands.get("flow.open")!();
    panel = panels.at(-1);
    assert.deepEqual(latest(panel).editorSession, {
      mode: "waterfall",
      custom: customDraft,
    });
    quickPickQueue.push(0, -1, -1);
    const beforeCancel = panel.messages.length;
    const menusBeforeCancel = quickPickMenus.length;
    panel.receive({ type: "new" });
    await wait(() => quickPickMenus.length === menusBeforeCancel + 3);
    await send(panel, { type: "history" });
    assert.deepEqual(quickPickMenus.slice(menusBeforeCancel), [
      ["Custom", "Waterfall"],
      ["Without a preset", "From a preset…"],
      ["Custom", "Waterfall"],
    ]);
    assert.deepEqual(
      panel.messages.slice(beforeCancel).map((m: any) => m.type),
      ["history"],
    );
    quickPickQueue.push(0, 1);
    const catalog = await send(panel, { type: "new" });
    assert.equal(catalog.type, "workflowPresets");
    assert.equal(catalog.open, true);
    assert.equal(catalog.presets.length, 4);
    assert.deepEqual(saved.get("flow.editorDraft"), waterfall);
    assert.deepEqual(saved.get("flow.editorSession"), {
      mode: "waterfall",
      custom: customDraft,
    });
    assert.deepEqual(await send(panel, { type: "listWorkflowPresets" }), {
      type: "workflowPresets",
      presets: catalog.presets,
    });
    const preset = catalog.presets[0];
    const presetCopy = await send(panel, {
      type: "createFromWorkflowPreset",
      presetId: preset.id,
    });
    assert.equal(presetCopy.type, "graphPreview");
    assert.equal(presetCopy.saved, undefined);
    assert.notEqual(presetCopy.graph.id, preset.graph.id);
    assert.deepEqual(
      { ...presetCopy.graph, id: preset.graph.id },
      preset.graph,
    );
    quickPickIndex = 0;
    selectedFile = path.resolve("examples/custom-graphs/branching.flow.json");
    const example = await send(panel, { type: "import" });
    assert.equal(example.type, "graphPreview");
    assert.equal(example.graph.nodes.length, 3);
    assert.deepEqual(
      example.graph.edges.map(({ source, target }: any) => [source, target]),
      [
        ["start", "left"],
        ["start", "right"],
      ],
    );

    selectedFile = path.join(root, "custom.flow.json");
    await fs.writeFile(selectedFile, JSON.stringify(example.graph), "utf8");
    assert.deepEqual(await send(panel, { type: "import" }), example);

    const savedGraph = structuredClone(example.graph);
    savedGraph.name = "Сохранённое ветвление";
    savedGraph.nodes[0].role = "Организатор ветвей";
    const graphPath = path.join(
      root,
      ".waterfall-flow/graphs",
      `${savedGraph.id}.json`,
    );
    assert.deepEqual(
      await send(panel, { type: "saveGraph", graph: savedGraph }),
      {
        type: "graphSaved",
        graph: savedGraph,
      },
    );
    assert.deepEqual(
      JSON.parse(await fs.readFile(graphPath, "utf8")),
      savedGraph,
    );
    assert.deepEqual(
      JSON.parse(await fs.readFile(selectedFile, "utf8")),
      example.graph,
    );
    panel.dispose();
    await commands.get("flow.open")!();
    panel = panels.at(-1);
    quickPickIndex = 1;
    assert.deepEqual(await send(panel, { type: "open" }), {
      type: "graphPreview",
      graph: savedGraph,
      saved: true,
    });
    quickPickIndex = 0;

    panel.receive({ type: "exportGraph", graph: example.graph });
    await wait(
      () =>
        require("node:fs").statSync(exportFile, { throwIfNoEntry: false })
          ?.size > 0,
    );
    assert.deepEqual(
      JSON.parse(await fs.readFile(exportFile, "utf8")),
      example.graph,
    );
    const customFile = selectedFile;
    selectedFile = exportFile;
    assert.deepEqual(await send(panel, { type: "import" }), example);
    selectedFile = customFile;

    example.graph.edges[0].target = "missing";
    await fs.writeFile(selectedFile, JSON.stringify(example.graph), "utf8");
    const invalid = await send(panel, { type: "import" });
    assert.equal(invalid.type, "graphPreviewError");
    assert.match(invalid.diagnostics[0], /start-left.*missing/);
    assert.deepEqual(saved.get("flow.editorDraft"), waterfall);
    state = await send(panel, { type: "open" });
    assert.equal(state.waterfallOpened, true);
    assert.deepEqual(state.workflow, waterfall);
    selectedFile = path.join(root, "waterfall.flow.json");
    await fs.writeFile(selectedFile, JSON.stringify(waterfall), "utf8");
    const imported = await send(panel, { type: "import" });
    assert.equal(imported.type, "state");
    assert.equal(imported.waterfallOpened, true);
    assert.equal(imported.editorSession, undefined);
    assert.notEqual(imported.workflow.id, waterfall.id);
    assert.deepEqual(imported.workflow.nodes, waterfall.nodes);
    assert.deepEqual(
      JSON.parse(await fs.readFile(selectedFile, "utf8")),
      waterfall,
    );
    selectedFile = path.resolve(
      "examples/bmad/preview/bmad-agent-demo/SKILL.md",
    );
    const bmad = await send(panel, { type: "importBmadAgent" });
    assert.equal(bmad.type, "bmadPreview");
    assert.ok(bmad.preview.agent);
    selectedFile = path.join(root, "character.png");
    const requestId = randomUUID();
    const chosen = await send(panel, { type: "pickGraphCharacter", requestId });
    assert.equal(chosen.type, "graphCharacter");
    assert.equal(chosen.requestId, requestId);
    assert.equal(chosen.character.name, "character.png");
    assert.notEqual(chosen.character.path, characterPath);
    assert.deepEqual(latest(panel).workflow, imported.workflow);
    const reopened = await send(panel, { type: "ready" });
    assert.ok(
      reopened.characters.some(
        ({ path }: { path: string }) => path === chosen.character.path,
      ),
    );
    assert.deepEqual(errors, []);
  } finally {
    extension?.deactivate();
    for (const item of context.subscriptions) item.dispose();
    const real = await fs.realpath(root);
    if (!real.startsWith(parent + path.sep))
      throw new Error("Unsafe cleanup target");
    await fs.rm(real, { recursive: true, force: true });
  }
});
