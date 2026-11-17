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
    $VsixPath = Join-Path $flowProjectRoot "builds/flow-waterfall-$flowVersion.vsix"
}
$flowVsix = (Resolve-Path -LiteralPath $VsixPath).ProviderPath
if ([IO.Path]::GetExtension($flowVsix) -ne '.vsix') {
    throw 'Expected a .vsix package.'
}
$flowArguments = @('--install-extension', $flowVsix, '--force')
if ($UserDataDir) { $flowArguments += @('--user-data-dir', $UserDataDir) }
if ($ExtensionsDir) { $flowArguments += @('--extensions-dir', $ExtensionsDir) }

& $CodeCommand @flowArguments
$flowInstallExitCode = $LASTEXITCODE
exit $flowInstallExitCode
