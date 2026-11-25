import React from "react";
import type { RuntimeTool } from "../shared/messages";

const features = {
  modelSelection: "Выбор модели",
  reasoningEffort: "Уровень рассуждений",
  events: "События выполнения",
  cancellation: "Остановка выполнения и субагентов",
  delegation: "Делегирование субагентам",
} as const satisfies Record<keyof RuntimeTool["capabilities"], string>;

export function ToolCapabilitiesPanel({ tool }: { tool?: RuntimeTool }) {
  if (!tool) return <p>Инструмент выполнения пока недоступен.</p>;

  return (
    <>
      <h3>{tool.label}</h3>
      <dl className="tool-capabilities">
        {Object.entries(features).map(([key, label]) => {
          const support = tool.capabilities[key as keyof typeof features];
          return (
            <React.Fragment key={key}>
              <dt>{label}</dt>
              <dd>{support.supported ? "Доступно" : support.reason}</dd>
            </React.Fragment>
          );
        })}
      </dl>
    </>
  );
}
