# Модель данных

Workflow: schemaVersion=1, UUID id, name, methodologyId=waterfall, task, manualApproval, nodes, edges. Узел: agent/skill, ID, label, position, task, role/stageId либо skillPath, sprite и iconPath. `next`: agent→agent; `uses-skill`: skill→agent.

Run: ID, workflowId, snapshot, revisionOf?, restartStage?, status, createdAt, attempts, error?. Attempt: ID, nodeId, stageId, status, startedAt, endedAt?, observedMs, unknownTime, result?, inheritedFrom?. Идентификаторы генерируются приложением, не моделью.

StageResult соответствует WATERFALL_SPEC.md. Схемы реализуются через Zod. Известная версия JSON проверяется до записи; неверные данные не чинятся догадками.

Журнал событий JSONL: eventId, runId, nodeId, attemptId, at, kind, message. Повторные ID игнорируются, события другой попытки не меняют состояние. Низкоуровневые сообщения с секретами и reasoning не сохраняются.
