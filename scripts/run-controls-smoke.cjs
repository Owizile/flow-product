const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { chromium } = require("playwright");
const { createWorkflow } = require("../dist/runtime.cjs");

(async () => {
  const browser = await chromium.launch({
    ...(process.env.FLOW_CHROMIUM_PATH
      ? { executablePath: process.env.FLOW_CHROMIUM_PATH }
      : { channel: "msedge" }),
    headless: true,
  });
  try {
    await fs.mkdir(".integration-probe", { recursive: true });
    const page = await browser.newPage({
      viewport: { width: 1400, height: 900 },
    });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const workflow = createWorkflow(randomUUID);
    workflow.task = "Run controls layout regression";
    const state = {
      type: "state",
      editorSession: { mode: "waterfall" },
      workflow,
      events: [],
      active: false,
      history: [],
      icons: {},
      reduceMotion: true,
    };
    await page.route("http://localhost/flow-run-controls", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: '<html lang="ru"><body><div id="root"></div></body></html>',
      }),
    );
    await page.goto("http://localhost/flow-run-controls");
    await page.evaluate((host) => {
      window.__messages = [];
      window.acquireVsCodeApi = () => ({
        getState: () => window.__editor,
        setState: (value) => (window.__editor = value),
        postMessage: (message) => {
          window.__messages.push(message);
          if (message.type === "ready")
            setTimeout(
              () =>
                window.dispatchEvent(
                  new MessageEvent("message", { data: host }),
                ),
              0,
            );
          if (message.type === "new")
            setTimeout(
              () =>
                window.dispatchEvent(
                  new MessageEvent("message", {
                    data: {
                      type: "graphPreview",
                      graph: {
                        schemaVersion: 2,
                        id: "custom-probe",
                        name: "Пользовательский процесс",
                        task: "",
                        manualApproval: false,
                        nodes: [],
                        edges: [],
                      },
                    },
                  }),
                ),
              0,
            );
        },
      });
    }, state);
    await page.addStyleTag({ path: path.resolve("dist/webview.css") });
    await page.addScriptTag({ path: path.resolve("dist/webview.js") });
    const group = page.locator(".run-actions");
    const select = group.locator("select");
    const files = page.locator(".file-actions button");
    await select.waitFor();
    const results = [];
    const measureFileActions = async (width) => {
      const actions = await files.evaluateAll((buttons) =>
        buttons.map((button) => {
          const { left, right, top } = button.getBoundingClientRect();
          return { left, right, top };
        }),
      );
      assert.equal(actions.length, 6, "All process actions remain available");
      assert.ok(
        actions.every(({ left, right }) => left >= 0 && right <= width + 1),
        `Process actions overflow ${width}px viewport: ${JSON.stringify(actions)}`,
      );
      return new Set(actions.map(({ top }) => top)).size;
    };
    const measure = async (size, width, active) => {
      const rects = await group.evaluate((element) => {
        const rect = (node) => {
          const { x, y, width, height, right, bottom } =
            node.getBoundingClientRect();
          return { x, y, width, height, right, bottom };
        };
        return {
          group: rect(element),
          select: rect(element.querySelector("select")),
          button: rect(element.querySelector("button")),
        };
      });
      const { select: a, button: b, group: g } = rects;
      const wrapped = Math.abs(a.y - b.y) > 1;
      const gap = wrapped ? b.y - a.bottom : b.x - a.right;
      assert.ok(
        gap >= 7.9,
        `${size}/${width}/${active}: controls touch: ${gap}`,
      );
      assert.ok(
        Math.abs(a.height - b.height) <= 1,
        "Control heights must match",
      );
      for (const r of [a, b]) {
        assert.ok(
          r.x >= g.x - 1 && r.right <= g.right + 1,
          "Control overflows group",
        );
        assert.ok(r.right <= width + 1, "Control overflows viewport");
      }
      results.push({ size, width, active, wrapped, gap, ...rects });
    };
    for (const size of ["compact", "comfortable", "large"]) {
      await page.setViewportSize({ width: 1400, height: 900 });
      await page
        .getByRole("button", { name: "Настройки", exact: true })
        .click();
      await page.getByLabel("Интерфейс", { exact: true }).selectOption(size);
      await page
        .getByRole("button", { name: "Закрыть настройки", exact: true })
        .click();
      for (const width of [320, 360, 600, 900, 1400]) {
        await page.setViewportSize({ width, height: 900 });
        await measureFileActions(width);
        await measure(size, width, false);
        await page.evaluate(
          (host) =>
            window.dispatchEvent(new MessageEvent("message", { data: host })),
          { ...state, active: true },
        );
        await group.locator(".stop").waitFor();
        assert.equal(await select.isDisabled(), true);
        await measure(size, width, true);
        await group.locator(".stop").click();
        assert.equal(
          await page.evaluate(() => window.__messages.at(-1).type),
          "stop",
        );
        await page.evaluate(
          (host) =>
            window.dispatchEvent(new MessageEvent("message", { data: host })),
          state,
        );
        await group.locator(".play").waitFor();
      }
    }
    assert.ok(
      results.some((r) => r.wrapped),
      "Must exercise wrapped controls",
    );
    assert.ok(
      results.some((r) => !r.wrapped),
      "Must exercise single-row controls",
    );
    await select.selectOption("quality");
    await select.focus();
    await page.keyboard.press("Tab");
    assert.equal(
      await group
        .locator(".play")
        .evaluate((element) => element === document.activeElement),
      true,
    );
    await page.keyboard.press("Enter");
    assert.deepEqual(
      await page.evaluate(() => {
        const m = window.__messages.at(-1);
        return { type: m.type, stageId: m.stageId };
      }),
      { type: "startFrom", stageId: "quality" },
    );
    await select.selectOption("requirements");
    await page.evaluate(() => document.activeElement?.blur());
    await group.screenshot({
      path: ".integration-probe/run-actions-fixed.png",
    });
    await page.setViewportSize({ width: 320, height: 900 });
    await group.screenshot({
      path: ".integration-probe/run-actions-wrapped.png",
    });
    await page.getByRole("button", { name: "Настройки", exact: true }).click();
    await page.getByLabel("Размер текста (px)").fill("24");
    await page.getByRole("button", { name: "Применить шрифт" }).click();
    await page
      .getByRole("button", { name: "Закрыть настройки", exact: true })
      .click();
    assert.ok((await measureFileActions(320)) > 1, "Large text wraps at 320px");
    await measure("24px", 320, false);
    await files.last().focus();
    await page.keyboard.press("Tab");
    assert.equal(
      await select.evaluate((element) => element === document.activeElement),
      true,
      "Keyboard focus follows the visible order from process actions to run controls",
    );
    await page.evaluate(() => document.activeElement?.blur());
    await page.locator(".toolbar").screenshot({
      path: ".integration-probe/toolbar-narrow.png",
    });
    for (const selector of [
      ".library",
      ".canvas-shell",
      ".inspector",
      ".execution",
    ]) {
      assert.equal(await page.locator(selector).isVisible(), true);
    }
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= 320),
      true,
      "The editor should not overflow horizontally with all panels visible",
    );
    await page.setViewportSize({ width: 1400, height: 900 });
    const taskOpener = page.getByRole("button", {
      name: "Открыть редактор",
      exact: true,
    });
    await taskOpener.click();
    const taskEditor = page
      .getByRole("dialog")
      .getByRole("textbox", { name: "Задача агенту" });
    await taskEditor.waitFor();
    await page.keyboard.press("Escape");
    await taskEditor.waitFor({ state: "hidden" });
    assert.equal(
      await taskOpener.evaluate(
        (element) => element === document.activeElement,
      ),
      true,
      "Closing the editor returns focus to the opener",
    );
    for (const label of [
      "Пример v2",
      "Предпросмотр агента BMAD",
      "Открыть пример BMAD",
    ])
      assert.equal(
        await page.getByRole("button", { name: label, exact: true }).count(),
        0,
      );
    const processName = page.getByLabel("Название процесса");
    const mode = page.getByLabel("Режим схемы");
    await processName.fill("Черновик Waterfall");
    await mode.selectOption("custom");
    const custom = page.locator(".workspace .graph-editor-panel");
    const customCanvas = page.locator(".workspace .canvas-shell.custom-canvas");
    const exportButton = page.getByRole("button", {
      name: "Экспорт",
      exact: true,
    });
    await custom.waitFor();
    await customCanvas.waitFor();
    assert.equal(await mode.inputValue(), "custom");
    assert.equal(
      await page.evaluate(
        () => window.__messages.some(({ type }) => type === "new"),
      ),
      false,
    );
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      const titleSize = await processName.evaluate((input) => ({
        width: input.clientWidth,
        height: input.clientHeight,
        contentHeight: input.scrollHeight,
      }));
      assert.ok(
        titleSize.width >= width - 24 &&
          titleSize.contentHeight <= titleSize.height + 1,
        `Long process title fits at ${width}px: ${JSON.stringify(titleSize)}`,
      );
    }
    await page.setViewportSize({ width: 1400, height: 900 });
    assert.equal(await page.getByRole("dialog").count(), 0);
    assert.equal(await select.isVisible(), false);
    await processName.fill("Сценарий Custom");
    await page.getByLabel("Общая задача").fill("Собрать сборку");
    for (let index = 0; index < 4; index++)
      await custom
        .getByRole("button", { name: "Добавить агента", exact: true })
        .click();
    await custom.getByLabel("Название узла", { exact: true }).fill("Сборка");
    await custom
      .getByLabel("Роль", { exact: true })
      .fill("Выпускающий инженер");
    const connect = async (source, target) => {
      await custom.getByLabel("От узла").selectOption({ label: source });
      await custom.getByLabel("К агенту").selectOption({ label: target });
      await custom
        .getByRole("button", { name: "Добавить связь", exact: true })
        .click();
    };
    const dragConnection = async (source, target) => {
      const from = await source.boundingBox();
      const to = await target.boundingBox();
      assert.ok(from && to);
      await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
      await page.mouse.down();
      await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, {
        steps: 15,
      });
      await page.mouse.up();
    };
    await customCanvas.locator(".react-flow__controls-fitview").click();
    const firstAgent = customCanvas.locator(".agent-card").first();
    await dragConnection(
      firstAgent.locator('[data-handleid="out"]'),
      customCanvas
        .locator(".agent-card")
        .nth(1)
        .locator('[data-handleid="in"]'),
    );
    await page.waitForFunction(
      () => window.__editor.customGraph.edges.length === 1,
    );
    await connect("Агент 1", "Агент 3");
    await connect("Агент 2", "Сборка");
    await connect("Агент 3", "Сборка");
    await connect("Сборка", "Агент 1");
    await custom.getByRole("alert").getByText(/цикл/i).waitFor();
    await exportButton.click();
    const exported = await page.evaluate(() => window.__messages.at(-1));
    assert.equal(exported.type, "exportGraph");
    assert.equal(exported.graph.nodes.length, 4);
    assert.equal(exported.graph.edges.length, 4);
    assert.equal(exported.graph.nodes.at(-1).role, "Выпускающий инженер");
    assert.equal(exported.graph.name, "Сценарий Custom");
    assert.equal(exported.graph.task, "Собрать сборку");
    await processName.fill("");
    await page.waitForFunction(
      () => window.__editor.customGraph.name === "Сценарий Custom",
    );
    await processName.fill("Сценарий Custom");
    await custom
      .getByRole("button", { name: "Удалить связь", exact: true })
      .click();
    await exportButton.click();
    assert.equal(
      await page.evaluate(() => window.__messages.at(-1).graph.edges.length),
      3,
    );
    const completeSkillPick = (label) =>
      page.evaluate((label) => {
        const request = window.__messages.findLast(
          ({ type }) => type === "pickGraphSkill",
        );
        window.dispatchEvent(
          new MessageEvent("message", {
            data: {
              type: "graphSkill",
              requestId: request.requestId,
              node: {
                type: "skill",
                id: label,
                label,
                skillPath: `.agents/skills/${label}/SKILL.md`,
              },
            },
          }),
        );
      }, label);
    await custom
      .getByRole("button", { name: "Добавить навык", exact: true })
      .click();
    assert.equal(await customCanvas.locator(".react-flow__node").count(), 4);
    await completeSkillPick("test-calculator");
    await customCanvas.getByText("test-calculator", { exact: true }).waitFor();
    assert.equal(await customCanvas.locator(".agent-card").count(), 4);
    await customCanvas.locator(".react-flow__controls-fitview").click();
    const skillHandle = customCanvas.locator(
      '.skill-card [data-handleid="skill-out"]',
    );
    const skillInput = firstAgent.locator(
      '.react-flow__handle-top[data-handleid="skill"]',
    );
    await dragConnection(
      skillHandle,
      firstAgent.locator('[data-handleid="in"]'),
    );
    assert.equal(
      await page.evaluate(() => window.__editor.customGraph.edges.length),
      3,
    );
    assert.equal(
      await customCanvas.getByText("навык", { exact: true }).count(),
      0,
    );
    await dragConnection(skillHandle, skillInput);
    await customCanvas.getByText("навык", { exact: true }).waitFor();
    await customCanvas.getByText("test-calculator", { exact: true }).click();
    await custom
      .getByRole("button", { name: "Выбрать другой SKILL.md", exact: true })
      .click();
    await completeSkillPick("replacement-skill");
    await customCanvas
      .getByText("replacement-skill", { exact: true })
      .waitFor();
    await exportButton.click();
    const withSkill = await page.evaluate(
      () =>
        window.__messages.findLast(({ type }) => type === "exportGraph").graph,
    );
    assert.equal(
      withSkill.nodes.at(-1).skillPath,
      ".agents/skills/replacement-skill/SKILL.md",
    );
    assert.equal(withSkill.edges.at(-1).type, "uses-skill");
    assert.equal(withSkill.edges.at(-1).source, withSkill.nodes.at(-1).id);
    await page.evaluate(() =>
      window.dispatchEvent(
        new MessageEvent("message", {
          data: {
            type: "graphPreviewError",
            diagnostics: ["Некорректный граф"],
          },
        }),
      ),
    );
    await page.getByRole("alert").getByText("Некорректный граф").waitFor();
    await customCanvas
      .getByText("Выпускающий инженер", { exact: true })
      .waitFor();
    await mode.selectOption("waterfall");
    assert.equal(await processName.inputValue(), "Черновик Waterfall");
    await mode.selectOption("custom");
    await page.evaluate(
      (host) =>
        window.dispatchEvent(new MessageEvent("message", { data: host })),
      state,
    );
    assert.equal(await processName.inputValue(), "Сценарий Custom");
    await page.evaluate(
      (host) =>
        window.dispatchEvent(
          new MessageEvent("message", {
            data: { ...host, waterfallOpened: true },
          }),
        ),
      state,
    );
    await select.waitFor();
    await mode.selectOption("custom");
    await customCanvas
      .getByText("Выпускающий инженер", { exact: true })
      .waitFor();
    await page.evaluate(
      (graph) =>
        window.dispatchEvent(
          new MessageEvent("message", {
            data: { type: "graphPreview", graph },
          }),
        ),
      {
        ...exported.graph,
        nodes: [
          { ...exported.graph.nodes[0], id: "replacement", label: "Замена" },
          { ...exported.graph.nodes[1], position: { x: 260, y: 0 } },
        ],
        edges: [],
      },
    );
    const nodeName = custom.getByLabel("Название узла", { exact: true });
    await nodeName.waitFor();
    assert.equal(await nodeName.inputValue(), "Замена");
    await exportButton.click();
    assert.deepEqual(
      await page.evaluate(
        () =>
          window.__messages.findLast(({ type }) => type === "exportGraph").graph
            .nodes[1].position,
      ),
      { x: 260, y: 0 },
    );
    await mode.selectOption("waterfall");
    await select.waitFor();
    assert.deepEqual(errors, []);
    const report = {
      status: "passed",
      cases: results,
      pageErrors: errors,
      keyboardStartFrom: true,
      stop: true,
      responsiveFileActions: true,
      customGraphEditor: true,
    };
    await fs.writeFile(
      ".integration-probe/run-controls-result.json",
      JSON.stringify(report, null, 2),
    );
    console.log(
      JSON.stringify({
        status: report.status,
        cases: results.length,
        wrapped: results.filter((r) => r.wrapped).length,
        pageErrors: errors,
        keyboardStartFrom: true,
        stop: true,
        responsiveFileActions: true,
        customGraphEditor: true,
      }),
    );
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
