# DEP0169 при установке VSIX

Трассировка установки в VS Code 1.143.1 / встроенном Node 24.21.0 показала источник:

```text
node:url → cliProcessMain.js → request
→ queryRawGalleryExtensions → queryGalleryExtensions → updateMetadata
```

Это gallery-клиент CLI VS Code; код расширения ещё не активирован. В исходниках и собранном extension.cjs Flow вызовов `url.parse()` нет. Установка успешно завершается с кодом 0.

Для установки из проекта используйте `npm run install:vsix`. Скрипт scripts/install.ps1 добавляет `--disable-warning=DEP0169` в NODE_OPTIONS только на время запуска CLI и восстанавливает прежнее значение. Он не устанавливает NODE_NO_WARNINGS и не скрывает другие коды предупреждений или ошибки установки. Код завершения CLI передаётся вызывающей оболочке.

Подавление конкретного кода поддерживается [Node CLI](https://nodejs.org/api/cli.html#--disable-warningcode-or-type). Это обход предупреждения, а не изменение внутреннего кода установленного VS Code. Прямая команда `code --install-extension` может по-прежнему выводить исходное предупреждение.

При установке готового VSIX также можно использовать Extensions → Install from VSIX в интерфейсе VS Code.
