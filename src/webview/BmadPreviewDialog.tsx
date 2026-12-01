import React, { useEffect, useRef } from "react";
import type { BmadPreviewResult } from "../shared/bmad-preview";
import "./bmad-preview.css";

export function BmadPreviewDialog({
  preview,
  onClose,
  onImport,
}: {
  preview: BmadPreviewResult;
  onClose: () => void;
  onImport?: () => void;
}) {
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
  const { agent, diagnostics } = preview;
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
        <h2 id="bmad-preview-heading">Предпросмотр агента BMAD</h2>
        <div className="bmad-preview-actions">
          {onImport && (
            <button
              disabled={!agent || diagnostics.length > 0}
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
        {agent && (
          <>
            <h3>{agent.name}</h3>
            <p>{agent.title}</p>
            <dl>
              <dt>Роль</dt>
              <dd>{agent.role}</dd>
            </dl>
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
        {agent && (
          <>
            <section aria-labelledby="bmad-preview-resources">
              <h3 id="bmad-preview-resources">Ресурсы</h3>
              <ul>
                {agent.resources.map((resource) => (
                  <li key={resource}>{resource}</li>
                ))}
              </ul>
            </section>
            <section aria-labelledby="bmad-preview-instructions">
              <h3 id="bmad-preview-instructions">Инструкции</h3>
              <pre tabIndex={0}>{agent.instructions}</pre>
            </section>
          </>
        )}
      </div>
    </dialog>
  );
}
