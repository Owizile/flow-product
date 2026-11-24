import { test } from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { previewBmadAgent } from "../src/core/bmad-preview";
import { HostMessageSchema, MessageSchema } from "../src/shared/messages";

const sample = path.resolve("examples/bmad/preview/bmad-agent-demo");

test("BMAD preview shows persona, instructions and verified resources without modifying the package", async () => {
  const file = path.join(sample, "SKILL.md");
  const original = await fs.readFile(file, "utf8");
  const preview = await previewBmadAgent(file, process.cwd());
  assert.equal(preview.agent?.name, "Мира");
  assert.match(preview.agent?.role ?? "", /сценарии проверки/);
  assert.match(
    preview.agent?.instructions ?? "",
    /# Редактор критериев приёмки/,
  );
  assert.ok(preview.agent?.resources.includes("references/checklist.md"));
  assert.deepEqual(preview.diagnostics, []);
  assert.equal(await fs.readFile(file, "utf8"), original);
  assert.ok(
    MessageSchema.safeParse({ type: "previewBmad", source: "sample" }).success,
  );
  assert.ok(
    HostMessageSchema.safeParse({ type: "bmadPreview", preview }).success,
  );
  assert.equal(
    MessageSchema.safeParse({ type: "previewBmad", source: "file", path: file })
      .success,
    false,
  );
});

test("BMAD preview diagnoses an incomplete upstream package and malformed YAML", async (t) => {
  const pinned = path.resolve(
    "examples/bmad/upstream/skills/method/bmad-agent-architect/SKILL.md",
  );
  const preview = await previewBmadAgent(pinned, process.cwd());
  assert.equal(preview.agent?.name, "Winston");
  assert.ok(
    preview.diagnostics.some(
      ({ code, message }) =>
        code === "BMAD_MISSING_RESOURCE" &&
        message.includes("resolve_customization.py"),
    ),
  );

  const root = await fs.mkdtemp(path.join(os.tmpdir(), "flow-bmad-preview-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const skill = path.join(root, path.basename(sample));
  await fs.cp(sample, skill, { recursive: true });
  const file = path.join(skill, "SKILL.md");
  await fs.writeFile(file, "---\nname: [\n---\n# Instructions\n");
  const invalid = await previewBmadAgent(file, root);
  assert.equal(invalid.agent, undefined);
  assert.equal(invalid.diagnostics[0]?.code, "BMAD_INVALID_FORMAT");
  assert.equal(invalid.diagnostics[0]?.source, "SKILL.md");
});

test("BMAD preview rejects escaping, secret and unresolved resource references", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "flow-bmad-preview-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const skill = path.join(root, path.basename(sample));
  await fs.cp(sample, skill, { recursive: true });
  const outside = path.join(root, "outside");
  await fs.mkdir(outside);
  await fs.writeFile(path.join(outside, "note.md"), "out-of-package contents");
  await fs.symlink(
    outside,
    path.join(skill, "references", "redirect"),
    "junction",
  );
  const file = path.join(skill, "SKILL.md");
  await fs.appendFile(
    file,
    "\n[Outside](../outside/note.md)\n[Redirect](references/redirect/note.md)\n" +
      "[Private](references/.env)\n[Context](references/{record}.md)\n",
  );
  const preview = await previewBmadAgent(file, root);
  assert.ok(preview.agent);
  assert.equal(
    preview.diagnostics.filter(
      ({ code }) => code === "BMAD_RESOURCE_OUTSIDE_ROOT",
    ).length,
    2,
  );
  assert.ok(
    preview.diagnostics.some(
      ({ code }) => code === "BMAD_RESOURCE_NOT_ALLOWED",
    ),
  );
  assert.ok(
    preview.diagnostics.some(({ code }) => code === "BMAD_UNRESOLVED_CONTEXT"),
  );
  assert.doesNotMatch(JSON.stringify(preview), /out-of-package contents/);
});
