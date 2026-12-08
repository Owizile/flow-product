import React from "react";
import type {
  CodexModelOption,
  CodexModelOverride,
} from "../shared/codex-models";

export type CodexModelCatalog =
  | "loading"
  | { models: CodexModelOption[]; error?: string };

export function CodexModelSettings({
  value,
  catalog,
  disabled,
  onLoad,
  onChange,
}: {
  value?: CodexModelOverride;
  catalog?: CodexModelCatalog;
  disabled: boolean;
  onLoad: () => void;
  onChange: (override?: CodexModelOverride) => void;
}) {
  const ready =
    catalog !== undefined && catalog !== "loading" && !catalog.error;
  const models = ready ? catalog.models : [];
  const selected = models.find(({ modelId }) => modelId === value?.modelId);
  const effort = value?.reasoningEffort;
  return (
    <>
      <label>
        Модель Codex
        <select
          value={value?.modelId ?? ""}
          disabled={disabled}
          onChange={({ target }) =>
            onChange(target.value ? { modelId: target.value } : undefined)
          }
        >
          <option value="">Наследовать настройки Codex</option>
          {value && !selected && (
            <option value={value.modelId} disabled>
              {value.modelId}
              {ready ? " (недоступна)" : ""}
            </option>
          )}
          {models.map(({ modelId, displayName }) => (
            <option key={modelId} value={modelId}>
              {displayName}
            </option>
          ))}
        </select>
      </label>
      <button
        type="button"
        onClick={onLoad}
        disabled={disabled || catalog === "loading"}
      >
        {catalog === "loading"
          ? "Загрузка моделей…"
          : ready
            ? "Обновить список моделей"
            : "Загрузить модели"}
      </button>
      {catalog && catalog !== "loading" && catalog.error && (
        <p className="error-text" role="status">
          {catalog.error}
        </p>
      )}
      {ready && !models.length && (
        <p role="status">Codex не вернул доступных моделей.</p>
      )}
      {value && (effort || !!selected?.efforts.length) && (
        <label>
          Уровень рассуждений
          <select
            value={effort ?? ""}
            disabled={disabled}
            onChange={({ target }) =>
              onChange({
                modelId: value.modelId,
                reasoningEffort: target.value || undefined,
              })
            }
          >
            <option value="">По умолчанию</option>
            {effort && !selected?.efforts.includes(effort) && (
              <option value={effort} disabled>
                {effort}
                {ready ? " (недоступен)" : ""}
              </option>
            )}
            {selected?.efforts.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
        </label>
      )}
    </>
  );
}
