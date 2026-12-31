import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
test('Ollama launcher reads only the Nori stored parallel setting and safely defaults to one',{skip:process.platform!=='win32'},t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-ollama-launch-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const run=()=>execFileSync('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',path.resolve('UtilityScripts/Restart-Ollama-Parallel.ps1'),'-DataDirectory',dir,'-PrintOnly'],{encoding:'utf8'});
 assert.match(run(),/OLLAMA_NUM_PARALLEL=1/);
 fs.mkdirSync(path.join(dir,'Global'));fs.writeFileSync(path.join(dir,'Global','model-providers.json'),JSON.stringify({scheduler:{ollamaPerModel:3}}));
 assert.match(run(),/OLLAMA_NUM_PARALLEL=3/);
 fs.writeFileSync(path.join(dir,'Global','model-providers.json'),JSON.stringify({scheduler:{ollamaPerModel:0}}));assert.throws(run);
});

test('Parallel Off forces one while Stop and iGPU variants share the same configuration loader',{skip:process.platform!=='win32'},t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-ollama-switches-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 fs.mkdirSync(path.join(dir,'Global'));fs.writeFileSync(path.join(dir,'Global','model-providers.json'),JSON.stringify({scheduler:{ollamaPerModel:3}}));
 const run=(...args)=>execFileSync('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',path.resolve('UtilityScripts/Restart-Ollama-Parallel.ps1'),'-DataDirectory',dir,'-PrintOnly',...args],{encoding:'utf8'});
 assert.match(run('-ParallelOff'),/OLLAMA_NUM_PARALLEL=1/);
 assert.match(run('-IGpu','On'),/iGPU=On/);assert.match(run('-IGpu','Off'),/iGPU=Off/);assert.match(run('-Action','Stop'),/Action=Stop/);
});
test('restart and stop target only a verified isolated Ollama-like listener, preserving an unrelated listener',{skip:process.platform!=='win32',timeout:45000},async t=>{
 const {spawn}=await import('node:child_process');const net=await import('node:net');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-ollama-owned-'));const exe=path.join(dir,'ollama.exe'),marker=path.join(dir,'marker.txt');
 const code='using System; using System.IO; using System.Net; using System.Net.Sockets; using System.Threading; using System.Diagnostics; class Program { static void Main(string[] args) { if(args.Length==0||args[0]!="serve")return; var endpoint=Environment.GetEnvironmentVariable("OLLAMA_HOST"); int port=int.Parse(endpoint.Substring(endpoint.LastIndexOf(":")+1)); var listener=new TcpListener(IPAddress.Loopback,port);listener.Start();File.WriteAllText(Environment.GetEnvironmentVariable("NORI_TEST_OLLAMA_MARKER"),Process.GetCurrentProcess().Id+"|"+Environment.GetEnvironmentVariable("OLLAMA_NUM_PARALLEL"));while(true)Thread.Sleep(1000); } }';
 const source=path.join(dir,'fake.cs');fs.writeFileSync(source,code);
 execFileSync('powershell.exe',['-NoProfile','-Command',"Add-Type -Path '"+source.replace(/'/g,"''")+"' -OutputAssembly '"+exe.replace(/'/g,"''")+"' -OutputType ConsoleApplication"],{encoding:'utf8'});
 const free=net.createServer();await new Promise(r=>free.listen(0,'127.0.0.1',r));const port=free.address().port;await new Promise(r=>free.close(r));
 const other=net.createServer();await new Promise(r=>other.listen(0,'127.0.0.1',r));const otherPort=other.address().port;
 const env={...process.env,Path:dir+';'+(process.env.Path||process.env.PATH),OLLAMA_HOST:'127.0.0.1:'+port,OLLAMA_NUM_PARALLEL:'1',NORI_TEST_OLLAMA_MARKER:marker};
 fs.mkdirSync(path.join(dir,'Global'));fs.writeFileSync(path.join(dir,'Global','model-providers.json'),JSON.stringify({scheduler:{ollamaPerModel:3}}));
 const wait=async fn=>{for(let i=0;i<300;i++){try{const x=fn();if(x)return x;}catch{}await new Promise(r=>setTimeout(r,50));}throw Error('Timed out waiting for isolated Ollama fixture');};
 const first=spawn(exe,['serve'],{env,windowsHide:true});let restart;
 t.after(async()=>{try{if(first.exitCode===null)first.kill();if(restart?.exitCode===null)restart.kill();const pid=Number(fs.readFileSync(marker,'utf8').split('|')[0]);if(pid&&pid!==process.pid)try{process.kill(pid)}catch{}}catch{}await new Promise(r=>other.close(r));fs.rmSync(dir,{recursive:true,force:true,maxRetries:8,retryDelay:100});});
 const initial=await wait(()=>fs.readFileSync(marker,'utf8'));assert.match(initial,/\|1$/);
 const args=['-NoProfile','-ExecutionPolicy','Bypass','-File',path.resolve('UtilityScripts/Restart-Ollama-Parallel.ps1'),'-DataDirectory',dir];
 restart=spawn('powershell.exe',args,{env,windowsHide:true});let output='';restart.stdout.on('data',d=>output+=d);restart.stderr.on('data',d=>output+=d);
 const next=await wait(()=>{const s=fs.readFileSync(marker,'utf8');return s!==initial?s:null;}).catch(e=>{throw Error(e.message+' '+output);});
 assert.match(next,/\|3$/);assert.notEqual(next.split('|')[0],initial.split('|')[0]);
 const stopped=execFileSync('powershell.exe',[...args,'-Action','Stop'],{env,encoding:'utf8',timeout:20000});assert.match(stopped,/Verified local Ollama listener is stopped/);
 await wait(()=>restart.exitCode!==null);assert.equal(other.listening,true);assert.equal(other.address().port,otherPort);
});
