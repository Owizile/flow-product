import { localize } from "../shared/localization";
import { promises as fs } from "node:fs";
import path from "node:path";
import { parse as parseToml } from "@iarna/toml";
import { CORE_SCHEMA, load as parseYaml } from "js-yaml";
import { z } from "zod";
import type {
  BmadDiagnostic,
  BmadPreviewResult,
  BmadSkillPreviewResult,
} from "../shared/bmad-preview";
import { inside } from "./storage";

const maxBytes = 256 * 1024;
const text = z.string().trim().min(1);
const skillId = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const profile = z.object({ name: skillId, description: text });
const persona = z.object({
  agent: z.object({
    name: text,
    title: text,
    role: text,
    persistent_facts: z.array(z.string()).default([]),
    menu: z.array(z.object({ skill: skillId.optional() })).default([]),
  }),
});
const moduleInfo = z.object({
  skill: z.object({
    bmod: skillId,
    source: text,
    recommended_skills: z.array(skillId).default([]),
  }),
});

class PreviewError extends Error {
  constructor(readonly diagnostic: BmadDiagnostic) {
    super(diagnostic.message);
  }
}

function invalid(source: string, message: string): never {
  throw new PreviewError({ code: "BMAD_INVALID_FORMAT", source, message });
}

async function readCompanion(root: string, file: string): Promise<string> {
  try {
    const resolved = await inside(root, file);
    if (path.relative(root, resolved) !== file)
      invalid(
        file,
        localize("The file must be inside the selected package without redirection."),
      );
    const stat = await fs.stat(resolved);
    if (!stat.isFile() || stat.size > maxBytes)
      invalid(file, localize("A regular text file of up to 256 KiB is required."));
    const handle = await fs.open(resolved, "r");
    try {
      const buffer = Buffer.alloc(maxBytes + 1);
      let size = 0;
      while (size < buffer.length) {
        const { bytesRead } = await handle.read(
          buffer,
          size,
          buffer.length - size,
          size,
        );
        if (!bytesRead) break;
        size += bytesRead;
      }
      if (size > maxBytes) invalid(file, localize("The file exceeds 256 KiB."));
      return new TextDecoder("utf-8", { fatal: true }).decode(
        buffer.subarray(0, size),
      );
    } finally {
      await handle.close();
    }
  } catch (error) {
    if (error instanceof PreviewError) throw error;
    return invalid(file, localize("Could not read the file from the selected package."));
  }
}

function decode<Schema extends z.ZodTypeAny>(
  input: string,
  file: string,
  parser: (value: string) => unknown,
  schema: Schema,
): z.output<Schema> {
  try {
    return schema.parse(parser(input));
  } catch (error) {
    const field =
      error instanceof z.ZodError && error.issues[0]?.path.join(".");
    return invalid(
      file,
      field
        ? localize("Invalid field “{0}”.", field)
        : localize("Invalid file syntax."),
    );
  }
}

async function readProfile(skill: string) {
  const source = await readCompanion(skill, "SKILL.md");
  const header = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(
    source,
  );
  if (!header)
    return invalid(
      "SKILL.md",
      localize("YAML front matter between the “---” lines is required."),
    );
  const metadata = decode(
    header[1],
    "SKILL.md",
    (input) => parseYaml(input, { schema: CORE_SCHEMA }),
    profile,
  );
  if (metadata.name !== path.basename(skill))
    return invalid(
      "SKILL.md",
      localize("The name field must match the package directory name."),
    );
  const instructions = source.slice(header[0].length);
  if (!instructions.trim())
    return invalid(
      "SKILL.md",
      localize("Add instructions after the YAML front matter."),
    );
  return { ...metadata, instructions };
}

interface Resource {
  root: "skill" | "project";
  reference: string;
  source: string;
}

function localReference(reference: string, source: string): Resource {
  const projectPrefix = "{project-root}/";
  const skillPrefix = "{skill-root}/";
  if (reference.startsWith(projectPrefix))
    return {
      root: "project",
      reference: reference.slice(projectPrefix.length),
      source,
    };
  return {
    root: "skill",
    reference: reference.startsWith(skillPrefix)
      ? reference.slice(skillPrefix.length)
      : reference,
    source,
  };
}

