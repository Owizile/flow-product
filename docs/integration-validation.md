# Проверка интеграции

27.10.2026. Codex CLI `0.164.0-alpha.11.1`, Node `22.14.0`, VS Code `1.143.1`, Windows x64.

Проверено до продуктовой реализации: `codex app-server generate-ts`, запуск stdio, initialize/initialized, config/read и создание ephemeral thread/start. Отчёт: `.integration-probe/probe-result.json`, воспроизведение: `python .integration-probe/probe.py`. Probe не читает и не печатает секреты учётной записи.

Локальные TypeScript-схемы подтверждают `turn/start.outputSchema`, UserInput `{type:skill,name,path}`, `turn/interrupt`, `collabAgentToolCall` со spawnAgent/receiverThreadIds и `subAgentActivity` со started/interacted/interrupted/completed. Реальные события выполнения и обнаружение ролей ещё предстоит проверить после создания конфигураций. Наличие типов не является доказательством end-to-end работы.

Источники: [App Server](https://learn.chatgpt.com/docs/app-server), [Subagents](https://learn.chatgpt.com/docs/agent-configuration/subagents). Синтаксис запросов при расхождении уточняется по установленной версии и результатам реального probe.

Точность активного времени пока не подтверждена. Продукт должен показывать ограниченную наблюдаемую длительность, пока не получены достаточные события.

## Реальные попытки после реализации

- В песочнице модель не дала результата за 180 секунд; запуск честно завершился interrupted.
- При разрешённом доступе к сети harness вернул structured blocked: collaboration.spawn_agent поддерживает task_name/message, но не выбор custom role. Не было события субагента. Ответ сохранён в `.integration-probe/stage-harness-output.json` (при повторе файл обновляется).
- Принято ADR-004: полные инструкции роли передаются в message настоящего субагента. Проверка нативной регистрации ролей не подменяется этой совместимостью.

После использования сохраняемого parent thread получены настоящие subAgentActivity started/completed и collabAgentToolCall wait, а также commandExecution/fileChange. После выбора workspace-write успешно принят requirements с тремя отчётами. Принят architecture с четырьмя отчётами, после уточнения про ожидаемые обновления служебных журналов. Повторные попытки выполняются отдельными ревизиями, исходные артефакты сохраняются и перепроверяются.

Implementation создала CLI и два проходящих node:test теста, но вернула failed из-за ошибки кавычек дополнительной команды. После уточнения recoverable/unrecovered failures новая попытка принята. Настоящая QA добавила два теста и проверила объединённый набор 4/4. Deployment установила пакет точной offline-командой в local-install и выполнила установленный bin. Независимый вызов разработчиком тоже вернул exit 0 и `Hello Flow`. Maintenance создала четыре отчёта, подтвердила рабочую установку и завершилась успешно.

Итог: runId `5f458f0e-38b0-44d6-8931-3c80b11ae6bd`, status `completed`, шесть принятых этапов. Конфигурации применялись через instruction-based native subagents (ADR-004). Принятые требования и архитектура унаследованы из предыдущих ревизий и повторно проверены. Архив структурированных результатов: `docs/evidence/real-run.json`; полный локальный журнал и артефакты находятся в `.smoke-workspace/.waterfall-flow/runs`.
