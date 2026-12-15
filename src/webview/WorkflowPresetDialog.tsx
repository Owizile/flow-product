import React, { useEffect, useRef, useState } from "react";
import type { WorkflowPreset } from "../shared/messages";
import "./workflow-preset-dialog.css";

type Props = {
  catalog?: { presets: WorkflowPreset[]; error?: string };
  replacesDraft: boolean;
  creating: boolean;
  disabled: boolean;
  onCreate: (presetId: string) => void;
  onRetry: () => void;
  onClose: () => void;
};

export function WorkflowPresetDialog({
  catalog,
  replacesDraft,
  creating,
  disabled,
  onCreate,
  onRetry,
  onClose,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const cancelReplacement = useRef<HTMLButtonElement>(null);
  const createButton = useRef<HTMLButtonElement>(null);
  const restoreCreateFocus = useRef(false);
  const [selectedId, setSelectedId] = useState<string>();
  const [confirmReplacement, setConfirmReplacement] = useState(false);
  const selected =
    catalog?.presets.find(({ id }) => id === selectedId) ?? catalog?.presets[0];
  const labels = new Map(
    selected?.graph.nodes.map(({ id, label }) => [id, label]),
  );
  const keepDraft = () => {
    restoreCreateFocus.current = true;
    setConfirmReplacement(false);
  };
  useEffect(() => {
    const opener = document.activeElement;
    const element = dialog.current!;
    element.showModal();
    return () => {
      element.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);
  useEffect(() => {
    if (confirmReplacement) cancelReplacement.current?.focus();
    else if (restoreCreateFocus.current) {
      restoreCreateFocus.current = false;
      createButton.current?.focus();
    }
  }, [confirmReplacement]);

  return (
    <dialog
      ref={dialog}
      className="settings-dialog workflow-preset-dialog"
      aria-labelledby="workflow-preset-heading"
      onCancel={(event) => {
        event.preventDefault();
        if (creating) return;
        if (confirmReplacement) keepDraft();
        else onClose();
      }}
    >
      <header className="settings-heading">
        <h2 id="workflow-preset-heading">Пресеты Custom</h2>
        <button type="button" disabled={creating} onClick={onClose}>
          Закрыть
        </button>
      </header>
      {!catalog ? (
        <p className="preset-message muted" role="status">
          Загрузка пресетов…
        </p>
      ) : catalog.error || !selected ? (
        <div className="preset-message">
          <p role={catalog.error ? "alert" : "status"}>
            {catalog.error ?? "Встроенные пресеты недоступны."}
          </p>
          <button type="button" onClick={onRetry}>
            Повторить
          </button>
        </div>
      ) : (
        <div className="preset-layout">
          <ul className="preset-list" aria-label="Доступные пресеты">
            {catalog.presets.map((preset) => (
              <li key={preset.id}>
                <button
                  type="button"
                  aria-label={preset.name}
                  aria-pressed={preset.id === selected.id}
                  disabled={creating || confirmReplacement}
                  onClick={() => setSelectedId(preset.id)}
                >
                  <strong>{preset.name}</strong>
                  <span>{preset.description}</span>
                </button>
              </li>
            ))}
          </ul>
          <section className="preset-preview" aria-label="Предпросмотр пресета">
            <h3>Предпросмотр</h3>
            <h4>Этапы</h4>
            <ul>
              {selected.graph.nodes.map((node) => (
                <li key={node.id}>
                  {node.label} · {node.type === "agent" ? node.role : "Навык"}
                </li>
              ))}
            </ul>
            <h4>Связи</h4>
            {selected.graph.edges.length ? (
              <ul>
                {selected.graph.edges.map((edge) => (
                  <li key={edge.id}>
                    {labels.get(edge.source)}{" "}
                    {edge.type === "depends-on" ? "→" : "· навык для ·"}{" "}
                    {labels.get(edge.target)}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted">Связей нет.</p>
            )}
            {confirmReplacement ? (
              <div className="preset-confirmation">
                <p role="alert">
                  В схеме Custom есть несохранённые изменения. Заменить черновик
                  копией пресета?
                </p>
                <div className="preset-actions">
                  <button
                    type="button"
                    ref={cancelReplacement}
                    onClick={keepDraft}
                  >
                    Отмена
                  </button>
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => {
                      setConfirmReplacement(false);
                      onCreate(selected.id);
                    }}
                  >
                    Заменить черновик
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                ref={createButton}
                disabled={creating || disabled}
                onClick={() =>
                  replacesDraft
                    ? setConfirmReplacement(true)
                    : onCreate(selected.id)
                }
              >
                {creating ? "Создание копии…" : "Создать копию"}
              </button>
            )}
          </section>
        </div>
      )}
    </dialog>
  );
}
