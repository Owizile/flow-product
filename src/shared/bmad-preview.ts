import { z } from "zod";

const diagnostic = z
  .object({
    code: z.enum([
      "BMAD_UNSUPPORTED_REVISION",
      "BMAD_INVALID_FORMAT",
      "BMAD_MISSING_RESOURCE",
      "BMAD_UNRESOLVED_CONTEXT",
      "BMAD_RESOURCE_OUTSIDE_ROOT",
      "BMAD_RESOURCE_NOT_ALLOWED",
    ]),
    source: z.string(),
    message: z.string(),
  })
  .strict();

export const BmadPreviewSchema = z
  .object({
    agent: z
      .object({
        name: z.string(),
        title: z.string(),
        role: z.string(),
        instructions: z.string(),
        resources: z.array(z.string()),
      })
      .strict()
      .optional(),
    diagnostics: z.array(diagnostic),
  })
  .strict();

export type BmadPreviewResult = z.infer<typeof BmadPreviewSchema>;
export type BmadDiagnostic = z.infer<typeof diagnostic>;
