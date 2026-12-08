import type { Memento } from "vscode";
import {
  normalizePanelPreferences,
  UiPreferencesSchema,
  type UiPreferences,
} from "../shared/messages";

const key = "flow.uiPreferences";
type WorkspaceState = Pick<Memento, "get" | "update">;

export async function readWorkspacePreferences(
  state: WorkspaceState,
): Promise<UiPreferences | undefined> {
  const parsed = UiPreferencesSchema.safeParse(state.get(key));
  if (!parsed.success) return undefined;

  const preferences = normalizePanelPreferences(parsed.data);
  if (
    !parsed.data.panels ||
    parsed.data.panelCollapsed ||
    parsed.data.focusCanvas ||
    parsed.data.layout?.sidePanels ||
    parsed.data.layout?.executionPosition
  ) {
    await state.update(key, preferences);
  }
  return preferences;
}

export function writeWorkspacePreferences(
  state: WorkspaceState,
  preferences: UiPreferences,
): Thenable<void> {
  return state.update(key, normalizePanelPreferences(preferences));
}
