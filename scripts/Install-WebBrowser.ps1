param(
 [ValidateSet('chromium','firefox','webkit')][string]$Browser='chromium'
)
$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
$exe=Join-Path $root 'Runtime\node.exe'
if(-not (Test-Path -LiteralPath $exe)){$exe=(Get-Command node.exe -ErrorAction Stop).Source}
$cli=Join-Path $root 'Plugins\WebAccess\vendor\node_modules\playwright-core\cli.js'
if(-not(Test-Path -LiteralPath $cli)){throw 'Web Access playwright-core dependencies missing. Build or install Plugin dependencies first.'}
$destination=Join-Path $root 'Runtime\Browsers'
New-Item -ItemType Directory -Path $destination -Force|Out-Null
$env:PLAYWRIGHT_BROWSERS_PATH=$destination
Write-Host "[Nori] Installing optional Playwright $Browser browser into: $destination"
& $exe $cli install $Browser
if($LASTEXITCODE -ne 0){throw "Playwright $Browser install failed with exit code $LASTEXITCODE"}
Write-Host "[Nori] Installed browser into the current Nori folder. It is not required for Web Search/Reader."
