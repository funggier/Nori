import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {execFileSync,spawn} from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {listLocalComputerTools,invokeLocalComputer,closeLocalComputer} from '../Plugins/LocalComputer/vendor/nori-client.mjs';
import {PUBLIC_TOOL_NAMES} from '../Plugins/LocalComputer/vendor/modules/tool-surface.mjs';

const root=await fs.mkdtemp(path.join(import.meta.dirname,'local-computer-smoke-'));
const file=name=>path.join(root,name);
async function use(name,args={},success=true){
  const result=await invokeLocalComputer(name,args);
  assert.equal(!!result.isError,!success,`${name}: ${result.content?.[0]?.text}`);
  return result.content[0].text;
}
const json=async(...args)=>JSON.parse(await use(...args));

async function desktopSmoke(initial){
  const script=file('desktop-fixture.ps1');
  await fs.writeFile(script,String.raw`
param([string]$Root)
$ErrorActionPreference='Stop'
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class NoriFixtureDpi {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr context);
}
'@
try {
  if (-not [NoriFixtureDpi]::SetProcessDpiAwarenessContext([IntPtr]::new(-4))) { [void][NoriFixtureDpi]::SetProcessDPIAware() }
} catch { [void][NoriFixtureDpi]::SetProcessDPIAware() }
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$form=[Windows.Forms.Form]::new()
$form.Text='Nori LocalComputer input verification'
$form.ClientSize=[Drawing.Size]::new(440,260)
$form.StartPosition='CenterScreen'
$form.TopMost=$true
$box=[Windows.Forms.TextBox]::new()
$box.SetBounds(20,20,390,30)
$form.Controls.Add($box)
$box.Add_KeyDown({param($sender,$e)
  if ($e.Control -and $e.KeyCode -eq [Windows.Forms.Keys]::A) {
    $sender.SelectAll()
    $e.SuppressKeyPress=$true
  }
})
$panel=[Windows.Forms.Panel]::new()
$panel.SetBounds(20,85,390,145)
$panel.BackColor=[Drawing.Color]::LightBlue
$form.Controls.Add($panel)
$eventFile=Join-Path $Root 'events.txt'
$box.Add_TextChanged({[IO.File]::WriteAllText((Join-Path $Root 'text.txt'),$box.Text)})
$panel.Add_MouseDown({param($sender,$e);Add-Content $eventFile "down $($e.X) $($e.Y)"})
$panel.Add_MouseUp({param($sender,$e);Add-Content $eventFile "up $($e.X) $($e.Y)"})
$panel.Add_MouseWheel({param($sender,$e);Add-Content $eventFile "wheel $($e.Delta)"})
$form.Add_MouseWheel({param($sender,$e);Add-Content $eventFile "wheel $($e.Delta)"})
$form.Add_Shown({
  $form.Activate()
  $box.Focus() | Out-Null
  $a=$panel.PointToScreen([Drawing.Point]::new(35,45))
  $b=$panel.PointToScreen([Drawing.Point]::new(210,90))
  $edit=$box.PointToScreen([Drawing.Point]::new(35,10))
  $ready=@{hwnd=('0x{0:X}' -f $form.Handle.ToInt64());pid=$PID;ax=$a.X;ay=$a.Y;bx=$b.X;by=$b.Y;ex=$edit.X;ey=$edit.Y} | ConvertTo-Json -Compress
  [IO.File]::WriteAllText((Join-Path $Root 'ready.json'),$ready)
})
$timer=[Windows.Forms.Timer]::new()
$timer.Interval=60000
$timer.Add_Tick({$timer.Stop();$form.Close()})
$timer.Start()
[Windows.Forms.Application]::Run($form)
`);
  const child=spawn('powershell.exe',['-NoProfile','-STA','-ExecutionPolicy','Bypass','-File',script,root],{windowsHide:false});
  let stderr='';
  child.stderr.on('data',chunk=>{stderr+=chunk.toString();});
  try{
    let ready;
    for(let i=0;i<100&&!ready;i++){
      try{ready=JSON.parse(await fs.readFile(file('ready.json'),'utf8'));}catch(error){if(error.code!=='ENOENT')throw error;}
      if(!ready)await sleep(100);
    }
    assert.ok(ready,stderr||'WinForms fixture did not open');
    const {hwnd,pid,ax,ay,bx,by,ex,ey}=ready;
    const inspected=await use('get_window',{hwnd});
    assert.match(inspected,/Nori LocalComputer input verification/);
    assert.notEqual(JSON.parse(inspected).visible,false,`Fixture did not become visible: ${inspected}`);
    await use('mouse_click',{x:ex,y:ey,expected_hwnd:hwnd});
    const target={hwnd,expected_pid:pid};
    await use('type_text',{...target,text:'ทดสอบ'});
    assert.equal(await fs.readFile(file('text.txt'),'utf8'),'ทดสอบ');
    await use('key_combo',{...target,keys:['CTRL','A']});
    await use('key_press',{...target,key:'BACKSPACE'});
    await use('type_text',{...target,text:'Nori input'});
    assert.equal(await fs.readFile(file('text.txt'),'utf8'),'Nori input');
    assert.match(await use('mouse_click',{x:ax,y:ay,expected_hwnd:'0x1'},false),/POINT_WINDOW_MISMATCH/);
    const moved=await json('mouse_move',{x:ax,y:ay});
    assert.deepEqual([moved.after.x,moved.after.y],[ax,ay]);
    const dragged=await json('mouse_drag',{from_x:ax,from_y:ay,to_x:bx,to_y:by,expected_hwnd:hwnd,expected_destination_hwnd:hwnd});
    assert.deepEqual([dragged.cursor.x,dragged.cursor.y],[bx,by]);
    const events=await fs.readFile(file('events.txt'),'utf8');
    assert.match(events,/down\s+35\s+45/);
    assert.match(events,/up\s+210\s+90/);
    const wheel=await json('mouse_scroll',{x:bx,y:by,delta:120,expected_hwnd:hwnd});
    assert.equal(wheel.sent_inputs,1);
    await use('close_window',target);
  }finally{
    child.kill();
    if(initial.foreground_hwnd)await invokeLocalComputer('focus_window',{hwnd:initial.foreground_hwnd}).catch(()=>{});
    await invokeLocalComputer('mouse_move',{x:initial.cursor.x,y:initial.cursor.y}).catch(()=>{});
  }
}

