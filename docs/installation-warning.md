# DEP0169 при установке VSIX

Трассировка установки в VS Code 1.143.1 / встроенном Node 24.21.0 показала источник:

```text
node:url → cliProcessMain.js → request
→ queryRawGalleryExtensions → queryGalleryExtensions → updateMetadata
```

Это gallery-клиент CLI VS Code; код расширения ещё не активирован. В исходниках и собранном extension.cjs Flow вызовов `url.parse()` нет. Установка успешно завершается с кодом 0.

Для установки из проекта используйте `npm run install:vsix`. Скрипт scripts/install.ps1 вызывает CLI VS Code с аргументами установки и передаёт его код завершения. Предупреждение может появляться в выводе CLI; статус установки определяется результатом команды.

При установке готового VSIX также можно использовать Extensions → Install from VSIX в интерфейсе VS Code.
