import type { Memento } from "vscode";
import {
  CodexModelOverrideSchema,
  type CodexModelOverride,
} from "../shared/codex-models";

const key = "flow.executionProfile";
type WorkspaceState = Pick<Memento, "get" | "update">;

export function readWorkspaceExecutionProfile(
  state: Pick<Memento, "get">,
): CodexModelOverride | undefined {
  const parsed = CodexModelOverrideSchema.safeParse(state.get(key));
  return parsed.success ? parsed.data : undefined;
}

export async function writeWorkspaceExecutionProfile(
  state: WorkspaceState,
  profile?: CodexModelOverride,
): Promise<void> {
  const value = profile && CodexModelOverrideSchema.parse(profile);
  const previous = readWorkspaceExecutionProfile(state);
  try {
    await state.update(key, value);
  } catch (error) {
    // VS Code can update the in-memory Memento before the write is acknowledged.
    await Promise.resolve(state.update(key, previous)).catch(() => undefined);
    throw error;
  }
}
