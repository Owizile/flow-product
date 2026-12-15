import { localize } from "./localization";
import React from "react";
import type { Run } from "../shared/model";
import "./run-execution-details.css";

export function RunExecutionDetails({ run }: { run: Run }) {
  const execution = run.execution;
  const requested = execution?.requested;
  const overrides = run.snapshot.nodes.flatMap((node) =>
    node.type === "agent" && node.codexModel
      ? [{ id: node.id, label: node.label, ...node.codexModel }]
      : [],
  );

  return (
    <section className="run-execution-details" aria-label={localize("Run parameters")}>
      <h3>{localize("Run parameters")}</h3>
      {execution ? (
        <>
          <dl>
            <dt>{localize("Tool")}</dt>
            <dd>Codex</dd>
            <dt>{localize("Requested model")}</dt>
            <dd>{requested?.modelId ?? localize("Inherit")}</dd>
            <dt>{localize("Requested reasoning effort")}</dt>
            <dd>{requested?.reasoningEffort ?? localize("Inherit")}</dd>
            <dt>{localize("Actual model and reasoning effort")}</dt>
            <dd>{localize("Actual value was not reported")}</dd>
          </dl>
          {!requested?.reasoningEffort && (
            <p className="muted">{localize("The Codex settings may have changed. A retry inherits the current values of these parameters.")}</p>
          )}
        </>
      ) : (
        <p className="muted">{localize("Run parameters were not saved.")}</p>
      )}
      {overrides.length > 0 && (
        <>
          <h4>{localize("Agent card overrides")}</h4>
          <dl>
            {overrides.map((override) => (
              <React.Fragment key={override.id}>
                <dt>{override.label}</dt>
                <dd>
                  {override.modelId}{" " + localize("· reasoning effort")}{" "}
                  {override.reasoningEffort ?? localize("inherited")}
                </dd>
              </React.Fragment>
            ))}
          </dl>
        </>
      )}
      {run.error && (
        <p className="error-text" role="status">
          {run.error}
        </p>
      )}
    </section>
  );
}
