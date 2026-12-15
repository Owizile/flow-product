const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const path = require("node:path");
const { chromium } = require("playwright");
const { createWorkflow } = require("../dist/runtime.cjs");

async function main() {
  const executablePath = process.env.FLOW_CHROMIUM_PATH;
  const browser = await chromium.launch({
    ...(executablePath ? { executablePath } : { channel: "msedge" }),
    headless: true,
  });
  try {
    const page = await browser.newPage({
      viewport: { width: 1400, height: 900 },
    });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const workflow = createWorkflow(randomUUID);
    const state = {
      type: "state",
      workflow,
      editorSession: { mode: "custom" },
      events: [],
      active: false,
      history: [],
      icons: {},
      reduceMotion: true,
    };
    await page.route("http://localhost/flow-default-editor", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: '<html lang="ru"><body><div id="root"></div></body></html>',
      }),
    );
    await page.addInitScript((host) => {
      const read = (key) => JSON.parse(localStorage.getItem(key) || "null");
      const write = (key, value) =>
        localStorage.setItem(key, JSON.stringify(value));
      const receive = (data) =>
        setTimeout(
          () => window.dispatchEvent(new MessageEvent("message", { data })),
          0,
        );
      window.acquireVsCodeApi = () => ({
        // A new VS Code panel has no webview-local state. The workspace survives.
        getState: () => undefined,
        setState: () => {},
        postMessage(message) {
          if (message.type === "ready")
            receive({
              ...host,
              editorSession: read("editorSession") ?? host.editorSession,
              workflow: read("waterfallDraft") ?? host.workflow,
            });
          if (message.type === "editorSession")
            write("editorSession", message.session);
          if (message.type === "draft")
            write("waterfallDraft", message.workflow);
          if (message.type === "open")
            receive({
              ...host,
              workflow: { ...host.workflow, name: "Сохранённый Waterfall" },
              waterfallOpened: true,
            });
        },
      });
    }, state);

    const mode = page.getByLabel("Режим схемы", { exact: true });
    const name = page.getByLabel("Название процесса", { exact: true });
    const canvas = page.locator(".canvas-shell.custom-canvas");
    const openEditor = async () => {
      await page.goto("http://localhost/flow-default-editor");
      await page.addStyleTag({ path: path.resolve("dist/webview.css") });
      await page.addScriptTag({ path: path.resolve("dist/webview.js") });
      await mode.waitFor();
    };
    const waitName = (expected) =>
      page.waitForFunction(
        (value) => document.querySelector("#workflow-name")?.value === value,
        expected,
      );
    const waitSession = (mode, customName) =>
      page.waitForFunction(
        ({ mode, customName }) => {
          const session = JSON.parse(
            localStorage.getItem("editorSession") || "null",
          );
          return (
            session?.mode === mode && session.custom.graph.name === customName
          );
        },
        { mode, customName },
      );

    await openEditor();
    assert.deepEqual(await mode.locator("option").allTextContents(), [
      "Custom",
      "Waterfall",
    ]);
    assert.equal(await mode.inputValue(), "custom");
    assert.equal(await canvas.locator(".agent-card").count(), 0);
    await page
      .getByRole("button", { name: "Добавить агента", exact: true })
      .click();
    await canvas.locator(".agent-card").waitFor();
    await name.fill("Черновик Custom");
    await waitSession("custom", "Черновик Custom");

    await mode.selectOption("waterfall");
    await name.fill("Черновик Waterfall");
    await waitSession("waterfall", "Черновик Custom");
    await page.waitForFunction(
      () =>
        JSON.parse(localStorage.getItem("waterfallDraft") || "null")?.name ===
        "Черновик Waterfall",
    );
    await openEditor();
    assert.equal(await mode.inputValue(), "waterfall");
    await waitName("Черновик Waterfall");

    await mode.selectOption("custom");
    await waitName("Черновик Custom");
    await waitSession("custom", "Черновик Custom");
    await openEditor();
    assert.equal(await mode.inputValue(), "custom");
    await waitName("Черновик Custom");
    assert.equal(await canvas.locator(".agent-card").count(), 1);

    await page.getByRole("button", { name: "Открыть", exact: true }).click();
    await waitName("Сохранённый Waterfall");
    assert.equal(await mode.inputValue(), "waterfall");
    await mode.selectOption("custom");
    await waitName("Черновик Custom");
    assert.deepEqual(errors, []);
    console.log(
      "PASS FLOW-50: empty Custom first, adding an agent, restoring both modes and drafts, explicit Waterfall opening",
    );
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
