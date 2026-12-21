import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {createApp} from '../src/server.js';
import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';

test('ChatGPT-MCP Tunnel settings are local-only, never return API keys, and expose lifecycle actions',async()=>{
  const folder=fs.mkdtempSync(path.join(os.tmpdir(),'nori-chatgpt-mcp-tunnel-http-'));
  const calls=[];
  let state={configured:false,credential_present:false,running:false,tunnel_id:'',organization_id:'',mcp_port:8899};
  const tunnel={
    async status(){calls.push('status');return state;},
    async save(value){calls.push('save');assert.equal(value.apiKey,'secret-test-key');state={configured:true,credential_present:true,running:false,tunnel_id:value.tunnelId,organization_id:value.organizationId,mcp_port:value.mcpPort};return state;},
    async clear(){calls.push('clear');state={configured:false,credential_present:false,running:false,tunnel_id:'',organization_id:''};return state;},
    async start(){calls.push('start');state={...state,running:true,process_id:1234};return state;},
    async stop(){calls.push('stop');state={...state,running:false,process_id:null};return state;}
  };
  const backend={base:'mock://provider',async catalog(){return {online:true,models:[]};},definitionsForUi(){return [];},close(){}};
  const app=createApp({dataDir:path.join(folder,'Data'),modelBackend:backend,enableAutomaticMemory:false,enableChatGPTMcp:true,chatgptMcpTunnelSettings:tunnel});
  try{
    const port=await listenFetchSafe(app.server,'127.0.0.1');
    const base='http://127.0.0.1:'+port+'/api/chatgpt-mcp/tunnel';
    const mcpPort=await new Promise(resolve=>{const probe=net.createServer();probe.listen(0,'127.0.0.1',()=>{const value=probe.address().port;probe.close(()=>resolve(value));});});
    const get=await fetch(base+'/settings');
    assert.equal(get.status,200);
    assert.equal((await get.json()).settings.configured,false);
    const save=await fetch(base+'/settings',{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({tunnelId:'tunnel_12345678',organizationId:'org_123',apiKey:'secret-test-key',mcpPort})});
    assert.equal(save.status,200);
    const saveText=await save.text();
    assert.equal(saveText.includes('secret-test-key'),false);
    assert.equal(JSON.parse(saveText).settings.configured,true);
    assert.equal(JSON.parse(saveText).settings.running,true,'saving complete settings connects the tunnel automatically');
    assert.equal(JSON.parse(saveText).connectionError,'');
    assert.equal(app.mcpServer.address().port,mcpPort,'saving the Settings port rebinds the MCP listener immediately');
    for(const action of ['start','stop']){
      const response=await fetch(base+'/runtime',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action})});
      assert.equal(response.status,200);
    }
    const clear=await fetch(base+'/clear',{method:'POST',headers:{'content-type':'application/json'},body:'{}'});
    assert.equal(clear.status,200);
    assert.equal(JSON.parse(await clear.text()).settings.configured,false);
    assert.deepEqual(calls,['status','save','status','start','status','stop','clear']);
  }finally{
    await new Promise(resolve=>app.server.close(resolve));
    fs.rmSync(folder,{recursive:true,force:true});
  }
});
test('startup tunnel auto-connect retries until the launcher publishes verified Nori process state',async()=>{
  const folder=fs.mkdtempSync(path.join(os.tmpdir(),'nori-chatgpt-mcp-startup-'));
  const dataDir=path.join(folder,'Data');
  const tunnelDir=path.join(dataDir,'Runtime','ChatGPT-MCP-Tunnel');
  fs.mkdirSync(tunnelDir,{recursive:true});
  fs.writeFileSync(path.join(tunnelDir,'connection.json'),JSON.stringify({version:1,tunnel_id:'tunnel_startup_123',organization_id:'org_startup_123'}));
  let starts=0,statuses=0;
  const tunnel={
    async status(){statuses++;return {configured:true,credential_present:true,running:false,mcp_port:8899};},
    async start(){
      starts++;
      if(starts<3)throw Object.assign(new Error('NORI_NOT_RUNNING: launcher has not published process identity yet'),{status:503});
      return {configured:true,running:true,process_id:4321};
    },
    async stop(){return {configured:true,running:false};},
    async save(){throw new Error('not used');},
    async clear(){throw new Error('not used');}
  };
  const backend={base:'mock://provider',async catalog(){return {online:true,models:[]};},definitionsForUi(){return [];},close(){}};
  const app=createApp({dataDir,modelBackend:backend,enableAutomaticMemory:false,enableChatGPTMcp:true,chatgptMcpTunnelSettings:tunnel});
  try{
    await listenFetchSafe(app.server,'127.0.0.1');
    const deadline=Date.now()+5000;
    while(starts<3&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,25));
    assert.equal(starts,3,'startup should retry transient launcher-state readiness failures');
    assert.ok(statuses>=3,'status must be checked before each connection attempt');
  }finally{
    await new Promise(resolve=>app.server.close(resolve));
    fs.rmSync(folder,{recursive:true,force:true});
  }
});