function instructionsResources(instructions: string): Resource[] {
  const references = new Set<string>();
  for (const match of instructions.matchAll(
    /\[[^\]\r\n]*\]\((?:<([^>\r\n]+)>|([^\s)]+))(?:\s+["'][^)\r\n]*)?\)/g,
  )) {
    const reference = match[1] ?? match[2];
    if (reference && !reference.startsWith("#")) references.add(reference);
  }
  for (const match of instructions.matchAll(/\u0060([^\u0060\r\n]+)\u0060/g)) {
    const start = match.index ?? 0;
    const prefix = instructions.slice(Math.max(0, start - 32), start);
    if (/(?:\b(?:e\.g\.|for example)|например)\s*$/iu.test(prefix)) continue;
    for (const token of match[1].matchAll(
      /(?:\{(?:skill|project)-root\}\/|(?:references|assets|scripts)\/)[^\s,;)]+/g,
    )) {
      // These are optional runtime overrides. Preview only describes the selected base agent.
      if (!token[0].startsWith("{project-root}/_bmad/custom/"))
        references.add(token[0]);
    }
  }
  return [...references].map((reference) =>
    localReference(reference, "SKILL.md"),
  );
}

const resourcePath =
  /^(?:references\/|assets\/|scripts\/|_bmad\/scripts\/)[\p{L}\p{N}_./ -]+\.(?:md|txt|json|toml|ya?ml|py|png|webp|svg)$/iu;

function allowedReference(reference: string, root: Resource["root"]): boolean {
  const segments = reference.split("/");
  return (
    reference === "customize.toml" ||
    (root === "skill" && reference === "bmod.toml") ||
    (resourcePath.test(reference) &&
      segments.every((segment) => segment && !segment.startsWith("."))) ||
    /^\.agents\/skills\/[a-z0-9-]+\/SKILL\.md$/.test(reference)
  );
}

