import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {registerWindowControlTools} from '../Plugins/LocalComputer/vendor/modules/window-control.mjs';

test('native dialog inspection reads exact window text and buttons without inspecting editable fields', {skip:process.platform!=='win32',timeout:20000}, async t=>{
 const handlers=new Map();registerWindowControlTools({tool(name,description,schema,fn){handlers.set(name,{schema,fn})}}, {shell:{maxTimeoutSeconds:15,maxOutputChars:64000}});
 const worker=spawn('powershell.exe',['-NoProfile','-NonInteractive','-File',path.resolve('tests/fixtures/native-dialog-noactivate.ps1')],{windowsHide:true,stdio:['ignore','pipe','pipe']});
 t.after(()=>{if(worker.exitCode===null)worker.kill()});
 const hwnd=await new Promise((resolve,reject)=>{
  let buf='',err='';worker.stderr.on('data',b=>err+=b);worker.stdout.on('data',b=>{buf+=b;if(buf.includes('\n')){const value=buf.trim().split(/\r?\n/)[0];if(/^\d+$/.test(value))resolve(value);else reject(Error(buf));}});
  worker.once('error',reject);worker.once('exit',code=>reject(Error('fixture exited '+code+' '+err)));
 });
 const observation=handlers.get('inspect_window_dialog');assert.ok(observation);
 assert.equal(observation.schema.expected_pid.safeParse(undefined).success,false);
 const value=await observation.fn({hwnd,expected_pid:worker.pid});assert.notEqual(value.isError,true,value.content[0].text);
 const data=JSON.parse(value.content[0].text);assert.equal(data.status,'dialog_observed');assert.equal(data.window.title,'Nori Dialog Test');assert.equal(data.window.pid,worker.pid);assert.equal(data.dispatched,false);assert.equal(data.window.foreground,false);
 assert.deepEqual(data.controls.map(c=>c.label),['Nori test notification','Acknowledge']);assert.ok(!JSON.stringify(data).includes('PRIVATE-FIXTURE'));
 const wrong=await observation.fn({hwnd,expected_pid:worker.pid+1});assert.equal(wrong.isError,true);assert.match(wrong.content[0].text,/WINDOW_IDENTITY_MISMATCH/);
});