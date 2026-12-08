const { chromium } = require("playwright");
const fs = require("node:fs/promises");
const path = require("node:path");
const { createWorkflow } = require("../dist/runtime.cjs");
const { randomUUID } = require("node:crypto");
(async () => {
  const executablePath =
    process.env.FLOW_CHROMIUM_PATH ||
    path.join(
      process.env.LOCALAPPDATA,
      "ms-playwright",
      "chromium-1129",
      "chrome-win",
      "chrome.exe",
    );
  const browser = await chromium.launch({ executablePath, headless: true });
  try {
    const page = await browser.newPage({
      viewport: { width: 1500, height: 1000 },
      deviceScaleFactor: 1,
    });
    const errors = [];
    page.on("pageerror", (e) => {
      errors.push(e.message);
      console.error("WEBVIEW", e.message);
    });
    const workflow = createWorkflow(randomUUID);
    workflow.name = "Учебный проект";
    workflow.task =
      "Создать локальный CLI для списка задач с хранением в JSON.";
    const state = {
      type: "state",
      workflow,
      events: [],
      active: false,
      history: [],
      icons: {},
      reduceMotion: true,
    };
    await page.route("http://localhost/flow", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: '<html lang="ru"><head></head><body><div id="root"></div></body></html>',
      }),
    );
    await page.addInitScript((s) => {
      window.__messages = [];
      window.acquireVsCodeApi = () => ({
        postMessage(m) {
          window.__messages.push(m);
          if (m.type === "preferences")
            localStorage.setItem("preferences", JSON.stringify(m.preferences));
          if (m.type === "history")
            setTimeout(
              () =>
                window.dispatchEvent(
                  new MessageEvent("message", {
                    data: { type: "history", history: [] },
                  }),
                ),
              0,
            );
          if (m.type === "ready")
            setTimeout(() => {
              const preferences = JSON.parse(
                localStorage.getItem("preferences"),
              );
              window.dispatchEvent(
                new MessageEvent("message", {
                  data: { ...s, ...(preferences && { preferences }) },
                }),
              );
            }, 10);
        },
        getState() {
          return window.__editorState;
        },
        setState(value) {
          window.__editorState = value;
        },
      });
    }, state);
    const loadEditor = async () => {
      await page.goto("http://localhost/flow");
      await page.addStyleTag({ path: path.resolve("dist/webview.css") });
      await page.addScriptTag({ path: path.resolve("dist/webview.js") });
      await page.getByRole("button", { name: "▶ Запустить" }).waitFor();
    };
    await loadEditor();
    const sizePicker = page.getByLabel("Интерфейс", { exact: true });
    const withSettings = async (section, action) => {
      await page
        .getByRole("button", { name: "Настройки", exact: true })
        .click();
      await page.getByRole("tab", { name: section, exact: true }).click();
      await action();
      await page
        .getByRole("button", { name: "Закрыть настройки", exact: true })
        .click();
    };
    const setSize = (value) =>
      withSettings("Внешний вид", () => sizePicker.selectOption(value));
    const setWorkspaceOption = (name, checked) =>
      withSettings("Рабочая область", () =>
        page.getByRole("checkbox", { name, exact: true }).setChecked(checked),
      );
    for (const [preset, expected] of [
      ["compact", 12],
      ["comfortable", 14],
      ["large", 16],
    ]) {
      await setSize(preset);
      await page.waitForFunction(
        (size) =>
          parseFloat(getComputedStyle(document.documentElement).fontSize) ===
          size,
        expected,
      );
    }
    const workspaceHeight = await page
      .locator(".workspace")
      .evaluate((el) => el.clientHeight);
    await setWorkspaceOption("Панель выполнения", false);
    if (await page.locator(".execution").isVisible())
      throw new Error("Execution panel still visible");
    if (
      (await page.locator(".workspace").evaluate((el) => el.clientHeight)) <=
      workspaceHeight
    )
      throw new Error("Hiding panel did not free space");
    await setWorkspaceOption("Панель выполнения", true);
    await page.getByRole("button", { name: "История", exact: true }).click();
    await setWorkspaceOption("Библиотека", false);
    if (await page.locator(".library").isVisible())
      throw new Error("Library still visible");
    await setWorkspaceOption("Библиотека", true);
    await setSize("comfortable");
    const layoutGeometry = () =>
      page.evaluate(() => {
        const bounds = (selector) =>
          document.querySelector(selector).getBoundingClientRect();
        return {
          library: bounds(".workspace > .library").toJSON(),
          inspector: bounds(".workspace > .inspector").toJSON(),
          execution: bounds(".execution").toJSON(),
          canvas: bounds(".workspace > .canvas-shell").toJSON(),
          width: document.documentElement.clientWidth,
          scrollWidth: document.documentElement.scrollWidth,
        };
      });
    const defaultLayout = await layoutGeometry();
    await withSettings("Внешний вид", async () => {
      await page.getByLabel("Боковые панели").selectOption("swapped");
      await page
        .getByRole("combobox", { name: "Панель выполнения", exact: true })
        .selectOption("top");
      await page
        .getByRole("slider", { name: "Ширина библиотеки" })
        .press("End");
      await page
        .getByRole("slider", { name: "Высота панели выполнения" })
        .press("End");
      const preview = await page
        .locator(".layout-preview-content")
        .evaluate((preview) => ({
          sides: preview.dataset.sidePanels,
          execution: preview.dataset.executionPosition,
          libraryWidth: preview.style.getPropertyValue("--flow-library-width"),
          executionHeight: preview.style.getPropertyValue(
            "--flow-execution-height",
          ),
        }));
      if (
        preview.sides !== "swapped" ||
        preview.execution !== "top" ||
        preview.libraryWidth !== "420px" ||
        preview.executionHeight !== "420px"
      )
        throw new Error("Layout preview did not follow draft input");
      if ((await layoutGeometry()).library.x !== defaultLayout.library.x)
        throw new Error("Layout was applied before confirmation");
      await page.getByRole("button", { name: "Применить макет" }).click();
    });
    const changedLayout = await layoutGeometry();
    if (
      changedLayout.inspector.right > changedLayout.canvas.left ||
      changedLayout.library.left < changedLayout.canvas.right ||
      changedLayout.execution.bottom > changedLayout.canvas.top ||
      changedLayout.library.width !== 420 ||
      changedLayout.execution.height !== 420
    )
      throw new Error("Layout not applied: " + JSON.stringify(changedLayout));
    for (const width of [900, 600]) {
      await page.setViewportSize({ width, height: 600 });
      const geometry = await layoutGeometry();
      if (geometry.scrollWidth > geometry.width || geometry.canvas.height < 120)
        throw new Error(
          "Adjusted layout unusable: " + JSON.stringify(geometry),
        );
    }
    await page.setViewportSize({ width: 1500, height: 1000 });
    await loadEditor();
    await page.locator('#root > [data-side-panels="swapped"]').waitFor();
    if (
      (await layoutGeometry()).library.width !== changedLayout.library.width ||
      (await layoutGeometry()).execution.height !==
        changedLayout.execution.height
    )
      throw new Error("Saved layout was not restored after reopening");
    await withSettings("Внешний вид", async () => {
      await page.getByLabel("Боковые панели").selectOption("standard");
      await page
        .getByRole("combobox", { name: "Панель выполнения", exact: true })
        .selectOption("bottom");
      await page
        .getByRole("button", {
          name: "Автоматический размер: ширина библиотеки",
        })
        .click();
      await page
        .getByRole("button", {
          name: "Автоматический размер: высота панели выполнения",
        })
        .click();
      await page.getByRole("button", { name: "Применить макет" }).click();
    });
    const restoredLayout = await layoutGeometry();
    if (
      restoredLayout.library.width !== defaultLayout.library.width ||
      restoredLayout.library.x !== defaultLayout.library.x ||
      restoredLayout.execution.height !== defaultLayout.execution.height
    )
      throw new Error("Automatic layout settings were not restored");
    await setWorkspaceOption("Библиотека", false);
    await setSize("large");
    await withSettings("Внешний вид", async () => {
      await page.getByLabel("Боковые панели").selectOption("swapped");
      await page.getByRole("button", { name: "Применить макет" }).click();
      await page.getByRole("button", { name: "Сбросить макет" }).click();
    });
    const reset = await page.evaluate(() =>
      JSON.parse(localStorage.getItem("preferences")),
    );
    if (
      reset.layout ||
      !Object.values(reset.panels).every(Boolean) ||
      reset.size !== "large"
    )
      throw new Error("Workspace reset did not preserve the interface size");
    await page.locator(".workspace > .library").waitFor();
    await setSize("comfortable");
    await page
      .getByRole("button", { name: "Читать выбранную карточку", exact: true })
      .click();
    await page.waitForFunction(() =>
      document
        .querySelector(".react-flow__viewport")
        .style.transform.includes("scale(1)"),
    );
    await page.locator(".react-flow__controls-fitview").click();
    const persisted = await page.evaluate(() => window.__editorState);
    if (
      persisted.preferences.size !== "comfortable" ||
      persisted.preferences.panelCollapsed ||
      persisted.preferences.focusCanvas
    )
      throw new Error("UI preferences not persisted with workflow");
    await page.getByLabel("Название процесса").fill("Проверка UI");
    await page
      .getByLabel("Общая задача", { exact: false })
      .fill("Сделать маленькое CLI-приложение");
    const firstTask = page.locator("#task-requirements");
    await firstTask.click();
    await firstTask.fill("Проверенная задача агента");
    const delegation = page.getByRole("checkbox", {
      name: "Разрешить агенту создавать субагентов",
    });
    if (await delegation.isChecked())
      throw new Error("Delegation must be disabled for legacy workflows");
    await delegation.check();
    await page.getByRole("button", { name: "Сохранить", exact: true }).click();
    const saved = await page.evaluate(() =>
      window.__messages.find((m) => m.type === "save"),
    );
    if (
      saved.workflow.name !== "Проверка UI" ||
      saved.workflow.nodes[0].task !== "Проверенная задача агента" ||
      saved.workflow.nodes[0].allowDelegation !== true
    )
      throw new Error(
        "Edited data not in save message: " +
          JSON.stringify({
            name: saved.workflow.name,
            task: saved.workflow.nodes[0].task,
          }),
      );
    await delegation.uncheck();
    await page.getByRole("button", { name: "Сохранить", exact: true }).click();
    const delegationDisabled = await page.evaluate(() =>
      window.__messages.filter((m) => m.type === "save").at(-1),
    );
    if (delegationDisabled.workflow.nodes[0].allowDelegation !== false)
      throw new Error("Delegation disable was not saved");
    const card = page.locator('.react-flow__node[data-id="requirements"]');
    const before = await card.boundingBox();
    await page.mouse.move(before.x + 20, before.y + 12);
    await page.mouse.down();
    await page.mouse.move(before.x + 80, before.y + 62, { steps: 10 });
    await page.mouse.up();
    await page.getByRole("button", { name: "История", exact: true }).click();
    await page.waitForFunction(() =>
      window.__messages.some((m) => m.type === "history"),
    );
    await page.getByRole("button", { name: "Сохранить", exact: true }).click();
    const moved = await page.evaluate(() =>
      window.__messages.filter((m) => m.type === "save").at(-1),
    );
    if (
      moved.workflow.nodes[0].position.x === saved.workflow.nodes[0].position.x
    )
      throw new Error("Node did not move");
    // Set up a disconnected graph through the same host bridge, then connect it using the real UI.
    const disconnected = {
      ...moved.workflow,
      nodes: moved.workflow.nodes.map((n) => ({
        ...n,
        position: workflow.nodes.find((original) => original.id === n.id)
          .position,
      })),
      edges: moved.workflow.edges.filter((e) => e.id !== "next-0"),
    };
    await page.evaluate(
      (s) => window.dispatchEvent(new MessageEvent("message", { data: s })),
      { ...state, workflow: disconnected },
    );
    const connect = async (source, target) => {
      const a = await source.boundingBox(),
        b = await target.boundingBox();
      if (!a || !b) throw new Error("Connection handle not visible");
      await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
      await page.mouse.down();
      await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, {
        steps: 20,
      });
      await page.mouse.up();
    };
    await connect(
      page.locator('[data-id="requirements"] [data-handleid="out"]'),
      page.locator('[data-id="architecture"] [data-handleid="in"]'),
    );
    await page.getByRole("button", { name: "Сохранить", exact: true }).click();
    const connected = await page.evaluate(() =>
      window.__messages.filter((m) => m.type === "save").at(-1),
    );
    if (connected.workflow.edges.length !== 5)
      throw new Error("Creating next edge failed");
    await page
      .getByRole("button", { name: "Добавить навык", exact: true })
      .click();
    if (
      !(await page.evaluate(() =>
        window.__messages.some((m) => m.type === "skill"),
      ))
    )
      throw new Error("Skill selection message missing");
    await page.getByRole("button", { name: "Персонаж fox" }).click();
    await page.getByRole("button", { name: "Сохранить", exact: true }).click();
    const sprite = await page.evaluate(() =>
      window.__messages.filter((m) => m.type === "save").at(-1),
    );
    if (sprite.workflow.nodes[0].sprite !== "fox")
      throw new Error("Sprite did not change");
    const uploaded = {
      path: ".waterfall-flow/assets/test-avatar.png",
      name: "Uploaded avatar",
      url: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6mvkAAAAASUVORK5CYII=",
    };
    await page.evaluate(
      (s) => window.dispatchEvent(new MessageEvent("message", { data: s })),
      { ...state, workflow: sprite.workflow, characters: [uploaded] },
    );
    await page
      .getByRole("button", { name: "Персонаж Uploaded avatar", exact: true })
      .click();
    await page.locator('[data-id="requirements"] img').waitFor();
    await page
      .getByRole("button", { name: "Персонаж bot", exact: true })
      .click();
    if (await page.locator('[data-id="requirements"] img').count())
      throw new Error(
        "Old custom icon was not removed on standard sprite selection",
      );
    await page
      .getByRole("button", { name: "Персонаж Uploaded avatar", exact: true })
      .click();
    await page.getByRole("button", { name: "История", exact: true }).click();
    if (
      !(await page
        .getByRole("button", { name: "Персонаж Uploaded avatar", exact: true })
        .isVisible())
    )
      throw new Error("Uploaded character gallery disappeared");
    if (!(await page.locator('[data-id="requirements"] img').count()))
      throw new Error("Selected custom icon lost after History");
    await page
      .getByRole("button", { name: "Тестирование калькулятора", exact: true })
      .click();
    const sample = await page.evaluate(() =>
      window.__messages.filter((m) => m.type === "sampleSkill").at(-1),
    );
    if (!sample || sample.workflow.nodes.some((n) => n.type === "skill"))
      throw new Error(
        "Sample skill must be opt-in and absent from default layout",
      );
    await page.getByRole("button", { name: "▶ Запустить" }).click();
    if (
      !(await page.evaluate(() =>
        window.__messages.some((m) => m.type === "play"),
      ))
    )
      throw new Error("Play message missing");
    const startPicker = page.getByRole("combobox", {
      name: "Начать с этапа",
      exact: true,
    });
    await startPicker.selectOption("implementation");
    await page.getByRole("button", { name: "▶ Запустить" }).click();
    const startFrom = await page.evaluate(() =>
      window.__messages.filter((m) => m.type === "startFrom").at(-1),
    );
    if (startFrom?.stageId !== "implementation" || startFrom.runId)
      throw new Error("Fresh start from selected stage was not sent");
    const priorRun = {
      schemaVersion: 1,
      id: "prior-run",
      workflowId: sprite.workflow.id,
      snapshot: sprite.workflow,
      createdAt: Date.now(),
      status: "failed",
      attempts: [],
    };
    await page.evaluate(
      (s) => window.dispatchEvent(new MessageEvent("message", { data: s })),
      { ...state, workflow: sprite.workflow, run: priorRun },
    );
    await startPicker.selectOption("quality");
    await page.getByRole("button", { name: "▶ Запустить" }).click();
    const resume = await page.evaluate(() =>
      window.__messages.filter((m) => m.type === "startFrom").at(-1),
    );
    if (resume?.stageId !== "quality" || resume.runId !== "prior-run")
      throw new Error("Selected-stage resume from history was not sent");
    await page.evaluate(
      (s) => window.dispatchEvent(new MessageEvent("message", { data: s })),
      state,
    );
    for (let i = 0; i < 5; i++)
      await page.locator(".react-flow__controls-zoomin").click();
    const pane = await page.locator(".react-flow__pane").boundingBox();
    await page.mouse.move(pane.x + 12, pane.y + 45);
    await page.mouse.down();
    await page.mouse.move(pane.x + 400, pane.y + 240, { steps: 15 });
    await page.mouse.up();
    const mapGeometry = await page
      .locator(".react-flow__minimap")
      .evaluate((element) => {
        const frame = element.getBoundingClientRect(),
          svg = element.querySelector("svg").getBoundingClientRect();
        const contained = (r) =>
          r.left >= frame.left - 1 &&
          r.right <= frame.right + 1 &&
          r.top >= frame.top - 1 &&
          r.bottom <= frame.bottom + 1;
        return {
          width: frame.width,
          height: frame.height,
          overflow: getComputedStyle(element).overflow,
          svgInside: contained(svg),
          nodesInside: [
            ...element.querySelectorAll(".react-flow__minimap-node"),
          ].every((n) => contained(n.getBoundingClientRect())),
        };
      });
    if (
      mapGeometry.width !== 160 ||
      mapGeometry.height !== 100 ||
      mapGeometry.overflow !== "hidden" ||
      !mapGeometry.svgInside ||
      !mapGeometry.nodesInside
    )
      throw new Error(
        "Minimap content exceeds widget: " + JSON.stringify(mapGeometry),
      );
    await page.locator(".react-flow__controls-fitview").click();
    await page.evaluate(
      (s) => window.dispatchEvent(new MessageEvent("message", { data: s })),
      state,
    );
    await page.getByRole("button", { name: "Активность", exact: true }).click();
    await page.evaluate(() => {
      document.querySelector(".library").scrollTop = 0;
    });
    await page.locator(".react-flow__controls-fitview").click();
    await page.evaluate(() => window.getSelection()?.removeAllRanges());
    await setSize("large");
    await setWorkspaceOption("Библиотека", false);
    await setWorkspaceOption("Панель выполнения", false);
    for (const width of [900, 600]) {
      await page.setViewportSize({ width, height: 700 });
      const geometry = await page.evaluate(() => ({
        width: document.documentElement.clientWidth,
        scrollWidth: document.documentElement.scrollWidth,
        canvasHeight: document.querySelector(".canvas-shell").clientHeight,
      }));
      if (geometry.scrollWidth > geometry.width || geometry.canvasHeight < 120)
        throw new Error("Narrow layout unusable: " + JSON.stringify(geometry));
      if (
        !(await page
          .getByRole("button", { name: "Настройки", exact: true })
          .isVisible())
      )
        throw new Error("Settings entry inaccessible in narrow layout");
    }
    await page.setViewportSize({ width: 1500, height: 1000 });
    await setWorkspaceOption("Библиотека", true);
    await setWorkspaceOption("Панель выполнения", true);
    await setSize("comfortable");
    await page.locator(".react-flow__controls-fitview").click();
    const screenshot = path.resolve(
      process.env.FLOW_UI_SCREENSHOT || "docs/flow-preview.png",
    );
    await page.screenshot({ path: screenshot, fullPage: true });
    if (errors.length) throw new Error(errors.join("\n"));
    const report = {
      status: "passed",
      environment:
        "Chromium headless, built Webview with VS Code message bridge stub",
      checks: [
        "render six nodes",
        "three interface sizes and persisted preferences",
        "hide execution panel frees canvas space; restore through panel list",
        "panel list hides and restores library",
        "panel placement and dimensions preview, apply and restore",
        "workspace layout reopens and resets without changing typography",
        "read selected card at 100 percent zoom",
        "large text and hidden panels at 900px and 600px widths",
        "edit name and tasks",
        "save correct workflow",
        "per-agent delegation toggle is off by default and saves both values",
        "drag node",
        "History preserves unsaved node positions",
        "connect next edge",
        "request skill picker",
        "change sprite",
        "persistent uploaded character gallery and reselection",
        "calculator skill is opt-in",
        "minimap stays clipped after zoom and pan",
        "Play message",
        "start from selected stage with and without a previous run",
      ],
      limitations: [
        "Native VS Code dialogs and real Codex not covered by this browser test",
      ],
      pageErrors: errors,
      screenshot: path.relative(process.cwd(), screenshot),
    };
    await fs.writeFile(
      ".integration-probe/ui-smoke-result.json",
      JSON.stringify(report, null, 2),
    );
    console.log(JSON.stringify(report));
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e.stack);
  process.exitCode = 1;
});
