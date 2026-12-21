import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {createChatGPTMcpTunnelSettings} from '../src/core/chatgpt-mcp/tunnel-settings.js';

function fakeSpawn({code=0,result={configured:true,running:false},stderr=''}={}){
  let observed;
  const spawnImpl=(command,args,options)=>{
    const child=new EventEmitter();
    child.stdin=new PassThrough();child.stdout=new PassThrough();child.stderr=new PassThrough();
    child.kill=()=>{};
    let input='';
    child.stdin.setEncoding('utf8');
    child.stdin.on('data',chunk=>input+=chunk);
    child.stdin.on('end',()=>{
      observed={command,args,options,input};
      queueMicrotask(()=>{
        if(code===0)child.stdout.end(JSON.stringify(result)+'\n');
        else child.stdout.end('');
        child.stderr.end(stderr);
        child.emit('close',code);
      });
    });
    return child;
  };
  return {spawnImpl,observed:()=>observed};
}

test('ChatGPT-MCP tunnel manager sends credentials over stdin, never command arguments',async()=>{
  const fake=fakeSpawn({result:{configured:true,running:false,credential_provider:'windows-dpapi-current-user'}});
  const manager=createChatGPTMcpTunnelSettings({root:'C:\\Nori',spawnImpl:fake.spawnImpl});
  const result=await manager.save({tunnelId:'tunnel_12345678',organizationId:'org_123',apiKey:'secret-runtime-key'});
  assert.equal(result.configured,true);
  const call=fake.observed();
  assert.equal(call.args.at(-1),'Save');
  assert.equal(call.input.includes('secret-runtime-key'),true);
  assert.equal(call.args.join(' ').includes('secret-runtime-key'),false);
  assert.equal(call.options.cwd,'C:\\Nori');
});

test('ChatGPT-MCP status parses the structured PowerShell response',async()=>{
  const fake=fakeSpawn({result:{configured:true,running:true,process_id:1234}});
  const manager=createChatGPTMcpTunnelSettings({root:'C:\\Nori',spawnImpl:fake.spawnImpl});
  assert.deepEqual(await manager.status(),{configured:true,running:true,process_id:1234});
});

test('ChatGPT-MCP manager rejects non-string credentials before spawning PowerShell',async()=>{
  let called=false;
  const manager=createChatGPTMcpTunnelSettings({root:'C:\\Nori',spawnImpl:()=>{called=true;throw new Error('must not spawn');}});
  assert.throws(()=>manager.save({tunnelId:'valid-id-1234',organizationId:'org_123',apiKey:123}),/apiKey/);
  assert.equal(called,false);
});

test('ChatGPT-MCP manager surfaces PowerShell failures without treating them as success',async()=>{
  const fake=fakeSpawn({code:1,stderr:'TUNNEL_RUNNING: Stop first.'});
  const manager=createChatGPTMcpTunnelSettings({root:'C:\\Nori',spawnImpl:fake.spawnImpl});
  await assert.rejects(manager.clear(),error=>error.status===409&&/TUNNEL_RUNNING/.test(error.message));
});
