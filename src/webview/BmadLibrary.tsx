import { localize } from "./localization";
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
    <section className="library-skills bmad-library" aria-label={localize("BMAD agents")}>
      <h3 className="panel-title">{localize("BMAD agents")}</h3>
      <button type="button" disabled={importDisabled} onClick={onImport}>{localize("Import to library")}</button>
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
              >{localize("Add to canvas")}</button>
            )}
            {onAdd && exceedsGraphLimits && (
              <small>{localize("The agent details exceed the Custom card limits.")}</small>
            )}
          </details>
        );
      })}
    </section>
  );
}
