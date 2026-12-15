import { localize } from "../shared/localization";
import { promises as fs } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { WorkspaceStore, inside } from "./storage";

const CharacterSchema = z
  .object({ path: z.string(), name: z.string().min(1) })
  .strict();
const CatalogSchema = z
  .object({ schemaVersion: z.literal(1), characters: z.array(CharacterSchema) })
  .strict();
export type Character = z.infer<typeof CharacterSchema>;
function extension(data: Buffer): "png" | "webp" {
  if (data.length > 2 * 1024 * 1024)
    throw new Error(localize("The maximum icon size is 2 MB."));
  if (
    data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  )
    return "png";
  if (
    data.toString("ascii", 0, 4) === "RIFF" &&
    data.toString("ascii", 8, 12) === "WEBP"
  )
    return "webp";
  throw new Error(localize("A PNG or WebP file is required."));
}
export class CharacterRepository {
  constructor(readonly store: WorkspaceStore) {}
  async list(): Promise<Character[]> {
    const root = this.store.root;
    const metadata = await fs
      .readFile(
        await inside(root, ".waterfall-flow/characters.json", false),
        "utf8",
      )
      .catch((e: any) => {
        if (e.code === "ENOENT") return undefined;
        throw e;
      });
    const saved = metadata
      ? CatalogSchema.parse(JSON.parse(metadata)).characters
      : [];
    const directory = await inside(root, ".waterfall-flow/assets", false);
    const files = await fs.readdir(directory).catch((e: any) => {
      if (e.code === "ENOENT") return [];
      throw e;
    });
    const result: Character[] = [];
    for (const file of files.filter((f) =>
      /^[A-Za-z0-9_-]+\.(png|webp)$/.test(f),
    )) {
      const relative = `.waterfall-flow/assets/${file}`;
      try {
        const real = await inside(root, relative);
        if (
          path.dirname(real) !== (await inside(root, ".waterfall-flow/assets"))
        )
          continue;
        if ((await fs.stat(real)).size > 2 * 1024 * 1024) continue;
        extension(await fs.readFile(real));
        result.push({
          path: relative,
          name: saved.find((c) => c.path === relative)?.name || file,
        });
      } catch {
        /* Missing/invalid legacy images are excluded from the gallery. */
      }
    }
    return result;
  }
  async import(file: string): Promise<Character> {
    const data = await fs.readFile(file);
    const ext = extension(data);
    const catalog = await this.list();
    const character = {
      path: `.waterfall-flow/assets/${randomUUID()}.${ext}`,
      name: path.basename(file),
    };
    const target = await inside(this.store.root, character.path, false);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, data, { flag: "wx" });
    await this.store.atomic(".waterfall-flow/characters.json", {
      schemaVersion: 1,
      characters: [...catalog, character],
    });
    return character;
  }
}
