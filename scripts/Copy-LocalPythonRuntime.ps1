param(
 [Parameter(Mandatory=$true)][string]$SourceRoot,
 [Parameter(Mandatory=$true)][string]$PortableRoot,
 [Parameter(Mandatory=$true)][string]$NodeExe
)
$ErrorActionPreference='Stop'
$source=Join-Path $SourceRoot 'Runtime\LocalPython'
$target=Join-Path $PortableRoot 'Runtime\LocalPython'
$verify=Join-Path $SourceRoot 'src\core\voice-input\localpython-host\verify-runtime-source.mjs'
if(-not(Test-Path -LiteralPath (Join-Path $source 'runtime-manifest.json') -PathType Leaf)){throw 'Missing independently verified LocalPython runtime source at Runtime/LocalPython'}
& $NodeExe $verify $source
if($LASTEXITCODE-ne0){throw 'LocalPython source runtime manifest verification failed'}
if(Test-Path -LiteralPath $target){throw 'Existing LocalPython stage directory; refuse to mix runtime versions'}
New-Item -ItemType Directory -Force -Path (Split-Path -Parent $target) | Out-Null
Copy-Item -LiteralPath $source -Destination $target -Recurse
& $NodeExe $verify $target
if($LASTEXITCODE-ne0){throw 'Staged LocalPython runtime manifest verification failed'}
