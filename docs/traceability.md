# Трассировка требований

| Требование | Реализация | Проверки / ограничение |
|---|---|---|
| A-R01 | resources/agents, .codex/agents | TOML parsing и настоящая установка шести файлов прошли; native selector/discovery не подтверждён, ADR-004 |
| A-R02 | docs/agents/ru | 6 переводов; статическая проверка и Extension Host исключают `_ru` из регистрации |
| A-R03 | Конфигурации, prompt.ts, StageResultSchema | Общий контракт и реальный принятый requirements result |
| B-R01 | webview/main.tsx, extension.ts | UI smoke: карточки, ввод, перемещение, ребро, Save |
| B-R02 | CSS sprites, импорт иконок | Браузер: смена персонажа; нативный PNG/WebP picker вручную не пройден |
| B-R03 | WorkspaceStore, WorkflowSchema | Round trip, повреждённый JSON, запрет перезаписи будущей версии; commands import/export |
| B-R04 | WaterfallMethodology, validator | T01, последовательность и mutex в T04 |
| B-R05 | RpcClient, CodexAdapter, compilePrompt | Настоящие subagents и 6/6 принятых этапов, после явных ревизий; docs/evidence/real-run.json |
| B-R06 | acceptResult, RunOrchestrator | ID, обязательные файлы, evidence, nonempty, blocked/failed; реальная остановка на gate |
| B-R07 | FlowEvent, интервалы, UI | Дубликаты, поздние события, исключение ожидания; точное время не заявляется |
| B-R08 | RunRepository, revisions, AbortSignal | T06–09; реальный timeout и новая ревизия; интерактивный Stop остаётся not_run |
| B-R09 | loadSkills, uses-skill, UserInput.skill | Метаданные/ошибки навыка и контракт транспорта проверены автоматически; native picker end-to-end not_run |
| B-R10 | MessageSchema/HostMessageSchema, inside, CSP | Строгие сообщения, path traversal/symlink tests; разрешения не выдаются автоматически |
| B-R11 | MethodologyDefinition, HarnessAdapter | Отделённые интерфейсы; реализован только Waterfall |
| B-R12 | build/package, smoke scripts, docs | VSIX, локальный Host и полная настоящая цепочка passed; известные ограничения отдельно |
