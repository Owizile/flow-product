import React, { useEffect, useRef } from "react";
import type {
  BmadPreviewResult,
  BmadSkillPreviewResult,
} from "../shared/bmad-preview";
import "./bmad-preview.css";

export function BmadPreviewDialog(
  props: {
    onClose: () => void;
    onImport?: () => void;
  } & (
    | { kind: "agent"; preview: BmadPreviewResult }
    | { kind: "skill"; preview: BmadSkillPreviewResult }
  ),
) {
  const { onClose, onImport } = props;
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const opener = document.activeElement;
    const element = dialog.current!;
    element.showModal();
    return () => {
      element.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);
  const agent = props.kind === "agent" ? props.preview.agent : undefined;
  const skill = props.kind === "skill" ? props.preview.skill : undefined;
  const item = agent ?? skill;
  const { diagnostics } = props.preview;
  return (
    <dialog
      ref={dialog}
      className="bmad-preview"
      aria-labelledby="bmad-preview-heading"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <header>
        <h2 id="bmad-preview-heading">
          {props.kind === "agent"
            ? "Предпросмотр агента BMAD"
            : "Предпросмотр навыка BMAD"}
        </h2>
        <div className="bmad-preview-actions">
          {onImport && (
            <button
              disabled={!item || diagnostics.length > 0}
              onClick={onImport}
            >
              Добавить в библиотеку
            </button>
          )}
          <button onClick={onClose} aria-label="Закрыть предпросмотр BMAD">
            Закрыть
          </button>
        </div>
      </header>
      <div className="bmad-preview-content">
        {item && (
          <>
            <h3>{item.name}</h3>
            <p>{agent?.title ?? skill?.description}</p>
            {agent && (
              <dl>
                <dt>Роль</dt>
                <dd>{agent.role}</dd>
              </dl>
            )}
          </>
        )}
        {diagnostics.length > 0 && (
          <section aria-labelledby="bmad-preview-diagnostics">
            <h3 id="bmad-preview-diagnostics">Диагностика</h3>
            <ul>
              {diagnostics.map((item, index) => (
                <li key={index}>
                  <strong>{item.source}</strong> · {item.message}
                </li>
              ))}
            </ul>
          </section>
        )}
        {item && (
          <>
            <section aria-labelledby="bmad-preview-resources">
              <h3 id="bmad-preview-resources">Ресурсы</h3>
              <ul>
                {item.resources.map((resource) => (
                  <li key={resource}>{resource}</li>
                ))}
              </ul>
            </section>
            <section aria-labelledby="bmad-preview-instructions">
              <h3 id="bmad-preview-instructions">Инструкции</h3>
              <pre tabIndex={0}>{item.instructions}</pre>
            </section>
          </>
        )}
      </div>
    </dialog>
  );
}
