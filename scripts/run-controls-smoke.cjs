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
        },
      });
    }, state);
    await page.addStyleTag({ path: path.resolve("dist/webview.css") });
    await page.addScriptTag({ path: path.resolve("dist/webview.js") });
    const group = page.locator(".run-actions");
    const select = group.locator("select");
    await select.waitFor();
    const results = [];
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
    assert.deepEqual(errors, []);
    const report = {
      status: "passed",
      cases: results,
      pageErrors: errors,
      keyboardStartFrom: true,
      stop: true,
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
      }),
    );
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
