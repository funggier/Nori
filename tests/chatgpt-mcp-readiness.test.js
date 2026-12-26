import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {createApp} from '../src/server.js';
import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';

test('save reconciles transient connection failure against observed ready tunnel status',async t=>{
  const folder=fs.mkdtempSync(path.join(os.tmpdir(),'nori-mcp-readiness-'));
  let state={configured:false,running:false,ready:false};
  const tunnel={
    async status(){return state;},
    async save(value){state={configured:true,running:false,ready:false,mcp_port:value.mcpPort};return state;},
    async start(){state={...state,running:true,ready:true,process_id:1234,readiness_reason:'verified'};throw new Error('TUNNEL_READINESS_FAILED: earlier probe timed out');},
    async stop(){state={...state,running:false,ready:false};return state;}
  };
  const backend={base:'mock://provider',async catalog(){return {online:true,models:[]};},definitionsForUi(){return []},close(){}};
  const app=createApp({dataDir:path.join(folder,'Data'),modelBackend:backend,enableAutomaticMemory:false,enableChatGPTMcp:true,chatgptMcpTunnelSettings:tunnel});
  t.after(async()=>{
    if(app.server.listening)await new Promise(resolve=>app.server.close(resolve));
    if(app.mcpServer?.listening)await new Promise(resolve=>app.mcpServer.close(resolve));
    for(const key of ['autoMemory','autoRollover','groupContinuity','memory','tools','creativeTools','webTools','epiweaveBroker'])await app[key]?.close?.();
    fs.rmSync(folder,{recursive:true,force:true,maxRetries:8,retryDelay:100});
  });
  const port=await listenFetchSafe(app.server,'127.0.0.1');
  const mcpPort=await new Promise(resolve=>{const probe=net.createServer();probe.listen(0,'127.0.0.1',()=>{const value=probe.address().port;probe.close(()=>resolve(value));});});
  const base='http://127.0.0.1:'+port+'/api/chatgpt-mcp/tunnel';
  const response=await fetch(base+'/settings',{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({tunnelId:'fixture_tunnel',organizationId:'fixture_org',apiKey:'fixture-key',mcpPort})});
  const result=await response.json();
  assert.equal(response.status,200);
  assert.equal(result.settings.ready,true);
  assert.equal(result.connectionError,'','fresh affirmative readiness must supersede a stale startup error');
  assert.equal(result.settings.connectionState,'ready');
  assert.ok(result.settings.observedAt);
  state={...state,ready:false,readiness_reason:'control_plane_poll_not_ready'};
  const polled=(await (await fetch(base+'/settings')).json()).settings;
  assert.equal(polled.running,true);
  assert.equal(polled.connectionState,'running_not_ready','process running alone is not verified connectivity');
});
