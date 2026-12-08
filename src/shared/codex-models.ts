import { z } from "zod";

/** Leave modelProvider unset so Codex uses its configured provider. */
export const CODEX_DEFAULT_PROVIDER = "codex-default";
export const CodexModelIdSchema = z.string().trim().min(1).max(200);
export const CodexEffortSchema = z.string().trim().min(1).max(50);

export const CodexModelOverrideSchema = z
  .object({
    modelId: CodexModelIdSchema,
    reasoningEffort: CodexEffortSchema.optional(),
  })
  .strict();
export type CodexModelOverride = z.infer<typeof CodexModelOverrideSchema>;

export const CodexModelOptionSchema = z.object({
  modelId: CodexModelIdSchema,
  displayName: z.string().min(1),
  efforts: z.array(CodexEffortSchema),
});
export type CodexModelOption = z.infer<typeof CodexModelOptionSchema>;
