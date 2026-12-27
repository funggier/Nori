[CmdletBinding()]param([string]$Destination)
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot -Parent
if(-not $Destination){$Destination=Join-Path $root 'Runtime\Execution'}
$Destination=[IO.Path]::GetFullPath($Destination);New-Item -ItemType Directory -Force -Path $Destination|Out-Null
$source=Join-Path $root 'Plugins\WebAccess\native\NoriBrowserWindow.cpp'
$vswhere=Join-Path ([Environment]::GetFolderPath('ProgramFilesX86')) 'Microsoft Visual Studio\Installer\vswhere.exe'
if(-not(Test-Path $vswhere)){throw 'MSVC build tools with Windows 10 SDK required for native Browser Window packaging'}
$vs=& $vswhere -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
if(-not $vs){throw 'MSVC build tools unavailable'}
$dev=Join-Path $vs 'Common7\Tools\VsDevCmd.bat'
$work=Join-Path $root ('dist\NativeWindowBuild-'+[guid]::NewGuid().ToString('N'));New-Item -ItemType Directory -Force -Path $work|Out-Null
$exe=Join-Path $work 'NoriBrowserWindow.exe';$obj=Join-Path $work 'NoriBrowserWindow.obj';$cmd=Join-Path $work 'build.cmd'
$batch=@"
@echo off
chcp 65001 >NUL
call "$dev" -no_logo -arch=x64 -host_arch=x64
if errorlevel 1 exit /b 1
cl.exe /nologo /std:c++20 /EHsc /MT /O2 /DUNICODE /D_UNICODE /Fe:"$exe" /Fo:"$obj" "$source" /link /Brepro windowsapp.lib d3d11.lib dwmapi.lib windowscodecs.lib ole32.lib oleaut32.lib user32.lib uiautomationcore.lib
exit /b %errorlevel%
"@
[IO.File]::WriteAllText($cmd,$batch,$([Text.UTF8Encoding]::new($false)))
& cmd.exe /d /c $cmd
if($LASTEXITCODE-ne 0 -or -not(Test-Path $exe)){throw 'Native Browser Window build failed'}
$version=& $exe version;if($LASTEXITCODE-ne 0 -or $version-ne 'NORI_BROWSER_WINDOW 1'){throw 'Native helper version check failed'}
Copy-Item -LiteralPath $exe -Destination (Join-Path $Destination 'NoriBrowserWindow.exe') -Force
$manifest=[ordered]@{protocol=1;platform='win32-x64';minimumWindowsBuild=19041;sourceSha256=(Get-FileHash -LiteralPath $source).Hash.ToLowerInvariant();exeSha256=(Get-FileHash -LiteralPath (Join-Path $Destination 'NoriBrowserWindow.exe')).Hash.ToLowerInvariant()}
[IO.File]::WriteAllText((Join-Path $Destination 'NoriBrowserWindow.manifest.json'),($manifest|ConvertTo-Json -Compress)+[Environment]::NewLine,[Text.UTF8Encoding]::new($false))
Write-Output ('NORI_BROWSER_WINDOW_BUILD_PASS '+$manifest.exeSha256)
