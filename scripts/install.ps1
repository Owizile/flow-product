[CmdletBinding()]
param(
    [string]$VsixPath,
    [string]$CodeCommand = 'code',
    [string]$UserDataDir,
    [string]$ExtensionsDir
)

$ErrorActionPreference = 'Stop'
$flowProjectRoot = Split-Path -Parent $PSScriptRoot
if (-not $VsixPath) {
    $flowVersion = (Get-Content -LiteralPath (Join-Path $flowProjectRoot 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json).version
    $VsixPath = Join-Path $flowProjectRoot "flow-waterfall-$flowVersion.vsix"
}
$flowVsix = (Resolve-Path -LiteralPath $VsixPath).ProviderPath
if ([IO.Path]::GetExtension($flowVsix) -ne '.vsix') {
    throw 'Expected a .vsix package.'
}
$flowArguments = @('--install-extension', $flowVsix, '--force')
if ($UserDataDir) { $flowArguments += @('--user-data-dir', $UserDataDir) }
if ($ExtensionsDir) { $flowArguments += @('--extensions-dir', $ExtensionsDir) }

# VS Code CLI's gallery client emits DEP0169 before Flow is activated.
# Suppress only that known upstream warning for this child process.
$flowPreviousNodeOptions = [Environment]::GetEnvironmentVariable('NODE_OPTIONS', 'Process')
try {
    $env:NODE_OPTIONS = (($flowPreviousNodeOptions + ' --disable-warning=DEP0169').Trim())
    & $CodeCommand @flowArguments
    $flowInstallExitCode = $LASTEXITCODE
} finally {
    [Environment]::SetEnvironmentVariable('NODE_OPTIONS', $flowPreviousNodeOptions, 'Process')
}
exit $flowInstallExitCode
