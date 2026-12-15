import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { previewBmadAgent } from "../src/core/bmad-preview";
import { BmadAgentLibrary } from "../src/core/bmad-library";
import { WorkspaceStore } from "../src/core/storage";
import { HostMessageSchema, MessageSchema } from "../src/shared/messages";

const sample = path.resolve("examples/bmad/preview/bmad-agent-demo");

test("BMAD repeat agent import retains the legacy ID after an explicit update", async (t) => {
  const root = await fs.mkdtemp(
    path.join(os.tmpdir(), "flow-bmad-agent-update-"),
  );
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const packageDir = path.join(root, path.basename(sample));
  await fs.cp(sample, packageDir, { recursive: true });
  const file = path.join(packageDir, "SKILL.md");
  const store = new WorkspaceStore(root);
  const library = new BmadAgentLibrary(store);
  const original = (await previewBmadAgent(file, root)).agent!;
  const id = createHash("sha256")
    .update(JSON.stringify(original))
    .digest("hex");
  await store.atomic(`.waterfall-flow/bmad-agents/${id}.json`, {
    ...original,
    id,
  });
  assert.deepEqual(await library.get(id), { ...original, id });

  const unchanged = await library.preview(file);
  assert.equal(unchanged.preview.conflicts, undefined);
  await library.confirm(unchanged.requestId);
  const personaFile = path.join(packageDir, "customize.toml");
  const persona = await fs.readFile(personaFile, "utf8");
  await fs.writeFile(personaFile, persona.replace("Мира", "Ирина"));
  await fs.appendFile(file, "\nПроверьте сценарий вручную.\n");

  const cancelled = await library.preview(file);
  assert.ok(HostMessageSchema.safeParse(cancelled).success);
  assert.equal(cancelled.preview.conflicts?.[0]?.id, id);
  library.cancel(cancelled.requestId);
  assert.deepEqual(await library.get(id), { ...original, id });

  const wrongTarget = await library.preview(file);
  await assert.rejects(
    () => library.confirm(wrongTarget.requestId),
    /Choose which BMAD agent entry/,
  );
  const approved = await library.preview(file);
  await library.confirm(approved.requestId, id);
  const reopened = new BmadAgentLibrary(new WorkspaceStore(root));
  assert.equal((await reopened.get(id)).name, "Ирина");
  assert.match(
    (await reopened.get(id)).instructions,
    /Проверьте сценарий вручную/,
  );
  await reopened.confirm((await reopened.preview(file)).requestId);
  assert.deepEqual(
    (await reopened.list()).agents.map((agent) => agent.id),
    [id],
  );
});

test("BMAD import is bound to the approved preview and persists the agent in the workspace", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "flow-bmad-library-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const file = path.join(sample, "SKILL.md");
  const store = new WorkspaceStore(root);
  const library = new BmadAgentLibrary(store);
  const cancelled = await library.preview(file);
  assert.ok(HostMessageSchema.safeParse(cancelled).success);
  library.cancel(cancelled.requestId);
  await assert.rejects(() => library.confirm(cancelled.requestId), /out of date/);
  await assert.rejects(
    fs.access(path.join(root, ".waterfall-flow/bmad-agents")),
    { code: "ENOENT" },
  );
  const approved = await library.preview(file);
  const request = { type: "confirmBmadImport", requestId: approved.requestId };
  assert.ok(MessageSchema.safeParse(request).success);
  assert.equal(
    MessageSchema.safeParse({ ...request, path: file }).success,
    false,
  );
  assert.deepEqual(await library.confirm(approved.requestId), {
    changed: false,
  });
  const reloaded = new BmadAgentLibrary(new WorkspaceStore(root));
  const {
    agents: [{ id, ...agent }],
    issue,
  } = await reloaded.list();
  assert.equal(issue, undefined);
  assert.match(id, /^[a-f0-9]{64}$/);
  assert.deepEqual(agent, approved.preview.agent);
  await assert.rejects(() => library.confirm(approved.requestId), /out of date/);
});

