import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import {
  BmadLibraryAgentSchema,
  type BmadLibraryAgent,
  type BmadPreviewResult,
} from "../shared/bmad-preview";
import { previewBmadAgent } from "./bmad-preview";
import { inside, type WorkspaceStore } from "./storage";

const directory = ".waterfall-flow/bmad-agents";

export class BmadAgentLibrary {
  private pending?: { requestId: string; selectedFile: string; id: string };

  constructor(private readonly store: WorkspaceStore) {}

  async list(): Promise<{ agents: BmadLibraryAgent[]; issue?: string }> {
    let files;
    try {
      const folder = await inside(this.store.root, directory, false);
      files = await fs.readdir(folder, { withFileTypes: true });
    } catch (error) {
      return {
        agents: [],
        ...((error as NodeJS.ErrnoException).code !== "ENOENT" && {
          issue: "Не удалось прочитать библиотеку BMAD.",
        }),
      };
    }
    const records = await Promise.all(
      files
        .filter(({ name }) => /^[a-f0-9]{64}\.json$/.test(name))
        .map((file) =>
          file.isFile()
            ? this.read(file.name).catch(() => undefined)
            : undefined,
        ),
    );
    const agents = records
      .filter((agent) => agent !== undefined)
      .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
    const damaged = records.length - agents.length;
    return {
      agents,
      ...(damaged > 0 && {
        issue: "Повреждённых записей BMAD пропущено: " + damaged,
      }),
    };
  }

  private async read(name: string): Promise<BmadLibraryAgent> {
    const relative = path.join(directory, name);
    const file = await inside(this.store.root, relative);
    if (!(await fs.lstat(path.join(this.store.root, relative))).isFile())
      throw new Error("Запись библиотеки BMAD должна быть обычным файлом.");
    const agent = BmadLibraryAgentSchema.parse(
      JSON.parse(await fs.readFile(file, "utf8")),
    );
    const { id, ...data } = agent;
    if (name !== `${id}.json` || id !== agentId(data))
      throw new Error("Запись библиотеки BMAD повреждена.");
    return agent;
  }

  async get(id: string): Promise<BmadLibraryAgent> {
    return this.read(`${BmadLibraryAgentSchema.shape.id.parse(id)}.json`);
  }

  async preview(selectedFile: string) {
    this.pending = undefined;
    const preview = await previewBmadAgent(selectedFile, this.store.root);
    const requestId = randomUUID();
    const agent = libraryAgent(preview);
    if (agent) this.pending = { selectedFile, requestId, id: agent.id };
    return { type: "bmadPreview" as const, preview, requestId };
  }

  cancel(requestId: string): void {
    if (this.pending?.requestId === requestId) this.pending = undefined;
  }

  async confirm(requestId: string) {
    const selection = this.pending;
    if (selection?.requestId !== requestId)
      throw new Error("Предпросмотр устарел. Выберите агента BMAD ещё раз.");
    this.pending = undefined;
    const preview = await previewBmadAgent(
      selection.selectedFile,
      this.store.root,
    );
    const agent = libraryAgent(preview);
    if (!agent || agent.id !== selection.id)
      return { changed: true as const, preview };
    const name = `${agent.id}.json`;
    const relative = path.join(directory, name);
    await inside(this.store.root, relative, false);
    const existing = await fs
      .lstat(path.join(this.store.root, relative))
      .catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return undefined;
        throw error;
      });
    if (existing) {
      try {
        if (!existing.isFile()) throw new Error("Запись не является файлом.");
        await this.read(name);
      } catch {
        throw new Error(
          "Запись агента в библиотеке BMAD повреждена. Исходная запись сохранена.",
        );
      }
    } else await this.store.atomic(relative, agent);
    return { changed: false as const };
  }
}

function libraryAgent(
  preview: BmadPreviewResult,
): BmadLibraryAgent | undefined {
  if (!preview.agent || preview.diagnostics.length) return undefined;
  return { ...preview.agent, id: agentId(preview.agent) };
}

function agentId(agent: NonNullable<BmadPreviewResult["agent"]>): string {
  return createHash("sha256").update(JSON.stringify(agent)).digest("hex");
}
