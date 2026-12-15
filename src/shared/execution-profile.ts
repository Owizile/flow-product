import type { CodexModelOption, CodexModelOverride } from "./codex-models";

export function executionProfileIssue(
  profile: CodexModelOverride,
  models: readonly CodexModelOption[],
): string | undefined {
  const model = models.find(({ modelId }) => modelId === profile.modelId);
  if (!model)
    return `Модель «${profile.modelId}» недоступна. Выберите доступную модель или наследование.`;
  const effort = profile.reasoningEffort;
  if (effort && !model.efforts.includes(effort))
    return `Уровень рассуждений «${effort}» недоступен для этой модели. Выберите совместимый уровень или наследование.`;
}
