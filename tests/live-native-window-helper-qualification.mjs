import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import {spawn,spawnSync} from 'node:child_process';import {createRequire} from 'node:module';
const root=process.cwd(), helper=process.env.NORI_WINDOW_HELPER||path.join(root,'Runtime','Execution','NoriBrowserWindow.exe');
assert.equal(process.platform,'win32','Native Windows qualification only');
assert.ok(fs.existsSync(helper),'missing NoriBrowserWindow native helper');
fs.mkdirSync(path.join(root,'dist'),{recursive:true});process.env.PLAYWRIGHT_BROWSERS_PATH=process.env.NORI_TEST_BROWSER_DIR||path.join(root,'Runtime','Browsers');const d=fs.mkdtempSync(path.join(root,'dist','LiveNativeWindowQualification-')),profile=path.join(d,'Profile');
const req=createRequire(path.join(root,'Plugins','WebAccess','vendor','browser.mjs'));const {chromium}=req('playwright-core');
const exe=process.env.NORI_NATIVE_CHROME||chromium.executablePath();
const c=await chromium.launchPersistentContext(profile,{executablePath:exe,headless:false,viewport:null,args:['--no-first-run','--no-default-browser-check','--disable-background-networking','--disable-extensions','--window-size=900,650','--window-position=100,100']});
let cap;
try{
 const tab=c.pages()[0]??await c.newPage();await tab.setContent('<title>Nori Window Qualification</title><style>@keyframes change{0%{background:green}50%{background:blue}100%{background:green}}body{animation:change 1s infinite}</style><h1>Actual Chromium window</h1><input aria-label="fixture" value="">');await tab.waitForTimeout(1800);
 const ps=spawnSync('powershell.exe',['-NoProfile','-Command',"$p=$env:NORI_TEST_PROFILE;$rows=@(Get-CimInstance Win32_Process -Filter \"Name='chrome.exe'\"|Where-Object {$_.CommandLine -and $_.CommandLine.Contains($p) -and $_.CommandLine -notmatch '--type='});if($rows.Count-ne 1){exit 2};$rows[0].ProcessId"],{encoding:'utf8',env:{...process.env,NORI_TEST_PROFILE:profile},windowsHide:true,timeout:15000});
 assert.equal(ps.status,0);const pid=String(ps.stdout).trim();assert.match(pid,/^\d+$/);
 const probe=spawnSync(helper,['probe',pid],{encoding:'utf8',windowsHide:true,timeout:5000});assert.equal(probe.status,0,probe.stderr);const wnd=JSON.parse(probe.stdout);assert.ok(wnd.width>500&&wnd.height>400);assert.equal(String(wnd.pid),pid);
 const bad=spawnSync(helper,['input',pid,wnd.hwnd,'0'],{input:'text 0041\n',encoding:'utf8',windowsHide:true,timeout:5000});assert.notEqual(bad.status,0,'stale PID creation time must reject');
 cap=spawn(helper,['capture',pid,wnd.hwnd,wnd.created,'12'],{windowsHide:true,stdio:['ignore','pipe','pipe']});
 const frames=[];let buf=Buffer.alloc(0);let failure='';cap.stderr.on('data',b=>failure+=String(b));
 await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('No changing WGC frame: '+failure)),15000);cap.on('error',reject);cap.on('exit',code=>{clearTimeout(timer);if(frames.length<3)reject(Error('Capture exited '+code+' '+failure))});cap.stdout.on('data',data=>{buf=Buffer.concat([buf,data]);while(buf.length>=32){assert.equal(buf.toString('ascii',0,4),'NWF1');const size=buf.readUInt32LE(4),w=buf.readUInt32LE(8),h=buf.readUInt32LE(12);assert.ok(size>100&&size<4000000);if(buf.length<32+size)return;const data=Buffer.from(buf.subarray(32,32+size));buf=buf.subarray(32+size);assert.ok(w>500&&h>400);assert.equal(data[0],255);assert.equal(data[1],216);frames.push({data,w,h});if(frames.length===3){clearTimeout(timer);resolve()}}})});
 assert.ok(frames.some(f=>!f.data.equals(frames[0].data)),'actual captured frame changed');fs.writeFileSync(path.join(d,'native-window.jpg'),frames[1].data);
 // Real native new-tab click from the captured window's known Chrome tab strip, not Playwright.
 // Use UI Automation inside exact browser process to locate New Tab without touching the host cursor.
 const q=spawnSync('powershell.exe',['-NoProfile','-Command',"$ErrorActionPreference='Stop';Add-Type -AssemblyName UIAutomationClient;Add-Type -AssemblyName UIAutomationTypes;$e=[Windows.Automation.AutomationElement]::FromHandle([IntPtr][int64]$env:NORI_TEST_HWND);$rows=$e.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition);foreach($z in $rows){if($z.Current.Name -eq 'New Tab' -and $z.Current.ControlType.ProgrammaticName -eq 'ControlType.Button'){$b=$z.Current.BoundingRectangle;[pscustomobject]@{x=$b.X+$b.Width/2;y=$b.Y+$b.Height/2}|ConvertTo-Json -Compress;exit 0}};exit 3"],{encoding:'utf8',env:{...process.env,NORI_TEST_HWND:wnd.hwnd},windowsHide:true,timeout:15000});
 assert.equal(q.status,0,q.stderr);const p=JSON.parse(q.stdout);
 const inp=spawnSync(helper,['input',pid,wnd.hwnd,wnd.created],{input:'click '+Math.round(p.x)+' '+Math.round(p.y)+' 1\n',encoding:'utf8',windowsHide:true,timeout:5000});assert.equal(inp.status,0,inp.stderr);
 await tab.waitForTimeout(600);assert.equal(c.pages().length,2,'actual native new tab');
 console.log('NORI_NATIVE_WINDOW_HELPER_PASS',JSON.stringify({frames:frames.length,width:frames[0].w,height:frames[0].h,nativeNewTab:true,staleIdentityRejected:true,fixture:d}));
}finally{if(cap&&cap.exitCode===null&&cap.signalCode===null){const stopped=new Promise(r=>cap.once('close',r));cap.kill();await stopped}await c.close()}
