import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createApp} from '../src/server.js';
import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';

test('ChatGPT-MCP Tunnel settings are local-only, never return API keys, and expose lifecycle actions',async()=>{
  const folder=fs.mkdtempSync(path.join(os.tmpdir(),'nori-chatgpt-mcp-tunnel-http-'));
  const calls=[];
  let state={configured:false,credential_present:false,running:false,tunnel_id:'',organization_id:''};
  const tunnel={
    async status(){calls.push('status');return state;},
    async save(value){calls.push('save');assert.equal(value.apiKey,'secret-test-key');state={configured:true,credential_present:true,running:false,tunnel_id:value.tunnelId,organization_id:value.organizationId};return state;},
    async clear(){calls.push('clear');state={configured:false,credential_present:false,running:false,tunnel_id:'',organization_id:''};return state;},
    async start(){calls.push('start');state={...state,running:true,process_id:1234};return state;},
    async stop(){calls.push('stop');state={...state,running:false,process_id:null};return state;}
  };
  const backend={base:'mock://provider',async catalog(){return {online:true,models:[]};},definitionsForUi(){return [];},close(){}};
  const app=createApp({dataDir:path.join(folder,'Data'),modelBackend:backend,enableAutomaticMemory:false,chatgptMcpTunnelSettings:tunnel});
  try{
    const port=await listenFetchSafe(app.server,'127.0.0.1');
    const base='http://127.0.0.1:'+port+'/api/chatgpt-mcp/tunnel';
    const get=await fetch(base+'/settings');
    assert.equal(get.status,200);
    assert.equal((await get.json()).settings.configured,false);
    const save=await fetch(base+'/settings',{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({tunnelId:'tunnel_12345678',organizationId:'org_123',apiKey:'secret-test-key'})});
    assert.equal(save.status,200);
    const saveText=await save.text();
    assert.equal(saveText.includes('secret-test-key'),false);
    assert.equal(JSON.parse(saveText).settings.configured,true);
    for(const action of ['start','stop']){
      const response=await fetch(base+'/runtime',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action})});
      assert.equal(response.status,200);
    }
    const clear=await fetch(base+'/clear',{method:'POST',headers:{'content-type':'application/json'},body:'{}'});
    assert.equal(clear.status,200);
    assert.equal(JSON.parse(await clear.text()).settings.configured,false);
    assert.deepEqual(calls,['status','save','start','stop','clear']);
  }finally{
    await new Promise(resolve=>app.server.close(resolve));
    fs.rmSync(folder,{recursive:true,force:true});
  }
});
