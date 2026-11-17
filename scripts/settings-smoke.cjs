const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { chromium } = require("playwright");
const { createWorkflow } = require("../dist/runtime.cjs");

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
      await page.addScriptTag({ path: path.resolve("dist/webview.js") });
      await page
        .getByRole("button", { name: "Настройки", exact: true })
        .waitFor();
    };
    const opener = page.getByRole("button", { name: "Настройки", exact: true });
    const dialog = page.getByRole("dialog", { name: "Настройки", exact: true });
    const size = page.getByLabel("Интерфейс", { exact: true });
    const focus = page.getByRole("checkbox", {
      name: "Больше холста",
      exact: true,
    });
    const collapsed = page.getByRole("checkbox", {
      name: "Свернуть панель выполнения",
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
    assert.equal(
      await preferenceMessages(),
      0,
      "Opening must not write preferences",
    );
    checks.push("one Settings entry; keyboard opening; existing default size");
    await appearance.focus();
    await page.keyboard.press("ArrowRight");
    assert.equal(await workspace.getAttribute("aria-selected"), "true");
    assert.equal(await focus.isChecked(), false);
    assert.equal(await collapsed.isChecked(), false);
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
    assert.equal(await focus.isChecked(), true);
    assert.equal(await collapsed.isChecked(), true);
    const saved = await page.evaluate(() =>
      JSON.parse(localStorage.getItem("workspacePreferences")),
    );
    assert.deepEqual(saved, {
      size: "large",
      focusCanvas: true,
      panelCollapsed: true,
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
    assert.equal(await focus.isChecked(), true);
    assert.equal(await collapsed.isChecked(), true);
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
    assert.equal(await focus.isChecked(), true);
    assert.equal(await collapsed.isChecked(), true);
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
      const footer = await dialog.locator("footer").boundingBox();
      assert.ok(
        footer.y >= 0 && footer.y + footer.height <= viewport.height + 1,
        "Footer must be reachable by scrolling",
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
      "large interface at 600px and 360px including 320px height; footer scrolls and Close stays reachable",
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
    assert.equal(await focus.isChecked(), false);
    assert.equal(await collapsed.isChecked(), false);
    await focus.uncheck();
    await collapsed.uncheck();
    await page.keyboard.press("Escape");
    checks.push(
      "partial legacy preferences retain saved size and fill old defaults",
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
