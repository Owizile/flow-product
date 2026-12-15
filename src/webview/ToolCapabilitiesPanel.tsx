import { localize } from "./localization";
import React from "react";
import type { RuntimeTool } from "../shared/messages";

const features = {
  modelSelection: localize("Model selection"),
  reasoningEffort: localize("Reasoning effort"),
  events: localize("Execution events"),
  cancellation: localize("Stop execution and subagents"),
  delegation: localize("Delegation to subagents"),
} as const satisfies Record<keyof RuntimeTool["capabilities"], string>;

export function ToolCapabilitiesPanel({ tool }: { tool?: RuntimeTool }) {
  if (!tool) return <p>{localize("No execution tool is available yet.")}</p>;

  return (
    <>
      <h3>{tool.label}</h3>
      <dl className="tool-capabilities">
        {Object.entries(features).map(([key, label]) => {
          const support = tool.capabilities[key as keyof typeof features];
          return (
            <React.Fragment key={key}>
              <dt>{label}</dt>
              <dd>{support.supported ? localize("Available") : support.reason}</dd>
            </React.Fragment>
          );
        })}
      </dl>
    </>
  );
}