test("BMAD import rechecks resources and persona before writing", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "flow-bmad-changed-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const skill = path.join(root, path.basename(sample));
  await fs.cp(sample, skill, { recursive: true });
  const file = path.join(skill, "SKILL.md");
  const library = new BmadAgentLibrary(new WorkspaceStore(root));
  const selection = await library.preview(file);
  assert.deepEqual(selection.preview.diagnostics, []);
  await fs.appendFile(file, "\nИзменённые инструкции.\n");
  assert.equal((await library.confirm(selection.requestId)).changed, true);

  const beforeDeletion = await library.preview(file);
  await fs.unlink(path.join(skill, "references/checklist.md"));
  const missing = await library.confirm(beforeDeletion.requestId);
  assert.ok(missing.changed);
  assert.ok(
    missing.preview.diagnostics.some(
      (item) => item.code === "BMAD_MISSING_RESOURCE",
    ),
  );
  const invalid = await library.preview(file);
  await assert.rejects(() => library.confirm(invalid.requestId), /out of date/);
  assert.deepEqual(await library.list(), { agents: [] });
});

test("BMAD imports installed persona conventions and still requires real resources", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "flow-bmad-persona-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const skill = path.join(root, path.basename(sample));
  await fs.cp(sample, skill, { recursive: true });
  const file = path.join(skill, "SKILL.md");
  await fs.appendFile(
    file,
    "\n- Bare paths (e.g. `references/guide.md`) resolve from the skill root.\n" +
      "- Read the metadata in `{skill-root}/bmod.toml`.\n",
  );
  const library = new BmadAgentLibrary(new WorkspaceStore(root));
  const selection = await library.preview(file);
  assert.deepEqual(selection.preview.diagnostics, []);
  assert.ok(selection.preview.agent?.resources.includes("bmod.toml"));
  assert.ok(
    !selection.preview.agent?.resources.includes("references/guide.md"),
  );
  assert.deepEqual(await library.confirm(selection.requestId), {
    changed: false,
  });

  await fs.appendFile(
    file,
    "\nRead `references/guide.md` before proceeding.\n",
  );
  const required = await library.preview(file);
  assert.equal(required.preview.diagnostics[0]?.code, "BMAD_MISSING_RESOURCE");
  assert.match(
    required.preview.diagnostics[0]?.message ?? "",
    /references\/guide\.md/,
  );
  await assert.rejects(() => library.confirm(required.requestId), /out of date/);
});

test("BMAD library keeps valid agents readable and preserves a damaged record on reimport", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "flow-bmad-damaged-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const library = new BmadAgentLibrary(new WorkspaceStore(root));
  const file = path.join(sample, "SKILL.md");
  await library.confirm((await library.preview(file)).requestId);
  const {
    agents: [valid],
  } = await library.list();
  const folder = path.join(root, ".waterfall-flow/bmad-agents");
  const unrelated = path.join(folder, `${"a".repeat(64)}.json`);
  const incorrectId = { ...valid, id: "b".repeat(64) };
  await fs.writeFile(unrelated, "broken JSON");
  await fs.writeFile(
    path.join(folder, `${incorrectId.id}.json`),
    JSON.stringify(incorrectId),
  );
  assert.deepEqual(await library.list(), {
    agents: [valid],
    issue: "Damaged BMAD entries skipped: 2",
  });

  const damaged = path.join(folder, `${valid.id}.json`);
  await fs.writeFile(damaged, "original corrupted record");
  const confirmation = await library.preview(file);
  await assert.rejects(
    () => library.confirm(confirmation.requestId),
    /damaged/,
  );
  assert.equal(await fs.readFile(damaged, "utf8"), "original corrupted record");
  assert.equal((await library.list()).agents.length, 0);
});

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
  assert.ok(MessageSchema.safeParse({ type: "import" }).success);
  assert.ok(
    HostMessageSchema.safeParse({ type: "bmadPreview", preview }).success,
  );
  assert.equal(
    MessageSchema.safeParse({ type: "import", path: file }).success,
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
