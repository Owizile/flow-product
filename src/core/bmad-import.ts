import { localize } from "../shared/localization";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { inside, type WorkspaceStore } from "./storage";

type LibraryItem = { id: string; instructions: string };

export function hasSameBmadDefinition<T extends LibraryItem>(
  first: T,
  second: T,
): boolean {
  const { id: firstId, ...firstDefinition } = first;
  const { id: secondId, ...secondDefinition } = second;
  return isDeepStrictEqual(firstDefinition, secondDefinition);
}

export function bmadConflictPreviews<T extends LibraryItem>(
  existing: T[],
  incoming: T,
) {
  if (
    !existing.length ||
    existing.some((item) => hasSameBmadDefinition(item, incoming))
  )
    return undefined;
  return existing.map(({ id, instructions }) => ({ id, instructions }));
}

const pendingWrites = new Map<string, Promise<void>>();

export async function serializeBmadImport<T>(
  library: string,
  write: () => Promise<T>,
): Promise<T> {
  const previous = pendingWrites.get(library);
  let release!: () => void;
  const turn = new Promise<void>((resolve) => {
    release = resolve;
  });
  pendingWrites.set(library, turn);
  await previous;
  try {
    return await write();
  } finally {
    release();
    if (pendingWrites.get(library) === turn) pendingWrites.delete(library);
  }
}

export async function createBmadRecord(
  store: WorkspaceStore,
  relative: string,
  record: unknown,
): Promise<void> {
  const target = await inside(store.root, relative, false);
  const temporary = path.join(path.dirname(relative), randomUUID() + ".tmp");
  await store.atomic(temporary, record);
  const tempFile = await inside(store.root, temporary);
  try {
    await fs.link(tempFile, target);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST")
      throw new Error(
        localize("The BMAD entry already exists or is damaged. The original entry was preserved."),
      );
    throw error;
  } finally {
    await fs.unlink(tempFile);
  }
}
