import { localize } from "../shared/localization";
import { z } from "zod";
import {
  CodexEffortSchema,
  CodexModelIdSchema,
  type CodexModelOption,
} from "../shared/codex-models";
import type { RpcClient } from "./rpc";

const pageSchema = z.object({
  data: z.array(
    z.object({
      model: CodexModelIdSchema,
      displayName: z.string().min(1),
      supportedReasoningEfforts: z
        .array(z.object({ reasoningEffort: CodexEffortSchema }))
        .default([]),
    }),
  ),
  nextCursor: z.string().nullish(),
});

export async function readCodexModels(
  rpc: RpcClient,
): Promise<CodexModelOption[]> {
  const entries = new Map<string, CodexModelOption>();
  const seen = new Set<string>();
  let cursor: string | null | undefined;
  do {
    const page = pageSchema.parse(
      await rpc.request(
        "model/list",
        { limit: 50, cursor, includeHidden: false },
        10000,
      ),
    );
    for (const { model, displayName, supportedReasoningEfforts } of page.data) {
      entries.set(model, {
        modelId: model,
        displayName,
        efforts: [
          ...new Set(
            supportedReasoningEfforts.map((item) => item.reasoningEffort),
          ),
        ],
      });
    }
    cursor = page.nextCursor;
    if (cursor && seen.has(cursor))
      throw new Error(localize("Codex returned a repeated model list cursor."));
    if (cursor) seen.add(cursor);
  } while (cursor);
  return [...entries.values()];
}
