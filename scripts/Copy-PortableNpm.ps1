[CmdletBinding()]
param([Parameter(Mandatory=$true)][string]$NodeDistributionRoot,[Parameter(Mandatory=$true)][string]$PortableRoot)
$ErrorActionPreference='Stop'
$src=(Resolve-Path -LiteralPath $NodeDistributionRoot).Path
$runtime=Join-Path (Resolve-Path -LiteralPath $PortableRoot).Path 'Runtime'
$node=Join-Path $runtime 'node.exe'
$npmSource=Join-Path $src 'node_modules\npm'
$verify=Join-Path $PSScriptRoot 'verify-portable-node-runtime.mjs'
& $node $verify --distribution $src
if($LASTEXITCODE-ne0){throw 'Pinned official Node distribution/npm tree verification failed'}
$dest=Join-Path $runtime 'node_modules\npm'
if(Test-Path -LiteralPath $dest){throw 'Destination npm exists; expected fresh stage'}
New-Item -ItemType Directory -Path (Split-Path -Parent $dest) -Force|Out-Null
Copy-Item -LiteralPath $npmSource -Destination $dest -Recurse -Force
@'
@echo off
"%~dp0node.exe" "%~dp0node_modules\npm\bin\npm-cli.js" %*
exit /b %ERRORLEVEL%
'@ | Set-Content -LiteralPath (Join-Path $runtime 'npm.cmd') -Encoding Ascii
@'
@echo off
"%~dp0node.exe" "%~dp0node_modules\npm\bin\npx-cli.js" %*
exit /b %ERRORLEVEL%
'@ | Set-Content -LiteralPath (Join-Path $runtime 'npx.cmd') -Encoding Ascii
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'node-runtime-lock.json') -Destination (Join-Path $runtime 'npm-manifest.json') -Force
& $node $verify --portable $PortableRoot
if($LASTEXITCODE-ne0){throw 'Staged npm verification failed'}
& $node (Join-Path $dest 'bin\npm-cli.js') --version
if($LASTEXITCODE-ne0){throw 'Staged npm CLI failed'}
