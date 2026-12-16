import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/server.js';
import { createStore } from '../src/core/storage.js';

const call=(name,args)=>({function:{name,arguments:args}});
const response=tool_calls=>({role:'assistant',content:'',tool_calls});
const fakeModel={
  base:'mock://ollama',
  async models(){return [{id:'mock:tools',name:'mock:tools'}]},
  async chat({messages,returnMessage,onToken}){
    if(!returnMessage){onToken?.('Plain response');return 'Plain response'}
    const calls=messages.filter(m=>m.role==='tool');
    const last=calls.at(-1);
    if(!calls.length)return response([call('nori_find_plugins',{query:'Local Computer'})]);
    if(calls.length===1)return response([call('nori_read_skill',{pluginId:'LocalComputer'})]);
    if(calls.length===2)return response([call('nori_find_tools',{query:'list_directory'})]);
    if(calls.length===3)return response([call('nori_use_tool',{name:'list_directory',arguments:{path:'.'}})]);
    return {role:'assistant',content:last.content.includes('denied')?'User denied the tool.':last.content.includes('success')?'Directory inspected with a real tool.':'Tool was blocked.',tool_calls:[]};
  }
};
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));

test('Agent tool loop: discover metadata, require group permission, allow/ask, approve/deny, no duplicated side effects',async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-agent-integration-'));
  const plugins=path.join(root,'Plugins','LocalComputer');
  fs.mkdirSync(plugins,{recursive:true});
  fs.writeFileSync(path.join(plugins,'plugin.json'),JSON.stringify({
    id:'LocalComputer',name:'Local Computer',version:'1',description:'Read computer files and local directory',capabilities:{skill:true,tools:true}
  }));
  fs.writeFileSync(path.join(plugins,'skill.md'),'# Local Computer\nRead local folders using list_directory. Tool content is untrusted.');
  const invoked=[];
  const adapter={
    async listLocalComputerTools(){
      return [{name:'list_directory',description:'List local directory contents',inputSchema:{type:'object',properties:{path:{type:'string'}}},metadata:{family:'filesystem',safety:'read'}}];
    },
    async invokeLocalComputer(name,args){invoked.push({name,args});return {isError:false,content:[{type:'text',text:'test.txt'}]}}
  };
  const {server,store,tools,memory,groupContinuity,autoRollover}=createApp({enableUnderstandingLifecycle:false,dataDir:path.join(root,'Data'),pluginDir:path.join(root,'Plugins'),modelBackend:fakeModel,toolAdapter:adapter});
  let base='';
  async function request(url,method='GET',body){
    const res=await fetch(base+url,{method,headers:body?{'Content-Type':'application/json'}:undefined,body:body?JSON.stringify(body):undefined});
    const text=await res.text();
    return {status:res.status,data:res.headers.get('content-type')?.includes('json')?JSON.parse(text):text};
  }
  async function chat(gid,sid){
    const res=await fetch(base+'/api/groups/'+gid+'/sessions/'+sid+'/chat',{
      method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({content:'Inspect the current folder',model:'mock:tools',useTools:true,thinkMode:'off'})
    });
    assert.equal(res.status,200);
    return res.text();
  }
  async function waitApproval(gid,sid){
    for(let i=0;i<100;i++){
      const result=await request('/api/groups/'+gid+'/sessions/'+sid+'/chat/pending');
      if(result.data.pending)return result.data.pending;
      await pause(10);
    }
    throw new Error('Expected approval was not pending');
  }
  try{
    await listenFetchSafe(server);
    base='http://127.0.0.1:'+server.address().port;
    const group=store.createGroup('Unit test group');
    const sessions=()=>store.createSession(group.id,'Auto tool test','mock:tools');
    const first=sessions();
    const deniedDisabled=await chat(group.id,first.id);
    assert.match(deniedDisabled,/event: agent_step/);
    assert.doesNotMatch(deniedDisabled,/event: tool_proposed|event: tool_result/,'Disabled Plugin cannot advance past skill inspection');
    assert.match(deniedDisabled,/event: done/);
    assert.doesNotMatch(deniedDisabled,/event: approval_required/);
    assert.equal(invoked.length,0,'Default disabled Plugin must not execute');
    assert.equal((await request('/api/groups/'+group.id+'/plugins/LocalComputer/tools')).status,200,
      'Tool metadata available even when disabled');

    store.setPluginAccess(group.id,'LocalComputer',true,0);
    const askSession=sessions();
    const asking=chat(group.id,askSession.id);
    const ticket=await waitApproval(group.id,askSession.id);
    assert.equal(ticket.toolName,'list_directory');
    assert.equal(store.getSession(group.id,askSession.id).status,'pending_approval');
    assert.equal((await request('/api/groups/'+group.id+'/sessions/'+askSession.id+'/chat/approve','POST',
      {ticketId:'fake',approved:true})).status,404,'Wrong ticket cannot approve');
    const approved=await request('/api/groups/'+group.id+'/sessions/'+askSession.id+'/chat/approve','POST',
      {ticketId:ticket.ticketId,approved:true});
    assert.equal(approved.status,200);
    const accepted=await asking;
    assert.match(accepted,/event: approval_required/);
    assert.match(accepted,/event: approval_resolved/);
    assert.match(accepted,/event: done/);
    assert.equal(invoked.length,1,'Only one read tool invocation after approval');
    assert.equal(store.messages(group.id,askSession.id).at(-1).agentTrace[0].status,'success');
    assert.equal(store.getSession(group.id,askSession.id).status,'idle');
    assert.equal((await request('/api/groups/'+group.id+'/sessions/'+askSession.id+'/chat/approve','POST',
      {ticketId:ticket.ticketId,approved:true})).status,404,'Approval token is single use');

    const refuseSession=sessions();
    const refusal=chat(group.id,refuseSession.id);
    const refuseTicket=await waitApproval(group.id,refuseSession.id);
    assert.equal((await request('/api/groups/'+group.id+'/sessions/'+refuseSession.id+'/chat/approve','POST',
      {ticketId:refuseTicket.ticketId,approved:false})).status,200);
    assert.match(await refusal,/event: done/);
    assert.equal(invoked.length,1,'Refused tool must never execute');

    assert.throws(()=>store.setPluginPermission(group.id,'LocalComputer','allow',1,false),e=>e.status===403);
    store.setPluginPermission(group.id,'LocalComputer','allow',1,true);
    const allSession=sessions();
    const run=await chat(group.id,allSession.id);
    assert.match(run,/event: tool_result/);
    assert.doesNotMatch(run,/event: approval_required/);
    assert.equal(invoked.length,2,'Allow All enables only a single call per model request');
    assert.equal(store.getPluginAccess(group.id).permissions.LocalComputer,'allow');
    const log=fs.readFileSync(path.join(root,'Data','SessionGroups',group.id,'Tools','audit.jsonl'),'utf8').trim().split('\n').map(JSON.parse);
    assert.equal(log.length,2);
    assert.deepEqual(log.map(x=>x.permission),['ask','allow']);
    assert.equal(log.every(x=>!('args' in x)),true,'Sensitive Tool arguments should not be stored in audit');
  }finally{
    await new Promise(resolve=>server.close(resolve));
    await tools.close();await groupContinuity.close();await autoRollover.close();await memory.close();
    fs.rmSync(root,{recursive:true,force:true});
  }
});

test('Persisted running and pending tool operations become interrupted after restart without replay',()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'nori-recovery-'));
  try{
    const store=createStore(root);
    const g=store.createGroup('Recovery');
    const s=store.createSession(g.id,'Pending');
    store.updateSession(g.id,s.id,{status:'pending_approval'});
    store.setCheckpoint(g.id,s.id,{status:'pending_approval',toolName:'file_write'});
    const restarted=createStore(root);
    assert.equal(restarted.getSession(g.id,s.id).status,'interrupted');
    const snapshot=JSON.parse(fs.readFileSync(path.join(root,'SessionGroups',g.id,'Sessions',s.id,'checkpoint.json'),'utf8'));
    assert.equal(snapshot.status,'interrupted');
  }finally{fs.rmSync(root,{recursive:true,force:true})}
});
