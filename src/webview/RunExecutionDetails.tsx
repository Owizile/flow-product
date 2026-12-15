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
    <section className="run-execution-details" aria-label="Параметры запуска">
      <h3>Параметры запуска</h3>
      {execution ? (
        <>
          <dl>
            <dt>Инструмент</dt>
            <dd>Codex</dd>
            <dt>Запрошенная модель</dt>
            <dd>{requested?.modelId ?? "Наследовать"}</dd>
            <dt>Запрошенный уровень рассуждений</dt>
            <dd>{requested?.reasoningEffort ?? "Наследовать"}</dd>
            <dt>Фактические модель и уровень рассуждений</dt>
            <dd>Фактическое значение не сообщено</dd>
          </dl>
          {!requested?.reasoningEffort && (
            <p className="muted">
              Настройки Codex могли измениться. При повторе запуск наследует
              актуальные значения этих параметров.
            </p>
          )}
        </>
      ) : (
        <p className="muted">Параметры не сохранены.</p>
      )}
      {overrides.length > 0 && (
        <>
          <h4>Переопределения на карточках агентов</h4>
          <dl>
            {overrides.map((override) => (
              <React.Fragment key={override.id}>
                <dt>{override.label}</dt>
                <dd>
                  {override.modelId} · уровень рассуждений{" "}
                  {override.reasoningEffort ?? "наследуется"}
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