const listener=net.createServer(socket=>socket.end());
try{
  const catalog=await listLocalComputerTools();
  assert.deepEqual(catalog.map(t=>t.name).sort(),[...PUBLIC_TOOL_NAMES].sort());
  const source=file('ต้นฉบับ');
  await use('create_directory',{path:source});
  await use('write_file',{path:path.join(source,'file.txt'),content:'hello Nori'});
  await use('edit_file',{path:path.join(source,'file.txt'),edits:[{oldText:'hello',newText:'testing'}]});
  assert.match(await use('search_files',{path:source,pattern:'*.txt'}),/file\.txt/);
  assert.match(await use('search_text',{path:source,query:'testing Nori'}),/testing Nori/);
  await use('copy_path',{source,destination:file('copy'),recursive:true});
  assert.equal(await use('read_text_file',{path:file('copy/file.txt')}),'testing Nori');
  await use('copy_path',{source:file('copy/file.txt'),destination:file('file-copy.txt')});
  await use('copy_path',{source:file('copy/file.txt'),destination:file('file-copy.txt')},false);
  await use('move_file',{source:file('copy/file.txt'),destination:file('copy/renamed.txt')});
  await use('delete_path',{path:file('copy')},false);
  assert.equal(await fs.readFile(file('copy/renamed.txt'),'utf8'),'testing Nori');
  assert.equal((await json('delete_path',{path:file('copy'),recursive:true})).removed,true);
  assert.equal((await json('delete_path',{path:file('file-copy.txt')})).removed,true);
  await assert.rejects(fs.stat(file('copy')),error=>error.code==='ENOENT');

  await fs.writeFile(file('package.json'),JSON.stringify({name:'fixture',version:'1',dependencies:{zod:'^3'},scripts:{test:'never executed'}}));
  await fs.writeFile(file('package-lock.json'),'{}');
  const pkg=await json('package_inspect',{path:root});
  assert.deepEqual(pkg.dependency_groups.dependencies.names,['zod']);
  assert.deepEqual(pkg.scripts,['test']);
  assert.deepEqual(pkg.lockfiles,['package-lock.json']);
  if(process.platform==='win32'){
    execFileSync('tar.exe',['-a','-cf',file('example.zip'),'-C',root,'package.json']);
    assert.deepEqual((await json('package_inspect',{path:file('example.zip')})).entries,['package.json']);
  }
  for(const name of ['system_info','cpu_info','memory_info','disk_info','network_interfaces'])assert.ok(await use(name));
  await new Promise(resolve=>listener.listen(0,'127.0.0.1',resolve));
  assert.match(await use('port_test',{host:'127.0.0.1',port:listener.address().port}),/true/i);
  const ssh=await json('ssh_list_targets');
  assert.deepEqual(ssh.targets,[]);
  assert.match(await use('ssh_run',{target:'unconfigured-test-target',command:'exit 0'},false),/not configured/);

  if(process.platform==='win32'){
    const initial=await json('desktop_state');
    assert.ok(initial.cursor.available&&initial.virtual_screen.width>0);
    if(process.argv.includes('--desktop'))await desktopSmoke(initial);
  }
  console.log(JSON.stringify({ok:true,catalog:catalog.length,desktopInput:process.argv.includes('--desktop'),fileOperations:true,packageInspection:true,hostAndNetwork:true}));
}finally{
  if(listener.listening)await new Promise(resolve=>listener.close(resolve));
  await closeLocalComputer();
  await fs.rm(root,{recursive:true,force:true});
}
