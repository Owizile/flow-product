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

  async list(): Promise<BmadLibraryAgent[]> {
    const folder = await inside(this.store.root, directory, false);
    const files = await fs
      .readdir(folder, { withFileTypes: true })
      .catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return [];
        throw error;
      });
    const agents = await Promise.all(
      files
        .filter(
          (file) => file.isFile() && /^[a-f0-9]{64}\.json$/.test(file.name),
        )
        .map(async ({ name }) => {
          const file = await inside(
            this.store.root,
            path.join(directory, name),
          );
          const agent = BmadLibraryAgentSchema.parse(
            JSON.parse(await fs.readFile(file, "utf8")),
          );
          if (name !== `${agent.id}.json`)
            throw new Error("Запись библиотеки BMAD повреждена.");
          return agent;
        }),
    );
    return agents.sort(
      (a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id),
    );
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
    await this.store.atomic(path.join(directory, `${agent.id}.json`), agent);
    return { changed: false as const };
  }
}

function libraryAgent(
  preview: BmadPreviewResult,
): BmadLibraryAgent | undefined {
  if (!preview.agent || preview.diagnostics.length) return undefined;
  const id = createHash("sha256")
    .update(JSON.stringify(preview.agent))
    .digest("hex");
  return { ...preview.agent, id };
}
