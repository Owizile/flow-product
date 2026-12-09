import React, { useEffect, useId, useRef, useState } from "react";
import type {
  CodexModelOption,
  CodexModelOverride,
} from "../shared/codex-models";
import "./codex-model-picker.css";

export type CodexModelCatalog =
  | "loading"
  | { models: CodexModelOption[]; error?: string };

type ModelSettingsProps = {
  value?: CodexModelOverride;
  catalog?: CodexModelCatalog;
  disabled: boolean;
  onChange: (override?: CodexModelOverride) => void;
};

const effortLabels = new Map([
  ["none", "Выкл."],
  ["minimal", "Мин."],
  ["low", "Низкий"],
  ["medium", "Средний"],
  ["high", "Высокий"],
  ["xhigh", "Очень высокий"],
  ["max", "Макс."],
]);

export function CodexModelPicker({
  agent,
  onOpen,
  ...settings
}: ModelSettingsProps & { agent: string; onOpen: () => void }) {
  const { catalog, disabled, value } = settings;
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const visible = open && !disabled;
  const model =
    catalog && catalog !== "loading"
      ? catalog.models.find(({ modelId }) => modelId === value?.modelId)
      : undefined;
  const modelLabel = model?.displayName ?? value?.modelId;
  const effort = value?.reasoningEffort;
  const effortLabel = effort ? (effortLabels.get(effort) ?? effort) : "Авто";
  const summary = modelLabel
    ? `${modelLabel} · Уровень рассуждений: ${effortLabel}`
    : "Наследовать настройки Codex";
  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);
  useEffect(() => {
    if (!visible) return;
    root.current?.querySelector("select")?.focus();
    const dismiss = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [visible]);

  return (
    <div
      ref={root}
      className="card-model-picker nodrag nopan nowheel"
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Escape" && visible) {
          setOpen(false);
          trigger.current?.focus();
        }
      }}
    >
      <button
        ref={trigger}
        type="button"
        className="card-model-trigger"
        title={summary}
        aria-label={`Модель Codex агента ${agent}: ${summary}`}
        aria-expanded={visible}
        aria-controls={visible ? panelId : undefined}
        disabled={disabled}
        onClick={() => {
          if (!visible) onOpen();
          setOpen(!visible);
        }}
      >
        <span className="card-model-name">{modelLabel ?? "Наследовать"}</span>
        {modelLabel && <span className="card-model-effort">{effortLabel}</span>}
        <span aria-hidden="true">▾</span>
      </button>
      {visible && (
        <div
          id={panelId}
          className="card-model-popup"
          role="group"
          aria-label="Настройки модели"
        >
          <CodexModelSettings {...settings} />
        </div>
      )}
    </div>
  );
}

function CodexModelSettings({
  value,
  catalog,
  disabled,
  onChange,
}: ModelSettingsProps) {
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
          className="toolbar-select"
          aria-label="Модель Codex"
          value={value?.modelId ?? ""}
          title={
            value
              ? (selected?.displayName ?? value.modelId)
              : "Наследовать настройки Codex"
          }
          disabled={disabled}
          onChange={({ target }) =>
            onChange(target.value ? { modelId: target.value } : undefined)
          }
        >
          <option value="">Наследовать</option>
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
      {catalog === "loading" && <p role="status">Загрузка моделей Codex…</p>}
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
            className="toolbar-select"
            aria-label="Уровень рассуждений"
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
