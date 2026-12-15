import { localize } from "../shared/localization";
import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import {
  BmadLibraryAgentSchema,
  type BmadLibraryAgent,
  type BmadPreviewResult,
} from "../shared/bmad-preview";
import { previewBmadAgent } from "./bmad-preview";
import {
  bmadConflictPreviews,
  createBmadRecord,
  hasSameBmadDefinition,
  serializeBmadImport,
} from "./bmad-import";
import { inside, type WorkspaceStore } from "./storage";

const directory = ".waterfall-flow/bmad-agents";
const revisedAgentSchema = z
  .object({
    agent: BmadLibraryAgentSchema,
    contentId: BmadLibraryAgentSchema.shape.id,
    packageId: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  })
  .strict();
type AgentRecord = Omit<z.infer<typeof revisedAgentSchema>, "packageId"> & {
  packageId?: string;
};

export class BmadAgentLibrary {
  private pending?: {
    requestId: string;
    selectedFile: string;
    id: string;
    packageId: string;
    existing: AgentRecord[];
  };

  constructor(private readonly store: WorkspaceStore) {}

  async list(): Promise<{ agents: BmadLibraryAgent[]; issue?: string }> {
    const { records, issue } = await this.records();
    return {
      agents: records.map(({ agent }) => agent),
      ...(issue && { issue }),
    };
  }

  private async records(): Promise<{ records: AgentRecord[]; issue?: string }> {
    let files;
    try {
      const folder = await inside(this.store.root, directory, false);
      files = await fs.readdir(folder, { withFileTypes: true });
    } catch (error) {
      return {
        records: [],
        ...((error as NodeJS.ErrnoException).code !== "ENOENT" && {
          issue: localize("Could not read the BMAD library."),
        }),
      };
    }
    const candidates = await Promise.all(
      files
        .filter(({ name }) => /^[a-f0-9]{64}\.json$/.test(name))
        .map((file) =>
          file.isFile()
            ? this.read(file.name).catch(() => undefined)
            : undefined,
        ),
    );
    const records = candidates
      .filter((record) => record !== undefined)
      .sort(
        ({ agent: a }, { agent: b }) =>
          a.name.localeCompare(b.name) || a.id.localeCompare(b.id),
      );
    const damaged = candidates.length - records.length;
    return {
      records,
      ...(damaged > 0 && {
        issue: localize("Damaged BMAD entries skipped: ") + damaged,
      }),
    };
  }

  private async read(name: string): Promise<AgentRecord> {
    const relative = path.join(directory, name);
    const file = await inside(this.store.root, relative);
    if (!(await fs.lstat(path.join(this.store.root, relative))).isFile())
      throw new Error(localize("The BMAD library entry must be a regular file."));
    const dataOnDisk: unknown = JSON.parse(await fs.readFile(file, "utf8"));
    const revised = revisedAgentSchema.safeParse(dataOnDisk);
    const agent = revised.success
      ? revised.data.agent
      : BmadLibraryAgentSchema.parse(dataOnDisk);
    const { id, ...data } = agent;
    const contentId = revised.success ? revised.data.contentId : id;
    if (name !== `${id}.json` || contentId !== agentId(data))
      throw new Error(localize("The BMAD library entry is damaged."));
    return revised.success ? revised.data : { agent, contentId };
  }

  async get(id: string): Promise<BmadLibraryAgent> {
    return (
      await this.read(`${BmadLibraryAgentSchema.shape.id.parse(id)}.json`)
    ).agent;
  }

  private async matching(packageId: string, agent: BmadLibraryAgent) {
    const { records } = await this.records();
    const identified = records.filter(
      (record) => record.packageId === packageId,
    );
    return identified.length
      ? identified
      : records.filter(
          (record) => !record.packageId && record.agent.name === agent.name,
        );
  }

  async preview(selectedFile: string) {
    this.pending = undefined;
    const preview = await previewBmadAgent(selectedFile, this.store.root);
    const requestId = randomUUID();
    const agent = libraryAgent(preview);
    const { packageId } = preview;
    if (agent && packageId) {
      const existing = await this.matching(packageId, agent);
      this.pending = {
        selectedFile,
        requestId,
        id: agent.id,
        packageId,
        existing,
      };
      const conflicts = bmadConflictPreviews(
        existing.map(({ agent }) => agent),
        agent,
      );
      if (conflicts) preview.conflicts = conflicts;
    }
    return { type: "bmadPreview" as const, preview, requestId };
  }

  cancel(requestId: string): void {
    if (this.pending?.requestId === requestId) this.pending = undefined;
  }

  async confirm(requestId: string, replaceId?: string) {
    const selection = this.pending;
    if (selection?.requestId !== requestId)
      throw new Error(localize("The preview is out of date. Select the BMAD agent again."));
    this.pending = undefined;
    const preview = await previewBmadAgent(
      selection.selectedFile,
      this.store.root,
    );
    const agent = libraryAgent(preview);
    if (
      !agent ||
      agent.id !== selection.id ||
      preview.packageId !== selection.packageId
    )
      return { changed: true as const, preview };
    const { packageId } = selection;
    return serializeBmadImport(
      path.resolve(this.store.root, directory),
      async () => {
        const existing = await this.matching(packageId, agent);
        const unchanged = existing.find(({ agent: item }) =>
          hasSameBmadDefinition(item, agent),
        );
        if (unchanged) {
          if (replaceId)
            throw new Error(localize("This version is already in the BMAD library."));
          if (!unchanged.packageId) {
            await this.store.atomic(
              path.join(directory, unchanged.agent.id + ".json"),
              {
                ...unchanged,
                packageId,
              },
            );
          }
          return { changed: false as const };
        }
        if (!isDeepStrictEqual(existing, selection.existing))
          throw new Error(
            localize("The BMAD library has changed. Open the preview again."),
          );
        if (existing.length || replaceId) {
          const target = existing.find(
            ({ agent: item }) => item.id === replaceId,
          )?.agent;
          if (!target)
            throw new Error(localize("Choose which BMAD agent entry to update."));
          await this.store.atomic(path.join(directory, target.id + ".json"), {
            agent: { ...agent, id: target.id },
            contentId: agent.id,
            packageId,
          });
        } else {
          const id = createHash("sha256")
            .update("agent:" + packageId)
            .digest("hex");
          await createBmadRecord(
            this.store,
            path.join(directory, id + ".json"),
            {
              agent: { ...agent, id },
              contentId: agent.id,
              packageId,
            },
          );
        }
        return { changed: false as const };
      },
    );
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
