import React from "react";
import type { BmadLibraryAgent } from "../shared/bmad-preview";
import "./bmad-preview.css";

export function BmadLibrary({
  agents,
  issue,
  onAdd,
  disabled,
  onImport,
  importDisabled,
}: {
  agents: BmadLibraryAgent[];
  issue?: string;
  onAdd?: (agent: BmadLibraryAgent) => void;
  disabled: boolean;
  onImport: () => void;
  importDisabled: boolean;
}) {
  return (
    <section className="library-skills bmad-library" aria-label="Агенты BMAD">
      <h3 className="panel-title">Агенты BMAD</h3>
      <button type="button" disabled={importDisabled} onClick={onImport}>
        Импортировать в библиотеку
      </button>
      {issue && <p role="alert">{issue}</p>}
      {agents.map((agent) => {
        const exceedsGraphLimits =
          agent.name.length > 200 || agent.role.length > 200;
        return (
          <details key={agent.id}>
            <summary>{agent.name}</summary>
            <p>{agent.title}</p>
            <p>{agent.role}</p>
            <pre>{agent.instructions}</pre>
            {agent.resources.length > 0 && (
              <ul>
                {agent.resources.map((resource) => (
                  <li key={resource}>{resource}</li>
                ))}
              </ul>
            )}
            {onAdd && (
              <button
                onClick={() => onAdd(agent)}
                disabled={disabled || exceedsGraphLimits}
              >
                Добавить на холст
              </button>
            )}
            {onAdd && exceedsGraphLimits && (
              <small>
                Данные агента превышают ограничения карточки Custom.
              </small>
            )}
          </details>
        );
      })}
    </section>
  );
}
