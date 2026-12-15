import React, { useId, useRef } from "react";
import type { CodexModelCatalog } from "./CodexModelSettings";

type Props = {
  modelId?: string;
  catalog: CodexModelCatalog;
  onChange: (modelId?: string) => void;
  onRetry: () => void;
  disabled?: boolean;
};

export function ExecutionModelField({
  modelId,
  catalog,
  onChange,
  onRetry,
  disabled,
}: Props) {
  const fieldId = useId();
  const helpId = useId();
  const select = useRef<HTMLSelectElement>(null);
  const error = catalog === "loading" ? undefined : catalog.error;
  const models = catalog === "loading" || error ? undefined : catalog.models;
  const missing =
    modelId !== undefined &&
    !models?.some((model) => model.modelId === modelId);
  const unavailable = missing && models !== undefined;
  let status: string | undefined;
  if (catalog === "loading") {
    status = "Загрузка моделей Codex…";
  } else if (error) {
    status = error;
  } else if (unavailable) {
    status = "Модель недоступна. Выберите доступную модель или наследование.";
  } else if (!models?.length) {
    status = "Codex не вернул доступных моделей.";
  }

  return (
    <>
      <label htmlFor={fieldId}>Модель</label>
      <select
        ref={select}
        id={fieldId}
        aria-describedby={helpId}
        aria-invalid={unavailable || undefined}
        value={modelId ?? ""}
        disabled={disabled}
        onChange={(event) => onChange(event.currentTarget.value || undefined)}
      >
        <option value="">Наследовать</option>
        {missing && (
          <option value={modelId} disabled>
            {modelId}
            {unavailable && " (недоступна)"}
          </option>
        )}
        {models?.map((model) => (
          <option key={model.modelId} value={model.modelId}>
            {model.displayName}
          </option>
        ))}
      </select>
      <div id={helpId}>
        {modelId && (
          <p className="muted">
            ID модели <code>{modelId}</code>
          </p>
        )}
        <div role="status">
          {status && (
            <p className={error || unavailable ? "error-text" : "muted"}>
              {status}
            </p>
          )}
        </div>
      </div>
      {error && (
        <button
          type="button"
          disabled={disabled}
          onClick={() => {
            select.current?.focus();
            onRetry();
          }}
        >
          Повторить
        </button>
      )}
    </>
  );
}
