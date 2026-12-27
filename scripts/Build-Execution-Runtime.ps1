param(
 [Parameter(Mandatory=$true)][string]$Destination,
 [Parameter(Mandatory=$true)][string]$BasePythonDirectory
)
$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
if($env:OS -ne 'Windows_NT'){throw 'Execution Workspace native Job runner requires Windows for this build.'}
$csc=Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if(-not(Test-Path -LiteralPath $csc -PathType Leaf)){throw 'Build requires the Windows .NET Framework C# compiler.'}
$source=Join-Path $root 'src\native\NoriJobRunner.cs'
if(-not(Test-Path -LiteralPath (Join-Path $BasePythonDirectory 'python.exe') -PathType Leaf)){throw 'Provide the verified bundled CPython interpreter directory.'}
$dest=[IO.Path]::GetFullPath($Destination)
if(Test-Path -LiteralPath $dest){
 if(@(Get-ChildItem -LiteralPath $dest -Force).Count){throw 'Execution runtime destination must be new or empty; build in a unique staging folder.'}
}else{New-Item -ItemType Directory -Path $dest -Force|Out-Null}
$helper=Join-Path $dest 'NoriJobRunner.exe'
& $csc '/nologo' '/optimize+' '/target:exe' '/platform:x64' ('/out:'+$helper) $source
if($LASTEXITCODE -ne 0 -or !(Test-Path -LiteralPath $helper -PathType Leaf)){throw 'Windows Job runner compile failed.'}
$pythonDir=Join-Path $dest 'Python'
Copy-Item -LiteralPath $BasePythonDirectory -Destination $pythonDir -Recurse
$pth=@(Get-ChildItem -LiteralPath $pythonDir -Filter 'python*._pth' -File)
if($pth.Count -ne 1){throw 'Unexpected pinned embedded Python path configuration.'}
$pyZip=[IO.Path]::GetFileNameWithoutExtension($pth[0].Name)+'.zip'
# python313._pth -> python313.zip; exclude SearXNG Packages and Upstream.
if(-not(Test-Path -LiteralPath (Join-Path $pythonDir $pyZip) -PathType Leaf)){throw 'Embedded Python standard library ZIP is missing.'}
@($pyZip,'.')|Set-Content -LiteralPath $pth[0].FullName -Encoding ASCII
$python=Join-Path $pythonDir 'python.exe'
$version=& $python -I -B -c 'import sys,json,csv,subprocess; print(sys.version.split()[0])'
if($LASTEXITCODE -ne 0 -or ($version -notmatch '^3\.13\.')){throw 'Execution Workspace Python runtime verification failed.'}
$manifest=[ordered]@{version=1;platform='win32-x64';jobRunnerSha256=(Get-FileHash -LiteralPath $helper).Hash.ToLowerInvariant();jobRunnerSourceSha256=(Get-FileHash -LiteralPath $source).Hash.ToLowerInvariant();pythonVersion=($version -join '').Trim();pythonExeSha256=(Get-FileHash -LiteralPath $python).Hash.ToLowerInvariant();pythonStdlibSha256=(Get-FileHash -LiteralPath (Join-Path $pythonDir $pyZip)).Hash.ToLowerInvariant()}
$manifest|ConvertTo-Json|Set-Content -LiteralPath (Join-Path $dest 'MANIFEST.json') -Encoding UTF8
$manifest|ConvertTo-Json -Compress
