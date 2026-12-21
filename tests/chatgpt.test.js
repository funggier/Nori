import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {createApp} from '../src/server.js';
import {chatGPTCredentialFile} from '../src/core/chatgpt-credentials.js';
import {authScope,fixture,id,issuer,model} from './chatgpt-fixture.js';

const path='/api/providers/chatgpt/account';
async function runApp(t,mock){
  const dataDir=mkdtempSync(join(tmpdir(),'nori-chatgpt-'));
  const apps=[];
  async function start(){
    const app=createApp({enableUnderstandingLifecycle:false,dataDir,chatGPTFetch:mock.fetch,openRouterKey:'',openCodeKey:'',
      modelBackend:{models:async()=>[{id:'local-model',name:'Local'}]},enableAutomaticMemory:false});
    apps.push(app);
    await listenFetchSafe(app.server);
    const origin='http://127.0.0.1:'+app.server.address().port;
    const api=(route,body,headers={})=>fetch(origin+route,{headers:{...headers,
      ...(body?{'Content-Type':'application/json'}:{})},
      ...(body?{method:'POST',body:JSON.stringify(body)}:{})});
    return {app,api};
  }
  t.after(async()=>{
    for(const app of apps){
      if(app.server.listening)await new Promise(resolve=>app.server.close(resolve));
      await app.memory.close();
    }
    rmSync(dataDir,{recursive:true,force:true,maxRetries:5,retryDelay:100});
  });
  return {...await start(),dataDir,start};
}

async function begin(api,mock,body={action:'signin'}){
  const response=await api(path,body);
  assert.equal(response.status,200);
  const link=new URL((await response.json()).url);
  assert.equal(link.origin,issuer);
  assert.equal(link.searchParams.get('code_challenge_method'),'S256');
  assert.equal(link.searchParams.get('scope'),authScope);
  mock.nonce=link.searchParams.get('nonce');
  return link;
}
function callback(link,changes={}){
  const uri=new URL(link.searchParams.get('redirect_uri'));
  assert.equal(uri.hostname,'127.0.0.1');
  assert.equal(uri.pathname,'/auth/callback');
  uri.search=new URLSearchParams({code:'mock-code',state:link.searchParams.get('state'),client_id:id,...changes});
  return fetch(uri);
}

test('ChatGPT links through browser callback, keeps old providers and runs streamed Chat and tool rounds',async t=>{
  const mock=fixture();
  const {app,api,dataDir,start}=await runApp(t,mock);
  const before=await (await api('/api/models')).json();
  assert.deepEqual(before.providers.map(source=>source.id),['ollama','openrouter','opencode','chatgpt','chatgpt-mcp']);
  assert.equal(before.providers.at(-1).available,false);
  assert.deepEqual(before.models.map(item=>item.id),['local-model']);
  assert.equal((await api(path,{action:'signin'},{Origin:'https://outside.invalid'})).status,403);
  const link=await begin(api,mock);
  assert.equal(link.searchParams.get('client_id'),'dynamic_agent_client');
  assert.equal(link.searchParams.get('agent_name_hint'),'Nori');
  assert.match(link.searchParams.get('ext_agent_host_id'),/^urn:uuid:/);
  await (await callback(link,{state:'rejected'})).text();
  assert.equal(mock.codeRequests.length,0);
  const result=await callback(link);
  assert.equal(result.status,200);
  assert.equal(result.headers.get('cache-control'),'no-store');
  assert.doesNotMatch(await result.text(),/test-secret|mock-code/);
  assert.equal(mock.codeRequests[0].redirect_uri,link.searchParams.get('redirect_uri'));
  assert.equal(createHash('sha256').update(mock.codeRequests[0].code_verifier).digest('base64url'),
    link.searchParams.get('code_challenge'));
  const account=await (await api(path)).text();
  assert.match(account,/"sharing":true/);
  assert.match(account,/"allowLan":false/);
  assert.equal((await (await api(path,{action:'lan',enabled:true})).json()).allowLan,true);
  assert.doesNotMatch(account,/test-secret|code_verifier|refresh_token|test-user/);

  const catalog=await Promise.all([api('/api/models?refresh=1'),api('/api/models?refresh=1')]);
  const models=await catalog[0].json();
  await catalog[1].arrayBuffer();
  assert.deepEqual(models.models.map(item=>item.id),['local-model',model]);
  assert.equal(mock.refreshRequests.length,1);
  const saved=chatGPTCredentialFile(dataDir).read();
  assert.equal(saved.profiles[0].token.refresh,'test-secret-refresh-2');
  if(process.platform==='win32')assert.ok(!readFileSync(join(dataDir,'credentials','chatgpt.json')).includes('test-secret'));

  const group=app.store.createGroup('ChatGPT integration test');
  const session=app.store.createSession(group.id,'Chat');
  const chat='/api/groups/'+group.id+'/sessions/'+session.id+'/chat';
  const use=async(useTools)=>await (await api(chat,{model,useTools,content:'Test current model',
    maxTokens:128,requestId:randomUUID()})).text();
  assert.match(await use(false),/Nori ChatGPT works/);
  assert.match(await use(true),/Tool round completed/);
  assert.equal(app.store.getSession(group.id,session.id).provider,'chatgpt');

  mock.limit=true;
  assert.match(await use(false),/Manage usage/);
  mock.limit=false;
  mock.noComplete=true;
  assert.match(await use(false),/ปิดการเชื่อมต่อก่อนส่งคำตอบครบ/);
  await new Promise(resolve=>app.server.close(resolve));
  const reopened=await start();
  const afterRestart=await (await reopened.api(path)).json();
  assert.equal(afterRestart.sharing,true);
  const signedOut=await (await reopened.api(path,{action:'signout'})).json();
  assert.equal(signedOut.connected,false);
  assert.equal(signedOut.allowLan,false);
  assert.equal(signedOut.activeId,id);
  assert.equal(mock.revoke[0].token,'test-secret-refresh-2');
});

test('ChatGPT retains identity without plan rights and rejects mismatched callback or account',async t=>{
  const mock=fixture();
  mock.scope='openid profile email';
  mock.lifetime=1800;
  const {api}=await runApp(t,mock);
  const first=await begin(api,mock);
  assert.equal((await callback(first)).status,200);
  const account=await (await api(path)).json();
  assert.equal(account.connected,true);
  assert.equal(account.sharing,false);
  assert.deepEqual((await (await api('/api/models?refresh=1')).json()).models.map(m=>m.id),['local-model']);
  const again=await begin(api,mock);
  assert.equal(again.searchParams.get('client_id'),id);
  assert.equal(again.searchParams.get('prompt'),'consent');
  assert.equal(again.searchParams.get('ext_agent_host_id'),first.searchParams.get('ext_agent_host_id'));
  assert.equal((await callback(again,{client_id:'oaiapp_mismatched'})).status,400);
  assert.equal(mock.codeRequests.length,1);
  mock.subject='a-different-account';
  mock.scope=authScope;
  const wrong=await begin(api,mock);
  assert.equal((await callback(wrong)).status,400);
  assert.equal((await (await api(path)).json()).sharing,false);
});

test('ChatGPT keeps a registered client after expired authorization code',async t=>{
  const mock=fixture();
  mock.codeFailure=true;
  const {api}=await runApp(t,mock);
  const first=await begin(api,mock);
  assert.equal((await callback(first)).status,400);
  mock.codeFailure=false;
  const retry=await begin(api,mock);
  assert.equal(retry.searchParams.get('client_id'),id);
  assert.equal(retry.searchParams.has('agent_name_hint'),false);
  assert.equal((await callback(retry)).status,200);
});
