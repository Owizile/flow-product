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

const BmadAgentSchema = z
  .object({
    name: z.string(),
    title: z.string(),
    role: z.string(),
    instructions: z.string(),
    resources: z.array(z.string()),
  })
  .strict();

export const BmadLibraryAgentSchema = BmadAgentSchema.extend({
  id: z.string().regex(/^[a-f0-9]{64}$/),
});

const BmadImportConflictSchema = z
  .object({
    id: BmadLibraryAgentSchema.shape.id,
    instructions: z.string(),
  })
  .strict();

export const BmadPreviewSchema = z
  .object({
    agent: BmadAgentSchema.optional(),
    packageId: z
      .string()
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
      .optional(),
    diagnostics: z.array(diagnostic),
    conflicts: z.array(BmadImportConflictSchema).optional(),
  })
  .strict();

const BmadSkillSchema = z
  .object({
    name: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
    description: z.string(),
    instructions: z.string(),
    resources: z.array(z.string()),
    sourceDirectory: z.string().optional(),
  })
  .strict();

export const BmadLibrarySkillSchema = BmadSkillSchema.extend({
  id: BmadLibraryAgentSchema.shape.id,
});

export const BmadSkillPreviewSchema = z
  .object({
    skill: BmadSkillSchema.optional(),
    diagnostics: z.array(diagnostic),
    conflicts: z.array(BmadImportConflictSchema).optional(),
  })
  .strict();

export const MAX_ASSIGNED_BMAD_SKILLS = 32;

export type BmadPreviewResult = z.infer<typeof BmadPreviewSchema>;
export type BmadDiagnostic = z.infer<typeof diagnostic>;
export type BmadLibraryAgent = z.infer<typeof BmadLibraryAgentSchema>;
export type BmadSkillPreviewResult = z.infer<typeof BmadSkillPreviewSchema>;
export type BmadLibrarySkill = z.infer<typeof BmadLibrarySkillSchema>;
