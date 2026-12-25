import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createStore } from '../src/core/storage.js';
import { createPluginRegistry } from '../src/core/plugins.js';
import { createApp } from '../src/server.js';

function temp() {return fs.mkdtempSync(path.join(os.tmpdir(),'nori-test-'));}
const remove = folder=>fs.rmSync(folder,{recursive:true,force:true});

test('separate SessionGroups, sessions, messages and persistent restart', () => {
  const folder=temp();
  try {
    const st=createStore(folder);
    const a=st.createGroup('Alpha','Goal A'),b=st.createGroup('Beta');
    const sa=st.createSession(a.id,'Session A','qwen3:4b'),sb=st.createSession(b.id,'Session B');
    st.addMessage(a.id,sa.id,'user','hello');
    st.addMessage(a.id,sa.id,'assistant','world',{provider:'ollama',model:'qwen3:4b'});
    assert.equal(st.listGroups().length,2);
    assert.equal(st.listSessions(a.id).length,1);
    assert.equal(st.messages(b.id,sb.id).length,0);
    assert.equal(st.messages(a.id,sa.id).length,2);
    assert.throws(()=>st.messages(b.id,sa.id),/Session not found/);
    assert.throws(()=>st.getGroup('../../etc'),/Invalid group ID/);
    const after=createStore(folder);
    assert.equal(after.messages(a.id,sa.id)[1].content,'world');
    assert.equal(after.getSession(a.id,sa.id).model,'qwen3:4b');
  }finally{remove(folder);}
});

test('identical Assistant final promotes its exact response milestone without duplicating history',()=>{
  const folder=temp();
  try{
    const store=createStore(folder),group=store.createGroup('Milestones'),session=store.createSession(group.id,'Chat','mock');
    const ticketId='11111111-1111-4111-8111-111111111111',attemptId='22222222-2222-4222-8222-222222222222';
    store.addMessage(group.id,session.id,'user','hello',{chatTicketId:ticketId,chatAttemptId:attemptId});
    const milestone=store.addMessage(group.id,session.id,'assistant','Same answer',{status:'milestone',chatTicketId:ticketId,chatAttemptId:attemptId,
      attachments:[{id:'attachment-one',name:'one.txt'}]});
    const completed=store.completeAssistantMessage(group.id,session.id,'Same answer',{status:'complete',chatTicketId:ticketId,chatAttemptId:attemptId,
      thinking:'Final reasoning',activityId:42,attachments:[{id:'attachment-two',name:'two.txt'}]});
    const history=store.messages(group.id,session.id);
    assert.equal(history.length,2);
    assert.equal(completed.id,milestone.id);
    assert.equal(history[1].id,milestone.id);
    assert.equal(history[1].status,'complete');
    assert.equal(history[1].thinking,'Final reasoning');
    assert.equal(history[1].activityId,42);
    assert.deepEqual(history[1].attachments.map(item=>item.id),['attachment-one','attachment-two']);
    const differentContent=store.completeAssistantMessage(group.id,session.id,'A genuinely new final answer',{status:'complete',chatTicketId:ticketId,chatAttemptId:attemptId});
    assert.notEqual(differentContent.id,milestone.id);
    assert.equal(store.messages(group.id,session.id).length,3);
    const differentAttempt=store.addMessage(group.id,session.id,'assistant','Another milestone',{status:'milestone',chatTicketId:ticketId,
      chatAttemptId:'33333333-3333-4333-8333-333333333333'});
    const isolated=store.completeAssistantMessage(group.id,session.id,'Another milestone',{status:'complete',chatTicketId:ticketId,
      chatAttemptId:'44444444-4444-4444-8444-444444444444'});
    assert.notEqual(isolated.id,differentAttempt.id,'A different attempt must never consume another attempt milestone');
  }finally{remove(folder);}
});

test('global memory and group understandings keep revisions separate',()=>{
  const folder=temp();try{
    const s=createStore(folder);const a=s.createGroup('A'),b=s.createGroup('B');
    assert.equal(s.updateGlobal({expectedRevision:0,preferences:'Portable',notes:'TH'}).revision,1);
    assert.throws(()=>s.updateGlobal({expectedRevision:0,preferences:'oops'}),/revision conflict/);
    s.updateUnderstanding(a.id,{expectedRevision:0,summary:'A only',decisions:['decision'],facts:[],nextSteps:[]});
    assert.equal(s.getUnderstanding(a.id).revision,1);
    assert.equal(s.getUnderstanding(b.id).summary,'');
    assert.throws(()=>s.updateUnderstanding(a.id,{expectedRevision:0,summary:'stale'}),/revision conflict/);
    assert.equal(createStore(folder).getGlobal().preferences,'Portable');
  }finally{remove(folder);}
});

