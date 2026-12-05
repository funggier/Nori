param(
  [Parameter(Mandatory=$true)][string]$PortableRoot
)
$ErrorActionPreference='Stop'
$root=(Resolve-Path -LiteralPath $PortableRoot -ErrorAction Stop).Path
$manifestRelative='Plugins\WebAccess\vendor\node_modules\playwright-core\browsers.json'
$manifest=Join-Path $root $manifestRelative
if(-not(Test-Path -LiteralPath $manifest -PathType Leaf)){
  throw "Portable Chromium requires bundled Playwright Core browser manifest: $manifestRelative"
}
$browserEntries=@((Get-Content -LiteralPath $manifest -Raw | ConvertFrom-Json).browsers)
$full=$browserEntries | Where-Object {$_.name -eq 'chromium'} | Select-Object -First 1
$shell=$browserEntries | Where-Object {$_.name -eq 'chromium-headless-shell'} | Select-Object -First 1
if(-not $full -or -not $shell -or -not $full.revision -or -not $shell.revision){
  throw 'Playwright browser manifest must declare both Chromium and Chromium Headless Shell'
}
$fullRoot='Runtime\Browsers\chromium-'+$full.revision
$shellRoot='Runtime\Browsers\chromium_headless_shell-'+$shell.revision
$requiredFiles=@(
  $manifestRelative,
  ($fullRoot+'\chrome-win64\chrome.exe'),
  ($fullRoot+'\INSTALLATION_COMPLETE'),
  ($shellRoot+'\chrome-headless-shell-win64\chrome-headless-shell.exe'),
  ($shellRoot+'\INSTALLATION_COMPLETE')
)
$requiredDirectories=@(
  ($fullRoot+'\chrome-win64\locales'),
  ($fullRoot+'\chrome-win64\hyphen-data'),
  ($shellRoot+'\chrome-headless-shell-win64\locales'),
  ($shellRoot+'\chrome-headless-shell-win64\hyphen-data')
)
foreach($relative in $requiredFiles){
  if(-not(Test-Path -LiteralPath (Join-Path $root $relative) -PathType Leaf)){
    throw "Incomplete portable Chromium; missing required file: $relative"
  }
}
foreach($relative in $requiredDirectories){
  if(-not(Test-Path -LiteralPath (Join-Path $root $relative) -PathType Container)){
    throw "Incomplete portable Chromium; missing required directory: $relative"
  }
}
[pscustomobject]@{
  root=$root
  chromiumRevision=[string]$full.revision
  chromiumVersion=[string]$full.browserVersion
  relativeFiles=$requiredFiles
  relativeDirectories=$requiredDirectories
}
