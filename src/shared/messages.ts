import { z } from "zod";
import { LanguagePreferenceSchema } from "./localization";
import { WorkflowSchema, RunSchema, FlowEventSchema } from "./model";
import { UiFontFamilySchema, UiFontSizeSchema } from "./typography";
import {
  normalizeWorkspaceLayout,
  WorkspaceLayoutSchema,
} from "./workspace-layout";
import { GraphSkillNodeSchema, WorkflowGraphSchema } from "./workflow-graph";
import {
  CodexModelOptionSchema,
  CodexModelOverrideSchema,
} from "./codex-models";
import {
  BmadLibraryAgentSchema,
  BmadLibrarySkillSchema,
  BmadPreviewSchema,
  BmadSkillPreviewSchema,
} from "./bmad-preview";
const plain = <T extends string>(type: T) =>
  z.object({ type: z.literal(type) }).strict();
const withWorkflow = <T extends string>(type: T) =>
  z.object({ type: z.literal(type), workflow: WorkflowSchema }).strict();
const EditorCharacterSchema = z
  .object({ path: z.string(), name: z.string(), url: z.string() })
  .strict();
export type EditorCharacter = z.infer<typeof EditorCharacterSchema>;
const WorkflowPresetSchema = z
  .object({
    id: WorkflowGraphSchema.shape.id,
    name: WorkflowGraphSchema.shape.name,
    description: z.string().min(1),
    graph: WorkflowGraphSchema,
  })
  .strict();
export type WorkflowPreset = z.infer<typeof WorkflowPresetSchema>;
export const EditorSessionSchema = z
  .object({
    mode: z.enum(["custom", "waterfall"]),
    custom: z
      .object({ graph: WorkflowGraphSchema, dirty: z.boolean() })
      .strict()
      .optional(),
  })
  .strict();
export type EditorSession = z.infer<typeof EditorSessionSchema>;
export const DEFAULT_PANEL_VISIBILITY = Object.freeze({
  library: true,
  inspector: true,
  brief: true,
  execution: true,
});
export const UiPanelVisibilitySchema = z
  .object({
    library: z.boolean().default(true),
    inspector: z.boolean().default(true),
    brief: z.boolean().default(true),
    execution: z.boolean().default(true),
  })
  .strict();
export const UiPreferencesSchema = z
  .object({
    size: z.enum(["compact", "comfortable", "large"]).default("comfortable"),
    fontFamily: UiFontFamilySchema.optional(),
    fontSize: UiFontSizeSchema.optional(),
    compactHeader: z.boolean().optional(),
    panelCollapsed: z.boolean().default(false),
    focusCanvas: z.boolean().default(false),
    panels: UiPanelVisibilitySchema.optional(),
    layout: WorkspaceLayoutSchema.optional(),
  })
  .strict();
export type UiPreferences = z.infer<typeof UiPreferencesSchema>;
// Legacy flags are read only to migrate existing workspaces to individual visibility.
export function normalizePanelPreferences(
  preferences: UiPreferences,
): UiPreferences {
  return {
    ...preferences,
    ...(preferences.layout && {
      layout: normalizeWorkspaceLayout(preferences.layout),
    }),
    panels: preferences.panels ?? {
      library: !preferences.focusCanvas,
      inspector: !preferences.focusCanvas,
      brief: !preferences.focusCanvas,
      execution: !preferences.panelCollapsed,
    },
    focusCanvas: false,
    panelCollapsed: false,
  };
}

