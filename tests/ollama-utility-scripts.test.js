import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import os from 'node:os';import {fileURLToPath} from 'node:url';import {spawnSync} from 'node:child_process';
const root=fileURLToPath(new URL('..',import.meta.url)),utility=path.join(root,'UtilityScripts');
test('Portable includes both standalone Ollama iGPU launchers and their Thai instructions',()=>{
 for(const mode of ['On','Off'])assert.ok(fs.existsSync(path.join(utility,'Start-Ollama-iGPU-'+mode+'.cmd')));
 assert.ok(fs.existsSync(path.join(utility,'README_TH.md')));
 for(const file of ['Build-Portable.ps1','scripts/Build-Portable-From-Base.ps1'])if(fs.existsSync(path.join(root,file)))assert.match(fs.readFileSync(path.join(root,file),'utf8'),/'UtilityScripts'/);
});
test('Standalone Ollama launchers apply isolated flags, preserve other env, pause by default and refuse an unrelated listener',{skip:process.platform!=='win32'},()=>{
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'nori-ollama-launcher-'));
 const script=`
$ErrorActionPreference='Stop';$temp=$env:NORI_UTILITY_FIXTURE;$util=$env:NORI_UTILITY_DIR
$code=@'
using System;
public static class FakeOllama { public static int Main(string[] args) {
 if(args.Length==0)return 99;
 if(args[0]=="ps")return Environment.GetEnvironmentVariable("NORI_FIXTURE_ACTIVE")=="1"?0:7;
 if(args[0]!="serve")return 98;
 Console.WriteLine("SERVE="+Environment.GetEnvironmentVariable("OLLAMA_IGPU_ENABLE")+","+Environment.GetEnvironmentVariable("OLLAMA_VULKAN")+","+Environment.GetEnvironmentVariable("OLLAMA_KEEP_ALIVE")+","+Environment.GetEnvironmentVariable("OLLAMA_NUM_PARALLEL"));
 return 0;}}
'@
Add-Type -TypeDefinition $code -OutputAssembly (Join-Path $temp 'ollama.exe') -OutputType ConsoleApplication
$env:PATH=$temp+';'+$env:PATH;$env:OLLAMA_IGPU_ENABLE='parent';$env:OLLAMA_VULKAN='parent';$env:OLLAMA_KEEP_ALIVE='fixture';$env:NORI_DATA_DIR=$temp
New-Item -ItemType Directory (Join-Path $temp 'Global')|Out-Null;'{"scheduler":{"ollamaPerModel":3}}'|Set-Content (Join-Path $temp 'Global/model-providers.json') -Encoding UTF8
$socket=[Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,0);$socket.Start();$port=$socket.LocalEndpoint.Port;$socket.Stop();$env:OLLAMA_HOST='127.0.0.1:'+$port
foreach($mode in @('On','Off')){
 $p=Join-Path $util ('Start-Ollama-iGPU-'+$mode+'.cmd');$env:NORI_FIXTURE_ACTIVE='0';$output=@(& $p --no-pause);$exit=$LASTEXITCODE
 $expected=if($mode-eq'On'){'SERVE=1,1,fixture,3'}else{'SERVE=0,0,fixture,3'}
 if($exit-ne0 -or $output -notcontains$expected){throw "Mode $mode failed: $($output -join ';')"}
 if($env:OLLAMA_IGPU_ENABLE-ne'parent'-or$env:OLLAMA_VULKAN-ne'parent'){throw 'Environment escaped script'}
 $socket=[Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,$port);$socket.Start();try{$ErrorActionPreference='Continue';$output=@(& $p --no-pause 2>&1);$exit=$LASTEXITCODE;$ErrorActionPreference='Stop';if($exit-eq0 -or ($output -join ' ') -match 'SERVE=' -or ($output -join ' ') -notmatch 'different or unverified'){throw "Unrelated listener guard failed $mode"}}finally{$socket.Stop()}
 $raw=[IO.File]::ReadAllText($p);if($raw-notmatch 'echo Ollama launcher exited with code %RESULT%.' -or @([regex]::Matches($raw,'if /I not "%~1"=="--no-pause" pause')).Count-ne1){throw 'Required pause missing'}
 Write-Output "OLLAMA_UTILITY_FIXTURE_PASS $mode"
}
`;
 try{const result=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],{encoding:'utf8',windowsHide:true,timeout:30000,env:{...process.env,NORI_UTILITY_FIXTURE:temp,NORI_UTILITY_DIR:utility}});assert.equal(result.status,0,result.stdout+'\n'+result.stderr);assert.match(result.stdout,/OLLAMA_UTILITY_FIXTURE_PASS On/);assert.match(result.stdout,/OLLAMA_UTILITY_FIXTURE_PASS Off/)}finally{fs.rmSync(temp,{recursive:true,force:true,maxRetries:5,retryDelay:100})}
});