test('unified plugin registry discovers skill-only and tool-only via skill.md',()=>{
  const folder=temp();try{
    fs.mkdirSync(path.join(folder,'SampleSkill'));
    fs.writeFileSync(path.join(folder,'SampleSkill','plugin.json'),JSON.stringify({id:'SampleSkill',name:'Sample Skill',version:'1',description:'portable guidance',capabilities:{skill:true,tools:false}}));
    fs.writeFileSync(path.join(folder,'SampleSkill','skill.md'),'# How to use this plugin');
    fs.mkdirSync(path.join(folder,'SampleTools'));
    fs.writeFileSync(path.join(folder,'SampleTools','plugin.json'),JSON.stringify({id:'SampleTools',name:'Local Tools',version:'1',description:'filesystem access',capabilities:{skill:false,tools:true}}));
    fs.writeFileSync(path.join(folder,'SampleTools','skill.md'),'# Tool instructions only');
    const registry=createPluginRegistry(folder);
    assert.equal(registry.discover().length,2);
    assert.equal(registry.discover('portable')[0].capabilities.skill,true);
    assert.equal(registry.discover('filesystem')[0].capabilities.tools,true);
    assert.match(registry.readSkill('SampleTools').content,/Tool instructions/);
    assert.equal(registry.readSkill('../etc'),null);
  }finally{remove(folder);}
});

test('HTTP API serves web, groups, Ollama models and streaming messages',async()=>{
  const folder=temp();
  const calls=[];
  const fake={
    base:'mock://ollama',
    async models(){return [{id:'qwen3:test',name:'qwen3:test'}];},
    async chat({model,messages,onToken,stream=true}) {
      calls.push({model,messages,stream});
      if(!stream)return JSON.stringify({summary:'Persistent work',decisions:[],facts:[],nextSteps:[]});
      onToken?.('สวัสดี');onToken?.('ครับ');
      return 'สวัสดีครับ';
    }
  };
  const {server,memory,groupContinuity,autoRollover}=createApp({enableUnderstandingLifecycle:false,dataDir:path.join(folder,'Data'),pluginDir:path.join(folder,'Plugins'),modelBackend:fake});
  try{
    await listenFetchSafe(server);
    const root='http://127.0.0.1:'+server.address().port;
    const request=async (route,method,body)=>{
      const res=await fetch(root+route,{method:method||'GET',headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined});
      const text=await res.text();
      return {status:res.status, data:res.headers.get('content-type')?.includes('json')?JSON.parse(text):text};
    };
    const main=await request('/');
    assert.equal(main.status,200);assert.match(main.data,/Nori/);
    const health=await request('/api/health');
    const packageVersion=JSON.parse(fs.readFileSync(new URL('../package.json',import.meta.url),'utf8')).version;
    assert.equal(health.data.version,packageVersion,'/api/health version must match portable package.json');
    const models=await request('/api/models');assert.equal(models.data.online,true);assert.equal(models.data.models[0].id,'qwen3:test');
    const providers=await request('/api/providers');assert.equal(providers.data.providers.filter(p=>p.available).length,1);
    const group=(await request('/api/groups','POST',{name:'Research'})).data.group;
    const session=(await request('/api/groups/'+group.id+'/sessions','POST',{model:'qwen3:test'})).data.session;
    const chat=await request('/api/groups/'+group.id+'/sessions/'+session.id+'/chat','POST',{content:'hello',model:'qwen3:test',useTools:false});
    assert.equal(chat.status,200);assert.match(chat.data,/event: token/);assert.match(chat.data,/event: done/);
    const history=(await request('/api/groups/'+group.id+'/sessions/'+session.id+'/messages')).data.messages;
    assert.equal(history.length,2);assert.equal(history[1].content,'สวัสดีครับ');
    assert.equal(history[1].model,'qwen3:test');
    assert.equal(calls[0].messages.at(-1).content,'hello');
    const understand=await request('/api/groups/'+group.id+'/understanding/refresh','POST',{sessionId:session.id});
    assert.equal(understand.status,200);assert.equal(understand.data.understanding.summary,'Persistent work');
    assert.equal((await request('/api/groups/'+group.id+'/understanding')).data.understanding.revision,1);
    assert.equal((await request('/api/groups/../../etc')).status,404);
  } finally {await new Promise(resolve=>server.close(resolve));await groupContinuity.close();await autoRollover.close();await memory.close();remove(folder);}
});
