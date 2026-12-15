import { localize } from "./localization";
import React, { useEffect, useRef, useState } from "react";
import type {
  BmadPreviewResult,
  BmadSkillPreviewResult,
} from "../shared/bmad-preview";
import "./bmad-preview.css";

export function BmadPreviewDialog(
  props: {
    onClose: () => void;
    onImport?: (replaceId?: string) => void;
  } & (
    | { kind: "agent"; preview: BmadPreviewResult }
    | { kind: "skill"; preview: BmadSkillPreviewResult }
  ),
) {
  const { onClose, onImport } = props;
  const dialog = useRef<HTMLDialogElement>(null);
  const keepCurrent = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const opener = document.activeElement;
    const element = dialog.current!;
    element.showModal();
    keepCurrent.current?.focus();
    return () => {
      element.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);
  const agent = props.kind === "agent" ? props.preview.agent : undefined;
  const skill = props.kind === "skill" ? props.preview.skill : undefined;
  const item = agent ?? skill;
  const { diagnostics, conflicts } = props.preview;
  const hasConflict = Boolean(conflicts?.length);
  const [selectedId, setSelectedId] = useState("");
  const selected =
    conflicts?.length === 1
      ? conflicts[0]
      : conflicts?.find(({ id }) => id === selectedId);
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
            ? localize("BMAD agent preview")
            : localize("BMAD skill preview")}
        </h2>
        <div className="bmad-preview-actions">
          {onImport && (
            <button
              disabled={
                !item || diagnostics.length > 0 || (hasConflict && !selected)
              }
              onClick={() => onImport(selected?.id)}
            >
              {hasConflict ? localize("Update entry") : localize("Add to library")}
            </button>
          )}
          <button
            onClick={onClose}
            ref={hasConflict ? keepCurrent : undefined}
            aria-label={hasConflict ? undefined : localize("Close BMAD preview")}
          >
            {hasConflict ? localize("Keep current entry") : localize("Close")}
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
                <dt>{localize("Role")}</dt>
                <dd>{agent.role}</dd>
              </dl>
            )}
          </>
        )}
        {diagnostics.length > 0 && (
          <section aria-labelledby="bmad-preview-diagnostics">
            <h3 id="bmad-preview-diagnostics">{localize("Diagnostics")}</h3>
            <ul>
              {diagnostics.map((item, index) => (
                <li key={index}>
                  <strong>{item.source}</strong> · {item.message}
                </li>
              ))}
            </ul>
          </section>
        )}
        {conflicts && conflicts.length > 0 && (
          <section aria-labelledby="bmad-import-conflict">
            <h3 id="bmad-import-conflict">{localize("The library has a different version")}</h3>
            <p>{localize("Assigned stages will use the new version after the update.")}</p>
            {conflicts.length > 1 && (
              <label>{localize("Entry to update")}<select
                  value={selectedId}
                  onChange={(event) => setSelectedId(event.target.value)}
                >
                  <option value="">{localize("Select an entry")}</option>
                  {conflicts.map(({ id }) => (
                    <option key={id} value={id}>
                      {id.slice(0, 12)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {selected && (
              <details>
                <summary>{localize("Current instructions")}</summary>
                <pre tabIndex={0}>{selected.instructions}</pre>
              </details>
            )}
          </section>
        )}
        {item && (
          <>
            <section aria-labelledby="bmad-preview-resources">
              <h3 id="bmad-preview-resources">{localize("Resources")}</h3>
              <ul>
                {item.resources.map((resource) => (
                  <li key={resource}>{resource}</li>
                ))}
              </ul>
            </section>
            <section aria-labelledby="bmad-preview-instructions">
              <h3 id="bmad-preview-instructions">
                {hasConflict ? localize("New instructions") : localize("Instructions")}
              </h3>
              <pre tabIndex={0}>{item.instructions}</pre>
            </section>
          </>
        )}
      </div>
    </dialog>
  );
}
