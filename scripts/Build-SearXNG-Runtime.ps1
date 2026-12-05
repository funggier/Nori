param(
  [Parameter(Mandatory=$true)][string]$Destination,
  [string]$BuildPython = ''
)
$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
$vendor=Join-Path $root 'third_party\searxng'
if(!$BuildPython){
  $buildCommand=Get-Command python.exe -ErrorAction SilentlyContinue
  if(!$buildCommand){throw 'Build requires Python with pip to prepare the Windows SearXNG runtime.'}
  $BuildPython=$buildCommand.Source
}
$BuildPython=(Resolve-Path -LiteralPath $BuildPython).Path
$target=[IO.Path]::GetFullPath($Destination)
if(Test-Path -LiteralPath $target){throw "SearXNG bundle target already exists: $target"}
$dist=Join-Path $root 'dist'
$work=Join-Path $dist ('SX-'+[guid]::NewGuid().ToString('N').Substring(0,10))
$bundle=Join-Path $work 'Bundle'
New-Item -ItemType Directory -Path (Join-Path $bundle 'Python') -Force | Out-Null

function Get-VerifiedArchive($Url,$File,$ExpectedHash){
  Invoke-WebRequest -UseBasicParsing -Uri $Url -OutFile $File -TimeoutSec 60
  $hash=(Get-FileHash -Algorithm SHA256 -LiteralPath $File).Hash
  if($hash -ne $ExpectedHash){throw "SearXNG build input hash mismatch: $Url"}
}

$oldTemp=$env:TEMP
$oldTmp=$env:TMP
try {
  $ProgressPreference='SilentlyContinue'
  $env:TEMP=$work
  $env:TMP=$work
  $pythonZip=Join-Path $work 'python.zip'
  $sourceZip=Join-Path $bundle 'searxng-upstream-source.zip'
  Get-VerifiedArchive 'https://www.python.org/ftp/python/3.13.17/python-3.13.17-embed-amd64.zip' $pythonZip '9e35319bffedab8b36ad44d8f377cb4f1733bcec257a0b6d04d94f01486ddb38'
  Get-VerifiedArchive 'https://codeload.github.com/searxng/searxng/zip/e4b326b57f05b211727d7b59be6ad867028e0382' $sourceZip '0cc8e141959be05f4d06971462e58ba8b959425620d3ab5b8f3a46698264420b'
  Expand-Archive -LiteralPath $pythonZip -DestinationPath (Join-Path $bundle 'Python') -Force
  & $BuildPython -I -B (Join-Path $vendor 'prepare_bundle.py') $sourceZip $bundle
  if($LASTEXITCODE -ne 0){throw 'Preparing the SearXNG sources failed'}
  $packages=Join-Path $bundle 'Packages'
  $requirements=Join-Path $vendor 'requirements-windows.lock.txt'
  & $BuildPython -I -m pip --disable-pip-version-check --isolated install --index-url https://pypi.org/simple --no-cache-dir --no-compile --no-deps --only-binary=:all: --require-hashes --target $packages --platform win_amd64 --python-version 3.13 --implementation cp --abi cp313 --timeout 20 --retries 1 -r $requirements
  if($LASTEXITCODE -ne 0){throw 'Installing the locked Windows SearXNG dependencies failed'}
  Copy-Item -LiteralPath (Join-Path $vendor 'serve.py') -Destination $bundle
  Copy-Item -LiteralPath (Join-Path $vendor 'NOTICE.md') -Destination $bundle
  & (Join-Path $bundle 'Python\python.exe') -I -B -c "import waitress, curl_cffi, lxml.etree, msgspec; print('SearXNG runtime imports passed')"
  if($LASTEXITCODE -ne 0){throw 'Bundled Windows dependencies could not load'}
  New-Item -ItemType Directory -Path (Split-Path -Parent $target) -Force | Out-Null
  Move-Item -LiteralPath $bundle -Destination $target
} finally {
  $env:TEMP=$oldTemp
  $env:TMP=$oldTmp
  Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
}
