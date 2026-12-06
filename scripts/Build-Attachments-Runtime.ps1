param(
  [Parameter(Mandatory=$true)][string]$Destination,
  [string]$BuildNode = ''
)
$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
$vendor=Join-Path $root 'third_party\attachments'
if(!$BuildNode){
  $BuildNode=(Get-Command node.exe -ErrorAction Stop).Source
}
$BuildNode=(Resolve-Path -LiteralPath $BuildNode).Path
$buildNpm=(Get-Command npm.cmd -ErrorAction Stop).Source
$target=[IO.Path]::GetFullPath($Destination)
if(Test-Path -LiteralPath $target){throw "Attachment runtime target already exists: $target"}
$dist=Join-Path $root 'dist'
$work=Join-Path $dist ('AT-'+[guid]::NewGuid().ToString('N').Substring(0,10))
$bundle=Join-Path $work 'Bundle'
New-Item -ItemType Directory -Path $bundle -Force | Out-Null
$oldCache=$env:npm_config_cache
$oldTemp=$env:TEMP
$oldTmp=$env:TMP
try {
  $env:npm_config_cache=Join-Path $dist 'AttachmentNpmCache'
  $env:TEMP=$work
  $env:TMP=$work
  foreach($file in @('package.json','package-lock.json','monaco-entry.mjs','bundle-assets.mjs','NOTICE.md')){
    Copy-Item -LiteralPath (Join-Path $vendor $file) -Destination $bundle
  }
  Push-Location -LiteralPath $bundle
  try {
    & $buildNpm ci --registry=https://registry.npmjs.org/ --ignore-scripts --include=dev --no-fund --no-audit
    if($LASTEXITCODE -ne 0){throw 'Installing the locked attachment dependencies failed'}
    & $BuildNode 'bundle-assets.mjs'
    if($LASTEXITCODE -ne 0){throw 'Bundling the attachment browser assets failed'}
    & $buildNpm prune --omit=dev --ignore-scripts --offline --no-fund --no-audit
    if($LASTEXITCODE -ne 0){throw 'Removing bundle-time dependencies failed'}
    & $BuildNode --input-type=module -e "await import('pdfjs-dist/legacy/build/pdf.mjs'); await import('libheif-js/wasm-bundle.js'); const {default: sharp}=await import('sharp'); if(!sharp.format.svg.input.buffer || !sharp.format.tiff.input.buffer) process.exit(1)"
    if($LASTEXITCODE -ne 0){throw 'Portable attachment native modules cannot be loaded'}
    Remove-Item -LiteralPath @('monaco-entry.mjs','bundle-assets.mjs')
  } finally {
    Pop-Location
  }
  foreach($file in @(
    'web\monaco\editor.js','web\monaco\editor.css','web\monaco\editor.worker.js',
    'web\monaco\json.worker.js','web\monaco\css.worker.js','web\monaco\html.worker.js',
    'web\monaco\ts.worker.js','web\pdfjs\build\pdf.mjs','web\pdfjs\build\pdf.worker.mjs',
    'web\pdfjs\wasm','web\pdfjs\cmaps','web\pdfjs\iccs','web\pdfjs\standard_fonts',
    'node_modules\pdfjs-dist\legacy\build\pdf.mjs','node_modules\libheif-js\wasm-bundle.js',
    'node_modules\@img\sharp-win32-x64','node_modules\@napi-rs\canvas-win32-x64-msvc'
  )){
    if(!(Test-Path -LiteralPath (Join-Path $bundle $file))){throw "Attachment runtime component missing: $file"}
  }
  New-Item -ItemType Directory -Path (Split-Path -Parent $target) -Force | Out-Null
  Move-Item -LiteralPath $bundle -Destination $target
} finally {
  $env:npm_config_cache=$oldCache
  $env:TEMP=$oldTemp
  $env:TMP=$oldTmp
  Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
}
