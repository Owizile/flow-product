import { z } from "zod";

export const WORKSPACE_LAYOUT_DIMENSIONS = {
  libraryWidth: { min: 160, max: 420, initial: 220 },
  inspectorWidth: { min: 170, max: 420, initial: 255 },
  executionHeight: { min: 130, max: 420, initial: 210 },
  briefHeight: { min: 36, max: 160, initial: 46 },
} as const;

function dimension(key: keyof typeof WORKSPACE_LAYOUT_DIMENSIONS) {
  const { min, max } = WORKSPACE_LAYOUT_DIMENSIONS[key];
  return z.number().int().min(min).max(max).optional();
}

export const WorkspaceLayoutSchema = z
  .object({
    sidePanels: z.literal("swapped").optional(),
    executionPosition: z.literal("top").optional(),
    libraryWidth: dimension("libraryWidth"),
    inspectorWidth: dimension("inspectorWidth"),
    executionHeight: dimension("executionHeight"),
    briefHeight: dimension("briefHeight"),
  })
  .strict();

export type WorkspaceLayout = z.infer<typeof WorkspaceLayoutSchema>;

export function normalizeWorkspaceLayout(layout: WorkspaceLayout) {
  const { sidePanels, executionPosition, ...dimensions } = layout;
  return Object.values(dimensions).some((value) => value !== undefined)
    ? dimensions
    : undefined;
}