async function checkResource(
  resource: Resource,
  roots: { skill: string; project: string },
): Promise<BmadDiagnostic | undefined> {
  const { reference, source } = resource;
  const result = (
    code: BmadDiagnostic["code"],
    message: string,
  ): BmadDiagnostic => ({
    code,
    source,
    message,
  });
  if (/[{}*?]/.test(reference))
    return result(
      "BMAD_UNRESOLVED_CONTEXT",
      localize("Context is required to resolve “{0}”.", reference),
    );
  const normalized = reference.replaceAll("\\", "/");
  if (
    normalized.startsWith("/") ||
    /[:\0]/.test(normalized) ||
    normalized.split("/").includes("..")
  )
    return result(
      "BMAD_RESOURCE_OUTSIDE_ROOT",
      localize("The reference is outside the allowed directory."),
    );
  const relative = normalized.replace(/^\.\//, "");
  if (!allowedReference(relative, resource.root))
    return result(
      "BMAD_RESOURCE_NOT_ALLOWED",
      localize("The type or location of the resource “{0}” is not supported in the preview.", relative),
    );
  const root = roots[resource.root];
  try {
    const resolved = await inside(root, relative, false);
    if (
      !allowedReference(
        path.relative(root, resolved).replaceAll("\\", "/"),
        resource.root,
      )
    )
      return result(
        "BMAD_RESOURCE_NOT_ALLOWED",
        localize("The reference points to a resource outside the allowed list."),
      );
    if ((await fs.stat(resolved)).isFile()) return;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT")
      return result(
        "BMAD_RESOURCE_OUTSIDE_ROOT",
        localize("Could not verify that the resource is in the allowed directory."),
      );
  }
  return result(
    "BMAD_MISSING_RESOURCE",
    localize("Could not find the resource “{0}”.", relative),
  );
}

/** Reads only the explicitly chosen package descriptors. Resource references are checked, never loaded. */
export async function previewBmadAgent(
  selectedFile: string,
  workspace: string,
): Promise<BmadPreviewResult> {
  if (path.basename(selectedFile) !== "SKILL.md")
    return {
      diagnostics: [
        {
          code: "BMAD_UNSUPPORTED_REVISION",
          source: "SKILL.md",
          message:
            localize("Select a BMAD agent's SKILL.md with customize.toml and bmod.toml alongside it."),
        },
      ],
    };
  try {
    const skill = await fs.realpath(path.dirname(selectedFile));
    const project = await fs.realpath(workspace);
    const profile = await readProfile(skill);
    const instructions = profile.instructions.trim();
    const { agent } = decode(
      await readCompanion(skill, "customize.toml"),
      "customize.toml",
      parseToml,
      persona,
    );
    const { skill: metadata } = decode(
      await readCompanion(skill, "bmod.toml"),
      "bmod.toml",
      parseToml,
      moduleInfo,
    );

    const resources = instructionsResources(instructions);
    const menuSkills = agent.menu.flatMap((item) =>
      item.skill ? [item.skill] : [],
    );
    for (const id of new Set(menuSkills))
      resources.push({
        root: "project",
        reference: ".agents/skills/" + id + "/SKILL.md",
        source: "customize.toml",
      });
    for (const fact of agent.persistent_facts.filter((value) =>
      value.startsWith("file:"),
    )) {
      const reference = fact
        .slice("file:".length)
        .replace(/^\{project-root\}\//, "");
      resources.push({ root: "project", reference, source: "customize.toml" });
    }
    if (resources.length > 256)
      return invalid("SKILL.md", localize("Up to 256 resource references are supported."));

    const diagnostics: BmadDiagnostic[] = [];
    const resourceNames = new Set<string>([localize("Module: ") + metadata.bmod]);
    for (const id of metadata.recommended_skills)
      resourceNames.add(localize("Suggested skill: ") + id);
    for (const resource of resources) {
      resourceNames.add(resource.reference);
      const diagnostic = await checkResource(resource, { skill, project });
      if (diagnostic) diagnostics.push(diagnostic);
    }
    return {
      packageId: profile.name,
      agent: {
        name: agent.name,
        title: agent.title,
        role: agent.role,
        instructions,
        resources: [...resourceNames],
      },
      diagnostics,
    };
  } catch (error) {
    return {
      diagnostics: [
        error instanceof PreviewError
          ? error.diagnostic
          : {
              code: "BMAD_INVALID_FORMAT",
              source: "SKILL.md",
              message: localize("Could not open the selected BMAD package."),
            },
      ],
    };
  }
}

export async function previewBmadSkill(
  selectedFile: string,
  workspace: string,
): Promise<BmadSkillPreviewResult> {
  if (path.basename(selectedFile) !== "SKILL.md")
    return {
      diagnostics: [
        {
          code: "BMAD_UNSUPPORTED_REVISION",
          source: "SKILL.md",
          message: localize("Select a BMAD skill's SKILL.md with bmod.toml alongside it."),
        },
      ],
    };
  try {
    const skill = await fs.realpath(path.dirname(selectedFile));
    const project = await fs.realpath(workspace);
    const metadata = await readProfile(skill);
    const { skill: module } = decode(
      await readCompanion(skill, "bmod.toml"),
      "bmod.toml",
      parseToml,
      moduleInfo,
    );
    const resources = instructionsResources(metadata.instructions);
    if (resources.length > 256)
      return invalid("SKILL.md", localize("Up to 256 resource references are supported."));
    const diagnostics: BmadDiagnostic[] = [];
    let sourceDirectory: string | undefined;
    if (resources.some(({ root }) => root === "skill")) {
      try {
        await inside(project, skill);
        sourceDirectory =
          path.relative(project, skill).replaceAll("\\", "/") || ".";
      } catch {
        diagnostics.push({
          code: "BMAD_RESOURCE_OUTSIDE_ROOT",
          source: "SKILL.md",
          message:
            localize("Place the skill package in the workspace so Flow can pass the path to its resources."),
        });
      }
    }
    for (const resource of resources) {
      const diagnostic = await checkResource(resource, { skill, project });
      if (diagnostic) diagnostics.push(diagnostic);
    }
    return {
      skill: {
        ...metadata,
        resources: [
          localize("Module: ") + module.bmod,
          ...new Set(resources.map(({ reference }) => reference)),
        ],
        ...(sourceDirectory && { sourceDirectory }),
      },
      diagnostics,
    };
  } catch (error) {
    return {
      diagnostics: [
        error instanceof PreviewError
          ? error.diagnostic
          : {
              code: "BMAD_INVALID_FORMAT",
              source: "SKILL.md",
              message: localize("Could not open the selected BMAD skill."),
            },
      ],
    };
  }
}
