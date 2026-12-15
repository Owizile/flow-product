import { localize } from "./localization";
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
  ["none", localize("Off")],
  ["minimal", localize("Minimal")],
  ["low", localize("Low")],
  ["medium", localize("Medium")],
  ["high", localize("High")],
  ["xhigh", localize("Extra high")],
  ["max", localize("Max")],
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
  const effortLabel = effort ? (effortLabels.get(effort) ?? effort) : localize("Auto");
  const summary = modelLabel
    ? localize("{0} · Reasoning effort: {1}", modelLabel, effortLabel)
    : localize("Inherit Codex settings");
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
        aria-label={localize("Codex model for agent {0}: {1}", agent, summary)}
        aria-expanded={visible}
        aria-controls={visible ? panelId : undefined}
        disabled={disabled}
        onClick={() => {
          if (!visible) onOpen();
          setOpen(!visible);
        }}
      >
        <span className="card-model-name">{modelLabel ?? localize("Inherit")}</span>
        {modelLabel && <span className="card-model-effort">{effortLabel}</span>}
        <span aria-hidden="true">▾</span>
      </button>
      {visible && (
        <div
          id={panelId}
          className="card-model-popup"
          role="group"
          aria-label={localize("Model settings")}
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
      <label>{localize("Codex model")}<select
          className="toolbar-select"
          aria-label={localize("Codex model")}
          value={value?.modelId ?? ""}
          title={
            value
              ? (selected?.displayName ?? value.modelId)
              : localize("Inherit Codex settings")
          }
          disabled={disabled}
          onChange={({ target }) =>
            onChange(target.value ? { modelId: target.value } : undefined)
          }
        >
          <option value="">{localize("Inherit")}</option>
          {value && !selected && (
            <option value={value.modelId} disabled>
              {value.modelId}
              {ready ? localize(" (unavailable)") : ""}
            </option>
          )}
          {models.map(({ modelId, displayName }) => (
            <option key={modelId} value={modelId}>
              {displayName}
            </option>
          ))}
        </select>
      </label>
      {catalog === "loading" && <p role="status">{localize("Loading Codex models…")}</p>}
      {catalog && catalog !== "loading" && catalog.error && (
        <p className="error-text" role="status">
          {catalog.error}
        </p>
      )}
      {ready && !models.length && (
        <p role="status">{localize("Codex returned no available models.")}</p>
      )}
      {value && (effort || !!selected?.efforts.length) && (
        <label>{localize("Reasoning effort")}<select
            className="toolbar-select"
            aria-label={localize("Reasoning effort")}
            value={effort ?? ""}
            disabled={disabled}
            onChange={({ target }) =>
              onChange({
                modelId: value.modelId,
                reasoningEffort: target.value || undefined,
              })
            }
          >
            <option value="">{localize("Default")}</option>
            {effort && !selected?.efforts.includes(effort) && (
              <option value={effort} disabled>
                {effort}
                {ready ? localize(" (unsupported)") : ""}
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
