$ErrorActionPreference = 'Stop'
$flowRoot = Split-Path -Parent $PSScriptRoot
$flowUserDir = Join-Path $flowRoot '.integration-probe\vscode-user'
$flowExtensionsDir = Join-Path $flowRoot '.integration-probe\vscode-extensions'
$flowVersion = (Get-Content -LiteralPath (Join-Path $flowRoot 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json).version
$flowInstalled = (Get-ChildItem -LiteralPath $flowExtensionsDir -Directory | Where-Object Name -EQ "flow-education.flow-waterfall-$flowVersion" | Select-Object -First 1).FullName
if (-not $flowInstalled) { throw 'Install the VSIX into .integration-probe/vscode-extensions first.' }
$flowWorkspace = Join-Path $flowRoot '.integration-probe\vscode-workspace'
New-Item -ItemType Directory -Path $flowWorkspace -Force | Out-Null
$env:FLOW_PROJECT_ROOT = $flowRoot
$flowCodeExe = Join-Path $env:LOCALAPPDATA 'Programs\Microsoft VS Code\Code.exe'
$flowArgs = @("--user-data-dir=`"$flowUserDir`"", "--extensions-dir=`"$flowExtensionsDir`"", "--extensionDevelopmentPath=`"$flowInstalled`"", "--extensionTestsPath=`"$flowRoot\scripts\vscode-host-tests.cjs`"", '--disable-extensions', '--disable-workspace-trust', '--skip-welcome', '--skip-release-notes', '--new-window', "`"$flowWorkspace`"")
$flowElectronMode = $env:ELECTRON_RUN_AS_NODE
Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
try {
  $flowHost = Start-Process -FilePath $flowCodeExe -ArgumentList $flowArgs -WindowStyle Hidden -PassThru -Wait -RedirectStandardOutput (Join-Path $flowRoot '.integration-probe\vscode-host-stdout.log') -RedirectStandardError (Join-Path $flowRoot '.integration-probe\vscode-host-stderr.log')
  Write-Output "VS Code test host exit: $($flowHost.ExitCode)"
  Get-Content -LiteralPath (Join-Path $flowRoot '.integration-probe\vscode-host-result.json') -Encoding UTF8
  if ($flowHost.ExitCode -ne 0) { exit $flowHost.ExitCode }
} finally { if ($null -ne $flowElectronMode) { $env:ELECTRON_RUN_AS_NODE = $flowElectronMode } }
