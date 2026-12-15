const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { chromium } = require("playwright");
const { createWorkflow } = require("../dist/runtime.cjs");

(async () => {
  const baseline = process.argv.includes("--baseline");
  const browser = await chromium.launch({
    executablePath: process.env.FLOW_CHROMIUM_PATH,
    headless: true,
  });
  try {
    const page = await browser.newPage({
      viewport: { width: 1400, height: 900 },
    });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const workflow = createWorkflow(randomUUID);
    workflow.task = "Sprite layout regression";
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
    await page.route("http://localhost/flow-sprites", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: '<html lang="ru"><body><div id="root"></div></body></html>',
      }),
    );
    await page.goto("http://localhost/flow-sprites");
    await page.evaluate((host) => {
      window.acquireVsCodeApi = () => ({
        getState: () => window.__editor,
        setState: (value) => (window.__editor = value),
        postMessage: (message) => {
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
    const avatar = page.locator('[data-id="requirements"] .sprite');
    await avatar.waitFor();
    const folder = `.integration-probe/sprites-${baseline ? "before" : "after"}`;
    await fs.mkdir(folder, { recursive: true });
    const image = await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 32;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#89dfc6";
      ctx.fillRect(2, 2, 28, 28);
      return canvas.toDataURL("image/png");
    });
    state.characters = [
      { path: "sprite-fixture.png", name: "Fixture", url: image },
    ];
    const results = [];
    const inspectorResults = [];
    for (const size of [
      "comfortable",
      "large",
      "compact",
      "large",
      "comfortable",
    ]) {
      await page
        .getByRole("button", { name: "Настройки", exact: true })
        .click();
      await page.getByLabel("Интерфейс", { exact: true }).selectOption(size);
      await page
        .getByRole("button", { name: "Закрыть настройки", exact: true })
        .click();
      for (const character of ["bot", "fox", "owl", "custom"]) {
        const model = structuredClone(workflow);
        model.nodes[0].sprite = character === "custom" ? "bot" : character;
        if (character === "custom")
          model.nodes[0].iconPath = "sprite-fixture.png";
        await page.evaluate(
          (host) =>
            window.dispatchEvent(new MessageEvent("message", { data: host })),
          {
            ...state,
            workflow: model,
            icons: character === "custom" ? { requirements: image } : {},
          },
        );
        await page
          .getByRole("button", {
            name: "Читать выбранную карточку",
            exact: true,
          })
          .click();
        await page.waitForTimeout(70);
        if (character === "custom") {
          assert.equal(await avatar.locator("img").count(), 1);
          await page.waitForFunction(() => {
            const image = document.querySelector(
              '[data-id="requirements"] .sprite img',
            );
            return image?.complete && image.naturalWidth > 0;
          });
        }
        const metrics = await avatar.evaluate((element) => {
          const frame = element.getBoundingClientRect();
          const content = element.querySelector(".sprite-glyph, img");
          let glyph;
          if (content) glyph = content.getBoundingClientRect();
          else {
            const range = document.createRange();
            range.selectNodeContents(element);
            glyph = range.getBoundingClientRect();
          }
          const pseudo = getComputedStyle(element, "::after");
          return {
            width: frame.width,
            height: frame.height,
            dx: glyph.x + glyph.width / 2 - frame.x - frame.width / 2,
            dy: glyph.y + glyph.height / 2 - frame.y - frame.height / 2,
            glyphWidth: glyph.width,
            glyphHeight: glyph.height,
            eyes: pseudo.content,
          };
        });
        if (!baseline) {
          assert.ok(
            Math.abs(metrics.dx) <= 1 && Math.abs(metrics.dy) <= 1,
            JSON.stringify({ size, character, metrics }),
          );
          assert.ok(
            metrics.glyphWidth <= metrics.width &&
              metrics.glyphHeight <= metrics.height,
          );
          assert.ok(
            metrics.eyes === "none" || metrics.eyes === "normal",
            "Fixed pixel-positioned eyes must not remain",
          );
          if (character === "bot")
            assert.equal(await avatar.locator("svg circle").count(), 2);
        }
        await avatar.screenshot({ path: `${folder}/${size}-${character}.png` });
        results.push({ size, character, ...metrics });
        if (!baseline) {
          const buttons = page
            .locator(".sprite-options")
            .getByRole("button", { name: /^Персонаж / });
          assert.equal(await buttons.count(), 4);
          for (const button of await buttons.all()) {
            const geometry = await button.evaluate((element) => {
              const frame = element.getBoundingClientRect();
              const glyph = element
                .querySelector(".sprite-glyph, img")
                .getBoundingClientRect();
              return {
                dx: glyph.x + glyph.width / 2 - frame.x - frame.width / 2,
                dy: glyph.y + glyph.height / 2 - frame.y - frame.height / 2,
                fits:
                  glyph.width <= frame.width && glyph.height <= frame.height,
              };
            });
            assert.ok(
              Math.abs(geometry.dx) <= 1 &&
                Math.abs(geometry.dy) <= 1 &&
                geometry.fits,
              JSON.stringify({ size, geometry }),
            );
          }
          inspectorResults.push({ size, character });
        }
      }
    }
    await page
      .locator(".sprite-options")
      .screenshot({
        path: ".integration-probe/inspector-characters-fixed.png",
      });
    await page
      .getByRole("button", { name: "Персонаж fox", exact: true })
      .click();
    assert.equal(
      await page
        .getByRole("button", { name: "Персонаж fox", exact: true })
        .getAttribute("class"),
      "chosen",
    );
    await page.locator(".run-actions").screenshot({
      path: `.integration-probe/run-actions-${baseline ? "touching" : "current"}.png`,
    });
    if (!baseline) {
      await page.evaluate(
        (host) =>
          window.dispatchEvent(new MessageEvent("message", { data: host })),
        {
          ...state,
          active: true,
          reduceMotion: false,
          run: {
            schemaVersion: 1,
            id: "sprite-run",
            workflowId: workflow.id,
            snapshot: workflow,
            createdAt: Date.now(),
            status: "running",
            attempts: [
              {
                id: "sprite-attempt",
                nodeId: "requirements",
                stageId: "requirements",
                status: "running",
                startedAt: Date.now(),
                observedMs: 0,
                unknownTime: false,
              },
            ],
          },
        },
      );
      await page.waitForFunction(() =>
        document
          .querySelector('[data-id="requirements"] .sprite')
          ?.classList.contains("working"),
      );
      const delta = await avatar.evaluate((element) => {
        const a = element.getBoundingClientRect(),
          b = element.querySelector(".sprite-glyph").getBoundingClientRect();
        return [
          b.x + b.width / 2 - a.x - a.width / 2,
          b.y + b.height / 2 - a.y - a.height / 2,
        ];
      });
      assert.ok(delta.every((value) => Math.abs(value) <= 1));
    }
    assert.deepEqual(errors, []);
    const report = {
      status: baseline ? "baseline captured" : "passed",
      checks: results.length,
      inspectorChecks: inspectorResults.length * 4,
      workingAnimation: !baseline,
      pageErrors: errors,
      results,
    };
    await fs.writeFile(
      `${folder}/result.json`,
      JSON.stringify(report, null, 2),
    );
    console.log(JSON.stringify(report));
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