export const MessageSchema = z.discriminatedUnion("type", [
  z
    .object({
      type: z.literal("preferences"),
      preferences: UiPreferencesSchema,
    })
    .strict(),
  plain("ready"),
  z
    .object({ type: z.literal("setLanguage"), language: LanguagePreferenceSchema })
    .strict(),
  z
    .object({ type: z.literal("editorSession"), session: EditorSessionSchema })
    .strict(),
  plain("listCodexModels"),
  plain("listWorkflowPresets"),
  z
    .object({
      type: z.literal("createFromWorkflowPreset"),
      presetId: WorkflowPresetSchema.shape.id,
    })
    .strict(),
  z
    .object({
      type: z.literal("saveExecutionProfile"),
      requestId: z.string().uuid(),
      profile: CodexModelOverrideSchema.nullable(),
    })
    .strict(),
  z
    .object({
      type: z.literal("new"),
      template: z.literal("Custom").optional(),
    })
    .strict(),
  plain("open"),
  plain("import"),
  plain("importBmadAgent"),
  plain("importBmadSkill"),
  z
    .object({
      type: z.literal("confirmBmadImport"),
      requestId: z.string().uuid(),
      replaceId: BmadLibraryAgentSchema.shape.id.optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("cancelBmadImport"),
      requestId: z.string().uuid(),
    })
    .strict(),
  z
    .object({
      type: z.literal("confirmBmadSkillImport"),
      requestId: z.string().uuid(),
      replaceId: BmadLibrarySkillSchema.shape.id.optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("cancelBmadSkillImport"),
      requestId: z.string().uuid(),
    })
    .strict(),
  plain("stop"),
  plain("history"),
  withWorkflow("draft"),
  withWorkflow("sampleSkill"),
  withWorkflow("save"),
  z
    .object({ type: z.literal("saveGraph"), graph: WorkflowGraphSchema })
    .strict(),
  withWorkflow("duplicate"),
  withWorkflow("export"),
  z
    .object({ type: z.literal("exportGraph"), graph: WorkflowGraphSchema })
    .strict(),
  withWorkflow("play"),
  z
    .object({ type: z.literal("playGraph"), graph: WorkflowGraphSchema })
    .strict(),
  z
    .object({
      type: z.literal("startFrom"),
      workflow: WorkflowSchema,
      stageId: z.string().min(1),
      runId: z.string().optional(),
    })
    .strict(),
  withWorkflow("skill"),
  z
    .object({ type: z.literal("pickGraphSkill"), requestId: z.string().uuid() })
    .strict(),
  z
    .object({
      type: z.literal("pickGraphCharacter"),
      requestId: z.string().uuid(),
    })
    .strict(),
  z
    .object({
      type: z.literal("icon"),
      workflow: WorkflowSchema,
      nodeId: z.string(),
    })
    .strict(),
  z
    .object({
      type: z.literal("preview"),
      workflow: WorkflowSchema,
      nodeId: z.string(),
    })
    .strict(),
  z
    .object({
      type: z.literal("retry"),
      runId: z.string(),
      stageId: z.string(),
    })
    .strict(),
  z.object({ type: z.literal("selectRun"), runId: z.string() }).strict(),
  z.object({ type: z.literal("artifact"), path: z.string().min(1) }).strict(),
]);
export type WebviewMessage = z.infer<typeof MessageSchema>;
const ToolSupportSchema = z.discriminatedUnion("supported", [
  z.object({ supported: z.literal(true) }),
  z.object({ supported: z.literal(false), reason: z.string() }),
]);
const RuntimeToolSchema = z.object({
  label: z.string(),
  capabilities: z.object({
    modelSelection: ToolSupportSchema,
    reasoningEffort: ToolSupportSchema,
    events: ToolSupportSchema,
    cancellation: ToolSupportSchema,
    delegation: ToolSupportSchema,
  }),
});
export type RuntimeTool = z.infer<typeof RuntimeToolSchema>;
export const HostStateSchema = z
  .object({
    type: z.literal("state"),
    workflow: WorkflowSchema,
    run: RunSchema.optional(),
    events: z.array(FlowEventSchema),
    active: z.boolean(),
    waterfallOpened: z.literal(true).optional(),
    editorSession: EditorSessionSchema.optional(),
    history: z.array(RunSchema),
    icons: z.record(z.string()),
    characters: z.array(EditorCharacterSchema).default([]),
    reduceMotion: z.boolean(),
    bmadAgents: z.array(BmadLibraryAgentSchema).default([]),
    bmadLibraryIssue: z.string().optional(),
    bmadSkills: z.array(BmadLibrarySkillSchema).default([]),
    bmadSkillLibraryIssue: z.string().optional(),
    preferences: UiPreferencesSchema.optional(),
    tool: RuntimeToolSchema.optional(),
    executionProfile: CodexModelOverrideSchema.optional(),
  })
  .strict();
export const HostMessageSchema = z.discriminatedUnion("type", [
  HostStateSchema,
  z
    .object({
      type: z.literal("languagePreference"),
      language: LanguagePreferenceSchema,
      error: z.string().optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("codexModels"),
      models: z.array(CodexModelOptionSchema),
      error: z.string().optional(),
    })
    .strict(),
  z
    .object({ type: z.literal("history"), history: z.array(RunSchema) })
    .strict(),
  z
    .object({
      type: z.literal("executionProfileSaved"),
      requestId: z.string().uuid(),
      profile: CodexModelOverrideSchema.nullable(),
    })
    .strict(),
  z
    .object({
      type: z.literal("executionProfileSaveError"),
      requestId: z.string().uuid(),
      message: z.string(),
    })
    .strict(),
  z.object({ type: z.literal("error"), message: z.string() }).strict(),
  z
    .object({
      type: z.literal("workflowPresets"),
      presets: z.array(WorkflowPresetSchema),
      error: z.string().optional(),
      open: z.literal(true).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("graphSkill"),
      requestId: z.string().uuid(),
      node: GraphSkillNodeSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal("graphCharacter"),
      requestId: z.string().uuid(),
      character: EditorCharacterSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal("graphPreview"),
      graph: WorkflowGraphSchema,
      saved: z.literal(true).optional(),
    })
    .strict(),
  z
    .object({ type: z.literal("graphSaved"), graph: WorkflowGraphSchema })
    .strict(),
  z
    .object({
      type: z.literal("graphPreviewError"),
      diagnostics: z.array(z.string()).min(1),
    })
    .strict(),
  z
    .object({
      type: z.literal("bmadPreview"),
      preview: BmadPreviewSchema,
      requestId: z.string().uuid().optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("bmadSkillPreview"),
      preview: BmadSkillPreviewSchema,
      requestId: z.string().uuid().optional(),
    })
    .strict(),
]);
