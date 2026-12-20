param(
  [Parameter(Mandatory=$true)][string]$PortableRoot,
  [switch]$RequireHeadlessOnly
)
$ErrorActionPreference='Stop'
$root=(Resolve-Path -LiteralPath $PortableRoot -ErrorAction Stop).Path
$manifestRelative='Plugins\WebAccess\vendor\node_modules\playwright-core\browsers.json'
$manifest=Join-Path $root $manifestRelative
if(-not(Test-Path -LiteralPath $manifest -PathType Leaf)){
  throw "Portable Chromium requires bundled Playwright Core browser manifest: $manifestRelative"
}
$browserEntries=@((Get-Content -LiteralPath $manifest -Raw | ConvertFrom-Json).browsers)
$shell=$browserEntries | Where-Object {$_.name -eq 'chromium-headless-shell'} | Select-Object -First 1
if(-not $shell -or -not $shell.revision){
  throw 'Playwright browser manifest must declare Chromium Headless Shell'
}
$shellRoot='Runtime\Browsers\chromium_headless_shell-'+$shell.revision
$requiredFiles=@(
  $manifestRelative,
  ($shellRoot+'\chrome-headless-shell-win64\chrome-headless-shell.exe'),
  ($shellRoot+'\chrome-headless-shell-win64\LICENSE.headless_shell'),
  ($shellRoot+'\INSTALLATION_COMPLETE')
)
$requiredDirectories=@(
  ($shellRoot+'\chrome-headless-shell-win64\locales'),
  ($shellRoot+'\chrome-headless-shell-win64\hyphen-data')
)
foreach($relative in $requiredFiles){
  if(-not(Test-Path -LiteralPath (Join-Path $root $relative) -PathType Leaf)){
    throw "Incomplete portable Chromium Headless Shell; missing required file: $relative"
  }
}
foreach($relative in $requiredDirectories){
  if(-not(Test-Path -LiteralPath (Join-Path $root $relative) -PathType Container)){
    throw "Incomplete portable Chromium Headless Shell; missing required directory: $relative"
  }
}
$fullChromium=@(Get-ChildItem -LiteralPath (Join-Path $root 'Runtime\Browsers') -Directory -ErrorAction SilentlyContinue |
  Where-Object {$_.Name -match '^chromium-\d+$'})
if($RequireHeadlessOnly -and $fullChromium.Count -gt 0){
  throw 'Portable package must not contain the full Chrome for Testing Chromium binary'
}
[pscustomobject]@{
  root=$root
  chromiumHeadlessShellRevision=[string]$shell.revision
  chromiumHeadlessShellVersion=[string]$shell.browserVersion
  relativeFiles=$requiredFiles
  relativeDirectories=$requiredDirectories
}
