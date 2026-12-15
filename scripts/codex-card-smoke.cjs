const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const path = require("node:path");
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
    const page = await browser.newPage({
      viewport: { width: 1400, height: 900 },
    });
    page.setDefaultTimeout(7500);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const workflow = createWorkflow(randomUUID);
    workflow.task = "Проверка выбора модели";
    const state = {
      type: "state",
      editorSession: { mode: "waterfall" },
      workflow,
      events: [],
      active: false,
      history: [],
      icons: {},
      bmadSkills: [
        {
          id: "a".repeat(64),
          name: "check-result",
          description: "Проверка результата",
          instructions: "Проверить результат",
          resources: [],
        },
      ],
      reduceMotion: true,
    };
    const custom = {
      schemaVersion: 2,
      id: "custom-model-probe",
      name: "Проверка Custom",
      task: "Проверить выбор модели",
      manualApproval: false,
      nodes: ["first", "second"].map((id, index) => ({
        type: "agent",
        id,
        label: "Агент " + (index + 1),
        role: "Исполнитель",
        task: "Проверить ввод",
        sprite: "bot",
        position: { x: 350 * index, y: 0 },
      })),
      edges: [],
    };
    await page.route("http://localhost/flow-model-card", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: '<html lang="ru"><body><div id="root"></div></body></html>',
      }),
    );
    await page.goto("http://localhost/flow-model-card");
    await page.evaluate(
      ({ state, custom }) => {
        window.__messages = [];
        window.__deliver = (data) =>
          window.dispatchEvent(new MessageEvent("message", { data }));
        window.acquireVsCodeApi = () => ({
          getState: () => window.__editor,
          setState: (value) => (window.__editor = value),
          postMessage(message) {
            window.__messages.push(message);
            if (message.type === "ready")
              setTimeout(() => window.__deliver(state), 0);
            if (message.type === "new")
              setTimeout(
                () =>
                  window.__deliver({
                    type: "graphPreview",
                    graph: custom,
                  }),
                0,
              );
            if (message.type === "listCodexModels")
              setTimeout(
                () =>
                  window.__deliver({
                    type: "codexModels",
                    models: [
                      {
                        modelId: "test-model",
                        displayName: "Тестовая модель",
                        efforts: ["low", "high"],
                      },
                    ],
                  }),
                0,
              );
            if (message.type === "pickGraphCharacter")
              setTimeout(
                () =>
                  window.__deliver({
                    type: "graphCharacter",
                    requestId: message.requestId,
                    character: {
                      path: ".waterfall-flow/assets/test-character.png",
                      name: "test-character.png",
                      url: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6mvkAAAAASUVORK5CYII=",
                    },
                  }),
                0,
              );
          },
        });
      },
      { state, custom },
    );
    await page.addStyleTag({ path: path.resolve("dist/webview.css") });
    await page.addScriptTag({ path: path.resolve("dist/webview.js") });

    const cards = page.locator(".agent-card");
    const triggers = cards.getByRole("button", { name: /Модель Codex агента/ });
    const model = page.getByLabel("Модель Codex", { exact: true });
    const effort = page.getByLabel("Уровень рассуждений", { exact: true });
    const save = page.getByRole("button", { name: "Сохранить", exact: true });
    const approval = page.getByRole("checkbox", {
      name: "Принимать результаты агентов вручную",
      exact: true,
    });
    async function configureModel() {
      await triggers.first().click();
      assert.equal(
        await triggers.first().getAttribute("aria-expanded"),
        "true",
      );
      await model.selectOption("");
      const inheritedLabelFits = await model.evaluate((select) => {
        const root = document.documentElement;
        const oldFont = root.style.fontSize;
        root.style.fontSize = "24px";
        try {
          const style = getComputedStyle(select);
          const context = document.createElement("canvas").getContext("2d");
          context.font = `${style.fontSize} ${style.fontFamily}`;
          const availableWidth =
            select.clientWidth -
            parseFloat(style.paddingLeft) -
            parseFloat(style.paddingRight) -
            20;
          return (
            context.measureText(select.selectedOptions[0].text).width <=
            availableWidth
          );
        } finally {
          root.style.fontSize = oldFont;
        }
      });
      assert.equal(inheritedLabelFits, true);
      await model.selectOption("test-model");
      const selectStyle = (select) =>
        select.evaluate((element) => {
          const { backgroundColor, borderTopColor, borderRadius, color } =
            getComputedStyle(element);
          return { backgroundColor, borderTopColor, borderRadius, color };
        });
      const toolbarSelectStyle = await selectStyle(page.getByLabel("Режим схемы"));
      assert.deepEqual(await selectStyle(model), toolbarSelectStyle);
      assert.deepEqual(await selectStyle(effort), toolbarSelectStyle);
      const controlHeight = (control) =>
        control.evaluate((element) => element.offsetHeight);
      const modelHeight = await controlHeight(model);
      const effortHeight = await controlHeight(effort);
      const triggerHeight = await controlHeight(triggers.first());
      assert.equal(modelHeight, effortHeight);
      assert.ok(modelHeight > triggerHeight && modelHeight - triggerHeight <= 10);
      const badge = cards.first().locator(".card-model-effort");
      assert.equal(await badge.innerText(), "Авто");
      assert.equal(
        await page.locator(".card-model-popup").getByRole("button").count(),
        0,
      );
      await effort.selectOption("high");
      await effort.press("Escape");
      await model.waitFor({ state: "hidden" });
      await badge.filter({ hasText: /^Высокий$/ }).waitFor();
      assert.match(await triggers.first().innerText(), /Тестовая модель/);
      assert.match(await triggers.nth(1).innerText(), /Наследовать/);
    }

    await triggers.nth(5).waitFor();
    assert.equal(await triggers.count(), 6);
    const assertImportCommand = async (container, name, type) => {
      const lastMessageType = () =>
        page.evaluate(() => window.__messages.at(-1)?.type);
      await container.getByRole("button", { name, exact: true }).click();
      assert.equal(await lastMessageType(), type);
    };
    const agentLibrary = page.getByRole("region", { name: "Агенты BMAD" });
    const libraryImportLabel = "Импортировать в библиотеку";
    await assertImportCommand(agentLibrary, libraryImportLabel, "importBmadAgent");
    await assertImportCommand(
      page.getByRole("group", { name: "Команды процесса" }),
      "Импорт",
      "import",
    );
    assert.equal(
      await page.getByText("Правило Waterfall", { exact: true }).count(),
      0,
    );
    assert.equal(await page.getByText(/Вход слева · выход справа/).count(), 0);
    assert.equal(
      await page
        .getByRole("button", { name: "Читать выбранную карточку" })
        .count(),
      1,
    );
    await approval.check();
    await page.getByRole("button", { name: "Персонаж fox" }).click();
    await page.waitForFunction(() =>
      window.__messages.some(({ type }) => type === "listCodexModels"),
    );
    await configureModel();
    await save.click();
    const recordedWaterfall = await page.evaluate(
      () => window.__messages.findLast(({ type }) => type === "save").workflow,
    );
    assert.equal(recordedWaterfall.manualApproval, true);
    assert.equal(recordedWaterfall.nodes[0].sprite, "fox");
    assert.deepEqual(recordedWaterfall.nodes[0].codexModel, {
      modelId: "test-model",
      reasoningEffort: "high",
    });
    assert.equal(recordedWaterfall.nodes[1].codexModel, undefined);
    assert.deepEqual(
      recordedWaterfall.nodes[0].position,
      workflow.nodes[0].position,
    );
    await triggers.first().click();
    await model.selectOption("");
    await model.press("Escape");
    await save.click();
    assert.equal(
      await page.evaluate(
        () =>
          window.__messages.findLast(({ type }) => type === "save").workflow
            .nodes[0].codexModel,
      ),
      undefined,
    );

    await page.getByRole("button", { name: "Новый", exact: true }).click();
    await page.locator(".custom-canvas .agent-card").nth(1).waitFor();
    await assertImportCommand(agentLibrary, libraryImportLabel, "importBmadAgent");
    await assertImportCommand(
      page.getByRole("region", { name: "Навыки BMAD" }),
      libraryImportLabel,
      "importBmadSkill",
    );
    assert.equal(
      await page
        .getByRole("button", { name: "Читать выбранную карточку" })
        .count(),
      1,
    );
    assert.equal(await approval.isChecked(), false);
    await approval.check();
    await page.getByRole("button", { name: "Персонаж owl" }).click();
    assert.equal(await page.locator(".custom-canvas .sprite.owl").count(), 1);
    await page.getByRole("button", { name: "Добавить персонажа" }).click();
    await page
      .getByRole("button", { name: "Персонаж test-character.png" })
      .waitFor();
    await page
      .locator(".custom-canvas")
      .getByRole("img", { name: "Иконка агента" })
      .waitFor();
    await page.getByRole("button", { name: "Открыть редактор" }).click();
    await page
      .getByRole("dialog")
      .getByRole("textbox")
      .fill("Обновлённая задача");
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Закрыть" })
      .click();
    const bmadSkills = page.getByRole("group", { name: "Навыки BMAD" });
    await bmadSkills.getByLabel("Назначить навык").selectOption("a".repeat(64));
    await bmadSkills
      .getByRole("button", { name: "Снять навык check-result" })
      .waitFor();
    const canvas = page.locator(".custom-canvas");
    const inspector = page.getByRole("button", {
      name: "Инспектор",
      exact: true,
    });
    const initialWidth = (await canvas.boundingBox()).width;
    await inspector.click();
    assert.ok((await canvas.boundingBox()).width > initialWidth);
    await inspector.click();
    assert.equal((await canvas.boundingBox()).width, initialWidth);
    assert.equal(await triggers.count(), 2);
    await configureModel();
    await save.click();
    const recordedCustom = await page.evaluate(
      () =>
        window.__messages.findLast(({ type }) => type === "saveGraph").graph,
    );
    assert.equal(recordedCustom.manualApproval, true);
    assert.equal(
      recordedCustom.nodes[0].iconPath,
      ".waterfall-flow/assets/test-character.png",
    );
    assert.equal(recordedCustom.nodes[0].task, "Обновлённая задача");
    assert.deepEqual(recordedCustom.nodes[0].bmadSkillIds, ["a".repeat(64)]);
    assert.deepEqual(
      recordedCustom.nodes[0].codexModel,
      recordedWaterfall.nodes[0].codexModel,
    );
    assert.equal(recordedCustom.nodes[1].codexModel, undefined);
    assert.deepEqual(
      recordedCustom.nodes[0].position,
      custom.nodes[0].position,
    );
    assert.equal(
      await page.evaluate(
        () =>
          window.__messages.filter(({ type }) => type === "listCodexModels")
            .length,
      ),
      1,
    );
    await page.evaluate(
      (host) => window.__deliver({ ...host, active: true }),
      state,
    );
    await page.waitForFunction(() =>
      Array.from(document.querySelectorAll(".card-model-trigger")).every(
        (button) => button.disabled,
      ),
    );
    assert.deepEqual(errors, []);
    console.log("Codex card smoke passed in Waterfall and Custom.");
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
