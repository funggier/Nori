import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {createRequire} from 'node:module';
import {createApp} from '../src/server.js';
import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
const runtime=path.resolve('Runtime/Browsers');
if(!fs.existsSync(runtime)){console.log('CHATGPT_MCP_READINESS_UI_SKIPPED browser runtime not installed');process.exit(0);}
process.env.PLAYWRIGHT_BROWSERS_PATH=runtime;
const require=createRequire(path.resolve('Plugins/WebAccess/vendor/package.json'));
const {chromium}=require('playwright-core');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-mcp-readiness-ui-'));
let state={configured:false,credential_present:false,running:false,ready:false,mcp_port:8899};
let started=false,afterStart=0;
const tunnel={
  async status(){
    if(started&&++afterStart>=3)state={...state,running:true,ready:true,readiness_reason:'control_plane_health_verified'};
    return state;
  },
  async save(value){state={...state,configured:true,credential_present:true,mcp_port:value.mcpPort,running:false,ready:false};return state},
  async start(){started=true;state={...state,running:true,ready:false,process_id:987,readiness_reason:'control_plane_not_ready'};throw Error('TUNNEL_READINESS_FAILED: transient earlier probe');},
  async stop(){state={...state,running:false,ready:false};return state;}
};
const backend={base:'mock://no-model',models:async()=>[],catalog:async()=>({online:true,models:[]}),definitionsForUi:()=>[],chat:async()=>{throw Error('Settings should not invoke a model')}};
const app=createApp({dataDir:path.join(dir,'Data'),modelBackend:backend,enableAutomaticMemory:false,enableChatGPTMcp:true,chatgptMcpTunnelSettings:tunnel});
let browser;
try{
  const port=await listenFetchSafe(app.server,'127.0.0.1');
  const mcpPort=await new Promise(resolve=>{const socket=net.createServer();socket.listen(0,'127.0.0.1',()=>{const p=socket.address().port;socket.close(()=>resolve(p));});});
  browser=await chromium.launch({headless:true});
  const page=await browser.newPage();
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto('http://127.0.0.1:'+port,{waitUntil:'domcontentloaded'});
  await page.locator('#settingsBtn').click();
  await page.getByRole('button',{name:'ChatGPT-MCP Tunnel',exact:true}).click();
  const panel=page.locator('#dialogContent [data-connection-state]');
  await panel.waitFor();
  await panel.evaluate(el=>{el.dataset.testMarker='same-panel';});
  await page.getByLabel('Tunnel ID').fill('fixture_tunnel');
  await page.getByLabel('Organization ID').fill('fixture_org');
  await page.getByLabel('Runtime API Key').fill('fixture-secret');
  await page.getByLabel('MCP Server Port').fill(String(mcpPort));
  await page.getByRole('button',{name:'บันทึก',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('#dialogContent [data-connection-state]')?.dataset.connectionState==='running_not_ready');
  assert.match(await panel.textContent(),/not ready/i);
  await page.waitForFunction(()=>document.querySelector('#dialogContent [data-connection-state]')?.dataset.connectionState==='ready',null,{timeout:20000});
  assert.equal(await panel.getAttribute('data-test-marker'),'same-panel','same Settings panel must update without reopen');
  assert.match(await panel.textContent(),/health verified/i);
  assert.doesNotMatch(await panel.textContent(),/failed|transient earlier probe/i);
  assert.deepEqual(errors,[]);
  console.log('CHATGPT_MCP_READINESS_UI_PASS same Settings panel moved from running_not_ready to verified ready');
}finally{
  await browser?.close();
  if(app.server.listening)await new Promise(done=>app.server.close(done));
  if(app.mcpServer?.listening)await new Promise(done=>app.mcpServer.close(done));
  for(const key of ['autoMemory','autoRollover','groupContinuity','memory','tools','creativeTools','webTools','epiweaveBroker'])await app[key]?.close?.();
  fs.rmSync(dir,{recursive:true,force:true,maxRetries:8,retryDelay:100});
}
