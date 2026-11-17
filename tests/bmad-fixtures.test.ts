import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import * as TOML from "@iarna/toml";

const root = path.resolve("examples/bmad");
const revision = "e435a22574fe55722841086e5566420178b98df3";

async function readManifest() {
  return JSON.parse(
    await fs.readFile(path.join(root, "manifest.json"), "utf8"),
  );
}

test("BMAD research: fixtures retain pinned upstream bytes and MIT attribution", async () => {
  const manifest = await readManifest();
  assert.equal(manifest.formatVersion, 1);
  assert.equal(
    manifest.repository,
    "https://github.com/bmad-code-org/BMAD-METHOD",
  );
  assert.equal(manifest.revision, revision);
  assert.equal(manifest.license, "MIT");
  assert.equal(manifest.completeRuntimeBundle, false);
  assert.equal(manifest.files.length, 6);
  assert.equal(new Set(manifest.files.map((file: any) => file.path)).size, 6);
  for (const file of manifest.files) {
    assert.equal(file.path, `upstream/${file.upstreamPath}`);
    assert.equal(
      file.sourceUrl,
      `https://raw.githubusercontent.com/bmad-code-org/BMAD-METHOD/${revision}/${file.upstreamPath}`,
    );
    const bytes = await fs.readFile(path.join(root, file.path));
    assert.equal(bytes.length, file.bytes, file.path);
    assert.equal(
      createHash("sha256").update(bytes).digest("hex"),
      file.sha256,
      file.path,
    );
  }
  const license = await fs.readFile(
    path.join(root, "upstream/LICENSE"),
    "utf8",
  );
  assert.match(license, /MIT License/);
  assert.match(license, /Copyright \(c\) 2025 BMad Code, LLC/);
});

test("BMAD research: actual agent and core skill metadata match the documented profile", async () => {
  const manifest = await readManifest();
  for (const example of manifest.examples) {
    const skill = await fs.readFile(
      path.join(root, example.root, "SKILL.md"),
      "utf8",
    );
    // Integrity is established above. This checks the two known fixture headers,
    // not arbitrary YAML input or the readiness of an installed BMAD package.
    assert.ok(skill.startsWith("---\n"));
    const [, frontmatter, body] = skill.split("---\n");
    assert.ok(frontmatter.split("\n").includes(`name: ${example.name}`));
    assert.match(frontmatter, /^description: .+/m);
    assert.ok(body.trim().length > 0);
    const metadata = TOML.parse(
      await fs.readFile(path.join(root, example.root, "bmod.toml"), "utf8"),
    ) as any;
    assert.equal(
      metadata.skill.bmod,
      example.kind === "agent" ? "bmod-method" : "bmod-core-tools",
    );
  }
  const persona = TOML.parse(
    await fs.readFile(
      path.join(
        root,
        "upstream/skills/method/bmad-agent-architect/customize.toml",
      ),
      "utf8",
    ),
  ) as any;
  assert.equal(persona.agent.name, "Winston");
  assert.equal(persona.agent.title, "System Architect");
  assert.equal(typeof persona.agent.role, "string");
  assert.ok(Array.isArray(persona.agent.principles));
  assert.ok(Array.isArray(persona.agent.persistent_facts));
  assert.equal(persona.agent.menu[0].code, "ARCHITECTURE");
  assert.equal(persona.agent.menu[0].skill, "bmad-architecture");
  assert.ok(!("developer_instructions" in persona));
});

test("BMAD research: the reduced fixtures explicitly lack runtime dependencies", async () => {
  const manifest = await readManifest();
  const localPaths = new Set(
    manifest.files.map((file: any) => file.upstreamPath),
  );
  const dependencies = manifest.dependenciesNotVendored;
  assert.ok(
    dependencies.some((entry: any) => entry.path === "references/help.md"),
  );
  assert.ok(
    dependencies.some(
      (entry: any) => entry.path === "_bmad/scripts/resolve_config.py",
    ),
  );
  assert.ok(
    dependencies.some((entry: any) => entry.path === "bmad-architecture"),
  );
  for (const dependency of dependencies) {
    assert.ok(!localPaths.has(dependency.upstreamPath), dependency.path);
    await assert.rejects(
      fs.access(path.join(root, "upstream", dependency.upstreamPath)),
      { code: "ENOENT" },
    );
  }
});