test('Optional maximum-loaded-model launchers set 3 or clear only the cap, preserve scheduler config, and guard unrelated listener',{skip:process.platform!=='win32'},()=>{
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'nori-ollama-max-models-'));
 const script=`
$ErrorActionPreference='Stop';$temp=$env:NORI_UTILITY_FIXTURE;$util=$env:NORI_UTILITY_DIR
$code=@'
using System;
public static class FakeOllama { public static int Main(string[] args) {
 if(args.Length!=1||args[0]!="serve")return 99;
 Console.WriteLine("SERVE="+(Environment.GetEnvironmentVariable("OLLAMA_MAX_LOADED_MODELS")??"<unset>")+","+Environment.GetEnvironmentVariable("OLLAMA_NUM_PARALLEL")+","+Environment.GetEnvironmentVariable("OLLAMA_KEEP_ALIVE")); return 0;
}}
'@
Add-Type -TypeDefinition $code -OutputAssembly (Join-Path $temp 'ollama.exe') -OutputType ConsoleApplication
$env:PATH=$temp+';'+$env:PATH;$env:OLLAMA_MAX_LOADED_MODELS='9';$env:OLLAMA_KEEP_ALIVE='fixture';$env:NORI_DATA_DIR=$temp
New-Item -ItemType Directory (Join-Path $temp 'Global')|Out-Null;'{"scheduler":{"ollamaPerModel":2}}'|Set-Content (Join-Path $temp 'Global/model-providers.json') -Encoding UTF8
$socket=[Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,0);$socket.Start();$port=$socket.LocalEndpoint.Port;$socket.Stop();$env:OLLAMA_HOST='127.0.0.1:'+$port
foreach($mode in @('On','Off')){
 $p=Join-Path $util ('Start-Ollama-MaxLoadedModels-'+$mode+'.cmd');if(!(Test-Path -LiteralPath $p)){throw "Missing max-loaded-models launcher $mode"}
 $output=@(& $p --no-pause);$exit=$LASTEXITCODE
 $expected=if($mode-eq'On'){'SERVE=3,2,fixture'}else{'SERVE=<unset>,2,fixture'}
 if($exit-ne0 -or $output -notcontains$expected){throw "Mode $mode failed: $($output -join ';')"}
 if($env:OLLAMA_MAX_LOADED_MODELS-ne'9'){throw 'Environment escaped script'}
 $socket=[Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,$port);$socket.Start()
 try{$ErrorActionPreference='Continue';$output=@(& $p --no-pause 2>&1);$exit=$LASTEXITCODE;$ErrorActionPreference='Stop';if($exit-eq0 -or ($output -join ' ') -match 'SERVE=' -or ($output -join ' ') -notmatch 'different or unverified'){throw "Unrelated listener guard failed $mode"}}finally{$socket.Stop()}
 Write-Output "MAX_LOADED_MODELS_FIXTURE_PASS $mode"
}
`;
 try{const result=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],{encoding:'utf8',windowsHide:true,timeout:30000,env:{...process.env,NORI_UTILITY_FIXTURE:temp,NORI_UTILITY_DIR:utility}});assert.equal(result.status,0,result.stdout+'\\n'+result.stderr);assert.match(result.stdout,/MAX_LOADED_MODELS_FIXTURE_PASS On/);assert.match(result.stdout,/MAX_LOADED_MODELS_FIXTURE_PASS Off/)}finally{fs.rmSync(temp,{recursive:true,force:true,maxRetries:5,retryDelay:100})}
});
