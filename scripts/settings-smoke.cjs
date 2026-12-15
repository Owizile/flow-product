const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { chromium } = require("playwright");
const { createWorkflow } = require("../dist/runtime.cjs");
const { version } = require("../package.json");

(async () => {
  const executablePath = process.env.FLOW_CHROMIUM_PATH;
  const browser = await chromium.launch(
    executablePath
      ? { executablePath, headless: true }
      : { channel: "msedge", headless: true },
  );
  const checks = [];
  try {
    await fs.mkdir(".integration-probe", { recursive: true });
    const page = await browser.newPage({
      viewport: { width: 1280, height: 800 },
    });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const state = {
      type: "state",
      editorSession: { mode: "waterfall" },
      workflow: createWorkflow(randomUUID),
      events: [],
      active: false,
      history: [],
      icons: {},
      reduceMotion: true,
    };
    await page.route("http://localhost/flow-settings", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: '<html lang="ru"><body><div id="root"></div></body></html>',
      }),
    );
    await page.addInitScript((host) => {
      window.__messages = [];
      window.acquireVsCodeApi = () => ({
        getState: () =>
          JSON.parse(localStorage.getItem("editorState") || "null"),
        setState: (value) =>
          localStorage.setItem("editorState", JSON.stringify(value)),
        postMessage: (message) => {
          window.__messages.push(message);
          if (message.type === "listCodexModels")
            queueMicrotask(() =>
              window.dispatchEvent(new MessageEvent("message", {
                data: {
                  type: "codexModels",
                  models: [{ modelId: "test-model", displayName: "Test model", efforts: ["low", "high"] }],
                },
              })),
            );
          if (message.type === "preferences")
            localStorage.setItem(
              "workspacePreferences",
              JSON.stringify(message.preferences),
            );
          if (message.type === "ready")
            setTimeout(
              () =>
                window.dispatchEvent(
                  new MessageEvent("message", {
                    data: {
                      ...host,
                      preferences:
                        JSON.parse(
                          localStorage.getItem("workspacePreferences") ||
                            "null",
                        ) || undefined,
                    },
                  }),
                ),
              0,
            );
        },
      });
    }, state);
    const mount = async () => {
      await page.addStyleTag({ path: path.resolve("dist/webview.css") });
      await page.addStyleTag({
        content: "body { font-family: Arial, sans-serif; font-size: 13px; }",
      });
      await page.addScriptTag({ path: path.resolve("dist/webview.js") });
      await page
        .getByRole("button", { name: "Настройки", exact: true })
        .waitFor();
    };
    const opener = page.getByRole("button", { name: "Настройки", exact: true });
    const schemaMode = page.getByLabel("Режим схемы");
    const assertHeaderControls = async () => {
      const mode = await schemaMode.boundingBox();
      const settings = await opener.boundingBox();
      assert.equal(mode.height, settings.height);
      assert.equal(mode.y, settings.y);
    };
    const dialog = page.getByRole("dialog", { name: "Настройки", exact: true });
    const size = page.getByLabel("Интерфейс", { exact: true });
    const focus = page.getByRole("checkbox", {
      name: "Библиотека",
      exact: true,
    });
    const collapsed = page.getByRole("checkbox", {
      name: "Панель выполнения",
      exact: true,
    });
    const workspace = page.getByRole("tab", {
      name: "Рабочая область",
      exact: true,
    });
    const appearance = page.getByRole("tab", {
      name: "Внешний вид",
      exact: true,
    });
    const preferenceMessages = () =>
      page.evaluate(
        () => window.__messages.filter((m) => m.type === "preferences").length,
      );
    const assertFocusInside = () =>
      page.waitForFunction(() =>
        document.querySelector("dialog")?.contains(document.activeElement),
      );
    await page.goto("http://localhost/flow-settings");
    await mount();
    await assertHeaderControls();
    const versionLabel = process.argv.includes("--release")
      ? `v${version}`
      : `v${version} (Develop)`;
    await page
      .locator(".statusbar")
      .getByText(versionLabel, { exact: true })
      .waitFor();
    checks.push(`status bar version: ${versionLabel}`);
    assert.equal(await opener.count(), 1);
    assert.equal(
      await size.count(),
      0,
      "Preferences must only appear in Settings",
    );
    await opener.focus();
    await page.keyboard.press("Enter");
    await dialog.waitFor();
    await assertFocusInside();
    assert.equal(await size.inputValue(), "comfortable");
    const language = dialog.getByLabel("Язык интерфейса", { exact: true });
    assert.deepEqual(await language.locator("option").allTextContents(), ["English", "Русский"]);
    assert.equal(await language.inputValue(), "ru");
    const fontSettingsBox = await dialog.locator(".font-settings").boundingBox();
    const languageBox = await dialog.locator(".interface-language-setting").boundingBox();
    assert.ok(languageBox.y - fontSettingsBox.y - fontSettingsBox.height >= 16);
    assert.equal(await dialog.locator("footer").count(), 0);
    checks.push("two bundled languages, visual spacing above the selector, no footer");
    assert.equal(
      await preferenceMessages(),
      0,
      "Opening must not write preferences",
    );
    checks.push("one Settings entry; keyboard opening; existing default size");
    await appearance.focus();
    await page.keyboard.press("ArrowRight");
    assert.equal(await workspace.getAttribute("aria-selected"), "true");
    assert.equal(await focus.isChecked(), true);
    assert.equal(await collapsed.isChecked(), true);
    const execution = page.getByRole("tab", {
      name: "Выполнение",
      exact: true,
    });
    await page.keyboard.press("ArrowRight");
    assert.equal(await execution.getAttribute("aria-selected"), "true");
    const executionPanel = page.locator("#settings-panel-execution");
    await executionPanel.getByRole("heading", { name: "Codex" }).waitFor();
    assert.equal(await executionPanel.locator("dl").count(), 0);
    const executionModel = executionPanel.getByLabel("Модель", { exact: true });
    const effort = executionPanel.getByLabel("Уровень рассуждений", { exact: true });
    assert.deepEqual(await executionModel.locator("option").allTextContents(), ["Наследовать", "Test model"]);
    assert.equal(await effort.isDisabled(), true);
    await executionModel.selectOption("test-model");
    assert.deepEqual(await effort.locator("option").allTextContents(), ["Наследовать", "low", "high"]);
    await effort.selectOption("high");
    assert.equal(await effort.inputValue(), "high");
    await executionModel.selectOption("");
    await page.keyboard.press("ArrowLeft");
    assert.equal(await workspace.getAttribute("aria-selected"), "true");
    checks.push("execution tab exposes the model catalog and supported reasoning efforts");
    for (let n = 0; n < 14; n++) {
      await page.keyboard.press("Tab");
      await assertFocusInside();
    }
    await page
      .getByRole("button", { name: "Закрыть настройки", exact: true })
      .focus();
    await page.keyboard.press("Shift+Tab");
    await assertFocusInside();
    checks.push("arrow-key sections; Tab and Shift+Tab stay inside modal");
    await appearance.click();
    await size.selectOption("large");
    await page.waitForFunction(
      () => getComputedStyle(document.documentElement).fontSize === "16px",
    );
    await workspace.click();
    await focus.focus();
    await page.keyboard.press("Space");
    await collapsed.focus();
    await page.keyboard.press("Space");
    assert.equal(await focus.isChecked(), false);
    assert.equal(await collapsed.isChecked(), false);
    const saved = await page.evaluate(() =>
      JSON.parse(localStorage.getItem("workspacePreferences")),
    );
    assert.deepEqual(saved, {
      size: "large",
      focusCanvas: false,
      panelCollapsed: false,
      panels: {
        library: false,
        inspector: true,
        brief: true,
        execution: false,
      },
    });
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    assert.equal(
      await opener.evaluate((element) => document.activeElement === element),
      true,
    );
    assert.equal(await page.locator(".library").isVisible(), false);
    assert.equal(await page.locator("#execution-content").isVisible(), false);
    checks.push(
      "live changes persist through existing preferences messages; Escape restores opener focus",
    );
    const beforeOpen = await preferenceMessages();
    await opener.click();
    await workspace.click();
    assert.equal(await focus.isChecked(), false);
    assert.equal(await collapsed.isChecked(), false);
    await page
      .getByRole("button", { name: "Закрыть настройки", exact: true })
      .click();
    assert.equal(await preferenceMessages(), beforeOpen);
    assert.equal(
      await opener.evaluate((element) => document.activeElement === element),
      true,
    );
    checks.push(
      "closing and reopening preserves choices without writing extra preferences",
    );
    await page.reload();
    await mount();
    await opener.click();
    assert.equal(await size.inputValue(), "large");
    await workspace.click();
    assert.equal(await focus.isChecked(), false);
    assert.equal(await collapsed.isChecked(), false);
    checks.push(
      "previous workspace preferences and cached editor survive webview reload",
    );
    await page.screenshot({
      path: ".integration-probe/settings-workspace.png",
    });
    await appearance.click();
    await page.screenshot({
      path: ".integration-probe/settings-appearance.png",
    });
    await workspace.click();
    for (const viewport of [
      { width: 600, height: 700 },
      { width: 360, height: 500 },
      { width: 360, height: 320 },
    ]) {
      await page.setViewportSize(viewport);
      const rect = await dialog.boundingBox();
      assert.ok(rect.x >= 0 && rect.y >= 0);
      assert.ok(rect.x + rect.width <= viewport.width + 1);
      assert.ok(rect.y + rect.height <= viewport.height + 1);
      const overflow = await dialog.evaluate(
        (element) => element.scrollWidth > element.clientWidth,
      );
      assert.equal(overflow, false, "Settings must not scroll horizontally");
      await dialog.evaluate((element) => {
        element.scrollTop = element.scrollHeight;
      });
      const lastSetting = await dialog
        .getByRole("button", { name: "Показать все панели", exact: true })
        .boundingBox();
      assert.ok(
        lastSetting.y >= 0 && lastSetting.y + lastSetting.height <= viewport.height + 1,
        "The last setting must be reachable by scrolling",
      );
      const close = await page
        .getByRole("button", { name: "Закрыть настройки", exact: true })
        .boundingBox();
      assert.ok(
        close.y >= 0 && close.y + close.height <= viewport.height + 1,
        "Close must remain reachable when scrolled",
      );
      await page.screenshot({
        path: `.integration-probe/settings-${viewport.width}x${viewport.height}.png`,
      });
      await page
        .getByRole("button", { name: "Закрыть настройки", exact: true })
        .click();
      await opener.click();
      await workspace.click();
    }
    checks.push(
      "large interface at 600px and 360px including 320px height; last setting and Close stay reachable",
    );
    await page.keyboard.press("Escape");
    await page.evaluate(() => {
      localStorage.removeItem("editorState");
      localStorage.setItem(
        "workspacePreferences",
        JSON.stringify({ size: "compact" }),
      );
    });
    await page.reload();
    await mount();
    await opener.click();
    assert.equal(await size.inputValue(), "compact");
    await workspace.click();
    assert.equal(await focus.isChecked(), true);
    assert.equal(await collapsed.isChecked(), true);
    assert.equal(await dialog.getByRole("checkbox").count(), 4);
    assert.equal(
      await page.getByText("Больше холста", { exact: true }).count(),
      0,
    );
    assert.equal(
      await page
        .getByText("Свернуть панель выполнения", { exact: true })
        .count(),
      0,
    );
    await page.keyboard.press("Escape");
    checks.push(
      "partial legacy preferences retain saved size and fill old defaults",
    );
    await page.setViewportSize({ width: 1280, height: 900 });
    const openWorkspace = async () => {
      await opener.click();
      await workspace.click();
    };
    const closeSettings = () =>
      page
        .getByRole("button", { name: "Закрыть настройки", exact: true })
        .click();
    const panelNames = {
      library: "Библиотека",
      inspector: "Свойства агента",
      brief: "Общая задача",
      execution: "Панель выполнения",
    };
    const panelOption = (id) =>
      page.getByRole("checkbox", { name: panelNames[id], exact: true });
    const savedWorkflow = await page.evaluate(
      () => JSON.parse(localStorage.getItem("editorState")).workflow,
    );
    const oldWidth = await page
      .locator(".canvas-shell")
      .evaluate((el) => el.clientWidth);
    await openWorkspace();
    for (const id of Object.keys(panelNames))
      assert.equal(await panelOption(id).isChecked(), true);
    await panelOption("library").focus();
    await page.keyboard.press("Space");
    await closeSettings();
    assert.equal(await page.locator(".library").isVisible(), false);
    for (const selector of [".inspector", ".brief", ".execution"])
      assert.equal(await page.locator(selector).isVisible(), true);
    assert.ok(
      (await page.locator(".canvas-shell").evaluate((el) => el.clientWidth)) >
        oldWidth,
    );
    checks.push("independent keyboard panel selection frees canvas");
    await openWorkspace();
    for (const id of ["inspector", "brief", "execution"])
      await panelOption(id).uncheck();
    await closeSettings();
    for (const selector of [".library", ".inspector", ".brief", ".execution"])
      assert.equal(await page.locator(selector).isVisible(), false);
    assert.equal(await opener.isVisible(), true);
    await page.screenshot({ path: ".integration-probe/panels-all-hidden.png" });
    await page.reload();
    await mount();
    assert.equal(await page.locator(".execution").isVisible(), false);
    await openWorkspace();
    for (const id of Object.keys(panelNames))
      assert.equal(await panelOption(id).isChecked(), false);
    await panelOption("inspector").check();
    await closeSettings();
    assert.equal(await page.locator(".inspector").isVisible(), true);
    assert.equal(await page.locator(".library").isVisible(), false);
    assert.equal(await page.locator(".execution").isVisible(), false);
    await page.screenshot({
      path: ".integration-probe/panels-selective-demo.png",
    });
    checks.push(
      "all panels can be hidden while Settings stays reachable; reload preserves choices and one panel can be restored",
    );
    const recordedAt = Date.now();
    const eventNode = state.workflow.nodes[0].id;
    await page.evaluate(
      (host) =>
        window.dispatchEvent(new MessageEvent("message", { data: host })),
      {
        ...state,
        run: {
          schemaVersion: 1,
          id: "run",
          workflowId: state.workflow.id,
          snapshot: state.workflow,
          createdAt: recordedAt,
          status: "cancelled",
          attempts: [
            {
              id: "attempt",
              nodeId: eventNode,
              stageId: "requirements",
              status: "cancelled",
              startedAt: recordedAt,
              endedAt: recordedAt,
              observedMs: 0,
              unknownTime: false,
            },
          ],
        },
        events: [
          {
            eventId: "panel-event",
            runId: "run",
            nodeId: eventNode,
            attemptId: "attempt",
            at: recordedAt,
            kind: "message",
            message: "Событие при скрытой панели",
          },
        ],
      },
    );
    await openWorkspace();
    await page
      .getByRole("button", { name: "Показать все панели", exact: true })
      .click();
    for (const id of Object.keys(panelNames))
      assert.equal(await panelOption(id).isChecked(), true);
    await page.screenshot({
      path: ".integration-probe/panels-settings-demo.png",
    });
    await dialog.screenshot({
      path: ".integration-probe/panels-settings-cropped.png",
    });
    await closeSettings();
    for (const selector of [".library", ".inspector", ".brief", ".execution"])
      assert.equal(await page.locator(selector).isVisible(), true);
    assert.ok(
      (await page.locator("#execution-content").innerText()).includes(
        "Событие при скрытой панели",
      ),
    );
    assert.deepEqual(
      await page.evaluate(
        () => JSON.parse(localStorage.getItem("editorState")).workflow,
      ),
      savedWorkflow,
    );
    checks.push(
      "restore-all returns all panels and preserves workflow and events received while execution was hidden",
    );
    await opener.click();
    const family = dialog.getByLabel("Семейство шрифта");
    const fontSize = dialog.getByLabel("Размер текста (px)");
    const preview = dialog.locator(".font-preview p");
    const applyFont = dialog.getByRole("button", { name: "Применить шрифт" });
    const computedFont = (target) =>
      target.evaluate((element) => {
        const { fontSize, fontFamily } = getComputedStyle(element);
        return { size: fontSize, family: fontFamily };
      });
    const root = page.locator("html");
    const originalFont = await computedFont(root);
    assert.equal(await family.inputValue(), "");
    assert.equal(await fontSize.inputValue(), "");
    await family.selectOption("serif");
    await fontSize.fill("20");
    assert.deepEqual(await computedFont(preview), {
      family: "Georgia, serif",
      size: "20px",
    });
    assert.deepEqual(await computedFont(root), originalFont);
    const beforeApplyFont = await preferenceMessages();
    for (const invalid of ["11", "25", "16.5", "abc"]) {
      await fontSize.fill(invalid);
      assert.equal(await fontSize.getAttribute("aria-invalid"), "true");
      assert.equal(await applyFont.isDisabled(), true);
      assert.match(
        await dialog.locator("#font-size-hint").innerText(),
        /12.*24/,
      );
      assert.deepEqual(await computedFont(root), originalFont);
    }
    assert.equal(await preferenceMessages(), beforeApplyFont);
    await fontSize.fill("20");
    await applyFont.click();
    await page.waitForFunction(
      () => getComputedStyle(document.documentElement).fontSize === "20px",
    );
    const customFont = { family: "Georgia, serif", size: "20px" };
    assert.deepEqual(await computedFont(root), customFont);
    await execution.click();
    assert.deepEqual(
      await computedFont(executionPanel.locator("label").first()),
      customFont,
    );
    assert.deepEqual(
      await computedFont(executionModel),
      customFont,
    );
    await closeSettings();
    for (const control of [
      opener,
      schemaMode,
      page.getByLabel("Начать с этапа"),
    ]) {
      assert.deepEqual(await computedFont(control), customFont);
    }
    await assertHeaderControls();
    const selectStyle = (select) =>
      select.evaluate((element) => {
        const { backgroundColor, borderRadius, color, height, padding } =
          getComputedStyle(element);
        return { backgroundColor, borderRadius, color, height, padding };
      });
    assert.deepEqual(
      await selectStyle(page.getByLabel("Режим схемы")),
      await selectStyle(page.getByLabel("Начать с этапа")),
    );
    checks.push(
      "toolbar and execution settings use the chosen font over VS Code body styles",
    );
    await page.evaluate(() => localStorage.removeItem("editorState"));
    await page.reload();
    await mount();
    await opener.click();
    assert.equal(await family.inputValue(), "serif");
    assert.equal(await fontSize.inputValue(), "20");
    assert.deepEqual(await computedFont(root), customFont);
    await page.setViewportSize({ width: 360, height: 320 });
    await fontSize.fill("24");
    await applyFont.click();
    assert.equal(
      await dialog.evaluate(
        (element) => element.scrollWidth > element.clientWidth,
      ),
      false,
      "Appearance must fit a narrow viewport at the maximum font size",
    );
    await execution.click();
    assert.equal(
      await executionPanel.evaluate(
        (element) => element.scrollWidth > element.clientWidth,
      ),
      false,
      "Execution must fit a narrow viewport at the maximum font size",
    );
    await appearance.click();
    await family.selectOption("");
    await fontSize.fill("");
    await applyFont.click();
    assert.deepEqual(await computedFont(root), originalFont);
    checks.push(
      "font preview, range errors, apply, workspace reload, small viewport and reset to the preset",
    );
    await closeSettings();
    await page.setViewportSize({ width: 1280, height: 800 });
    const headerDivider = page.getByRole("separator", {
      name: "Высота шапки",
    });
    const inspectorDivider = page.getByRole("separator", {
      name: "Ширина инспектора",
    });
    for (const divider of [headerDivider, inspectorDivider]) {
      await page.mouse.move(0, 0);
      const { x, y, width, height } = await divider.boundingBox();
      const background = () =>
        divider.evaluate((element) => getComputedStyle(element).backgroundColor);
      const idle = await background();
      await page.mouse.move(x + width / 2, y + height / 2);
      assert.equal(await background(), idle);
      await divider.and(page.locator("[data-hover-highlight]")).waitFor();
      assert.notEqual(await background(), idle);
      await page.mouse.down();
      assert.equal(await divider.getAttribute("data-drag-highlight"), "");
      await page.mouse.up();
      assert.equal(await background(), idle);
      await page.waitForTimeout(250);
      assert.equal(await background(), idle);
    }
    assert.equal(
      await headerDivider.evaluate(
        (element) => getComputedStyle(element, "::after").content,
      ),
      "none",
    );
    checks.push("dividers delay hover feedback and clear it on release");
    const projectTask = page.getByLabel("Общая задача", { exact: true });
    const canvas = page.locator(".canvas-shell");
    const initialCanvas = await canvas.boundingBox();
    const dragHeader = async (deltaY, beforeRelease) => {
      const { x, y, width, height } = await headerDivider.boundingBox();
      const startX = x + width / 2;
      const startY = y + height / 2;
      await page.mouse.move(startX, startY);
      await page.mouse.down();
      await page.mouse.move(startX, startY + deltaY, { steps: 6 });
      if (beforeRelease) await beforeRelease();
      await page.mouse.up();
    };
    const beforeDrag = await preferenceMessages();
    await dragHeader(-80, async () => {
      await projectTask.waitFor({ state: "hidden" });
      assert.equal(await preferenceMessages(), beforeDrag);
    });
    assert.equal(
      await headerDivider.getAttribute("aria-valuetext"),
      "Компактная",
    );
    assert.equal(await projectTask.isVisible(), false);
    assert.ok((await canvas.boundingBox()).height > initialCanvas.height);
    assert.equal(
      await page.getByRole("button", { name: /Запустить/ }).isVisible(),
      true,
    );
    await assertHeaderControls();
    await page.evaluate(() => localStorage.removeItem("editorState"));
    await page.reload();
    await mount();
    assert.equal(
      await headerDivider.getAttribute("aria-valuetext"),
      "Компактная",
    );
    await dragHeader(80);
    assert.equal(await projectTask.isVisible(), true);
    await headerDivider.press("ArrowUp");
    assert.equal(await projectTask.isVisible(), false);
    await headerDivider.press("ArrowDown");
    assert.equal(await projectTask.isVisible(), true);
    checks.push(
      "header divider previews, persists on release, restores on reload and supports the keyboard",
    );
    assert.deepEqual(errors, []);
    await fs.mkdir(".integration-probe", { recursive: true });
    const result = {
      status: "passed",
      checks,
      pageErrors: errors,
      environment:
        "Headless browser and built webview; VS Code bridge stub with persistent workspace/editor state",
      limitations: [
        "Native VS Code storage is covered separately by editor.test.ts; no live Codex needed",
      ],
    };
    await fs.writeFile(
      ".integration-probe/settings-smoke-result.json",
      JSON.stringify(result, null, 2),
    );
    console.log(JSON.stringify(result, null, 2));
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
