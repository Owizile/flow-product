import { localize } from "../shared/localization";
import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  BmadLibrarySkillSchema,
  type BmadLibrarySkill,
} from "../shared/bmad-preview";
import { previewBmadSkill } from "./bmad-preview";
import {
  bmadConflictPreviews,
  createBmadRecord,
  hasSameBmadDefinition,
  serializeBmadImport,
} from "./bmad-import";
import { inside, type WorkspaceStore } from "./storage";

const directory = ".waterfall-flow/bmad-skills";
const skillId = (name: string) =>
  createHash("sha256").update(name).digest("hex");

export class BmadSkillLibrary {
  private pending?: {
    requestId: string;
    selectedFile: string;
    contents: string;
    existing?: BmadLibrarySkill;
  };

  constructor(private readonly store: WorkspaceStore) {}

  async list(): Promise<{ skills: BmadLibrarySkill[]; issue?: string }> {
    try {
      const folder = await inside(this.store.root, directory, false);
      const files = await fs.readdir(folder, { withFileTypes: true });
      const candidates = files.filter(({ name }) =>
        /^[a-f0-9]{64}\.json$/.test(name),
      );
      const records = await Promise.all(
        candidates.map((file) =>
          this.get(file.name.slice(0, -5)).catch(() => undefined),
        ),
      );
      const skills = records
        .filter((record) => record !== undefined)
        .sort((a, b) => a.name.localeCompare(b.name));
      const damaged = candidates.length - skills.length;
      return {
        skills,
        ...(damaged > 0 && {
          issue: localize("Damaged BMAD skills skipped: ") + damaged,
        }),
      };
    } catch (error) {
      return {
        skills: [],
        ...((error as NodeJS.ErrnoException).code !== "ENOENT" && {
          issue: localize("Could not read the BMAD skills."),
        }),
      };
    }
  }

  async get(id: string): Promise<BmadLibrarySkill> {
    const relative = path.join(
      directory,
      BmadLibrarySkillSchema.shape.id.parse(id) + ".json",
    );
    const file = await inside(this.store.root, relative);
    if (!(await fs.lstat(path.join(this.store.root, relative))).isFile())
      throw new Error(localize("The BMAD skill entry must be a regular file."));
    const skill = BmadLibrarySkillSchema.parse(
      JSON.parse(await fs.readFile(file, "utf8")),
    );
    if (skill.id !== id || skillId(skill.name) !== id)
      throw new Error(localize("The BMAD skill entry is damaged."));
    return skill;
  }

  async preview(selectedFile: string) {
    this.pending = undefined;
    const preview = await previewBmadSkill(selectedFile, this.store.root);
    const requestId = randomUUID();
    if (preview.skill && preview.diagnostics.length === 0) {
      const skill = { ...preview.skill, id: skillId(preview.skill.name) };
      const existing = await this.existing(skill.id);
      this.pending = {
        selectedFile,
        requestId,
        contents: JSON.stringify(preview.skill),
        existing,
      };
      const conflicts = bmadConflictPreviews(existing ? [existing] : [], skill);
      if (conflicts) preview.conflicts = conflicts;
    }
    return { type: "bmadSkillPreview" as const, preview, requestId };
  }

  cancel(requestId: string): void {
    if (this.pending?.requestId === requestId) this.pending = undefined;
  }

  async confirm(requestId: string, replaceId?: string) {
    const selection = this.pending;
    if (selection?.requestId !== requestId)
      throw new Error(localize("The preview is out of date. Select the BMAD skill again."));
    this.pending = undefined;
    const preview = await previewBmadSkill(
      selection.selectedFile,
      this.store.root,
    );
    if (
      !preview.skill ||
      preview.diagnostics.length ||
      JSON.stringify(preview.skill) !== selection.contents
    )
      return { changed: true as const, preview };

    const skill = { ...preview.skill, id: skillId(preview.skill.name) };
    const relative = path.join(directory, skill.id + ".json");
    return serializeBmadImport(
      path.resolve(this.store.root, directory),
      async () => {
        const existing = await this.existing(skill.id);
        if (existing && hasSameBmadDefinition(existing, skill)) {
          if (replaceId)
            throw new Error(localize("This version is already in the BMAD library."));
          return { changed: false as const };
        }
        if (!isDeepStrictEqual(existing, selection.existing))
          throw new Error(
            localize("The BMAD library has changed. Open the preview again."),
          );
        if (existing || replaceId) {
          if (!existing || replaceId !== existing.id)
            throw new Error(
              localize("Confirm the update to the existing BMAD skill."),
            );
          await this.store.atomic(relative, skill);
        } else {
          await createBmadRecord(this.store, relative, skill);
        }
        return { changed: false as const };
      },
    );
  }

  private async existing(id: string): Promise<BmadLibrarySkill | undefined> {
    try {
      return await this.get(id);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      if (error instanceof Error)
        throw new Error(
          localize("The BMAD skill entry is damaged. The original entry was preserved."),
          { cause: error },
        );
      throw error;
    }
  }
}
