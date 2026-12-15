import { localize } from "./localization";
import type { CodexModelOption, CodexModelOverride } from "./codex-models";

export function executionProfileIssue(
  profile: CodexModelOverride,
  models: readonly CodexModelOption[],
): string | undefined {
  const model = models.find(({ modelId }) => modelId === profile.modelId);
  if (!model)
    return localize("Model “{0}” is no longer available. Choose an available model or inherit the defaults.", profile.modelId);
  const effort = profile.reasoningEffort;
  if (effort && !model.efforts.includes(effort))
    return localize("Reasoning effort “{0}” is unavailable for this model. Choose a compatible effort or inherit the defaults.", effort);
}
