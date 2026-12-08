import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import {
  BmadLibrarySkillSchema,
  type BmadLibrarySkill,
} from "../shared/bmad-preview";
import { previewBmadSkill } from "./bmad-preview";
import { inside, type WorkspaceStore } from "./storage";

const directory = ".waterfall-flow/bmad-skills";
const skillId = (name: string) =>
  createHash("sha256").update(name).digest("hex");

export class BmadSkillLibrary {
  private pending?: {
    requestId: string;
    selectedFile: string;
    contents: string;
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
          issue: "Повреждённых навыков BMAD пропущено: " + damaged,
        }),
      };
    } catch (error) {
      return {
        skills: [],
        ...((error as NodeJS.ErrnoException).code !== "ENOENT" && {
          issue: "Не удалось прочитать навыки BMAD.",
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
      throw new Error("Запись навыка BMAD должна быть обычным файлом.");
    const skill = BmadLibrarySkillSchema.parse(
      JSON.parse(await fs.readFile(file, "utf8")),
    );
    if (skill.id !== id || skillId(skill.name) !== id)
      throw new Error("Запись навыка BMAD повреждена.");
    return skill;
  }

  async preview(selectedFile: string) {
    this.pending = undefined;
    const preview = await previewBmadSkill(selectedFile, this.store.root);
    const requestId = randomUUID();
    if (preview.skill && preview.diagnostics.length === 0)
      this.pending = {
        selectedFile,
        requestId,
        contents: JSON.stringify(preview.skill),
      };
    return { type: "bmadSkillPreview" as const, preview, requestId };
  }

  cancel(requestId: string): void {
    if (this.pending?.requestId === requestId) this.pending = undefined;
  }

  async confirm(requestId: string) {
    const selection = this.pending;
    if (selection?.requestId !== requestId)
      throw new Error("Предпросмотр устарел. Выберите навык BMAD ещё раз.");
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
    const file = await inside(this.store.root, relative, false);
    const temp = path.join(directory, randomUUID() + ".tmp");
    await this.store.atomic(temp, skill);
    const tempFile = await inside(this.store.root, temp);
    try {
      await fs.link(tempFile, file);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      const { id, ...existing } = await this.get(skill.id).catch(() => {
        throw new Error(
          "Запись навыка BMAD повреждена. Исходная запись сохранена.",
        );
      });
      if (JSON.stringify(existing) !== selection.contents)
        throw new Error(
          `Навык BMAD «${skill.name}» уже импортирован с другими инструкциями. Исходная запись сохранена.`,
        );
    } finally {
      await fs.unlink(tempFile);
    }
    return { changed: false as const };
  }
}
