// NoriCortex is the Core-owned memory boundary. Persisted service stores and
// tool IDs remain compatible; policy and inspection are unified here.
import fs from 'node:fs';
import path from 'node:path';
import {createUnderstandingManager} from './understanding.js';
import {createWorkspaceKnowledge} from './workspace-knowledge.js';
import {createGroupContinuityRefiner} from './group-continuity.js';
import {createAutoMemory} from './auto-profile-memory.js';
import {createToolExperience} from './tool-experience.js';

export const cortexServiceIds=Object.freeze(['OngoingUnderstanding','EpiWeave']);
export const isCortexService=id=>cortexServiceIds.includes(id);
export function cortexAccess(record,managed){
 if(!managed)return record;
 return {...record,enabled:{...record.enabled,OngoingUnderstanding:true,EpiWeave:true},
  permissions:{...record.permissions,OngoingUnderstanding:'allow',EpiWeave:'allow'}};
}
export function assertCortexConfiguration(id,managed){
 if(managed&&isCortexService(id))throw Object.assign(new Error('NoriCortex memory services are managed by Core'),{status:403});
}
export function createNoriCortex({store,registry,pluginDir,modelBackend,legacyTasks,coreRequired=true,managed=true,isPaused=()=>false,isChatBusy=()=>false}){
 const memory=createUnderstandingManager({store,coreRequired,legacyTasks});
 const workspaceKnowledge=createWorkspaceKnowledge({store,isInstalled:()=>fs.existsSync(path.join(pluginDir,'EpiWeave','plugin.json'))});
 const continuity=createGroupContinuityRefiner({store,memory,modelBackend,workspaceKnowledge,isPaused});
 const autoMemory=createAutoMemory({store,modelBackend,isChatBusy,managed});
 const toolExperience=createToolExperience({dataDir:store.baseDir});
 let draining=null,closing=null;
 const drain=()=>draining??=Promise.allSettled([autoMemory.close(),continuity.close()]);
 const close=()=>closing??=(async()=>{
   const jobs=await drain();
   try{workspaceKnowledge.close();}finally{await memory.close();}
   if(jobs.some(j=>j.status==='rejected'))throw new Error('NoriCortex memory workers did not settle cleanly');
 })();
 const status=gid=>{
  if(gid)store.getGroup(gid);
  const access=gid?store.getPluginAccess(gid):store.getPluginDefaults();
  const installed=id=>registry.discover().some(item=>item.id===id);
  return {name:'NoriCortex',owner:managed?'core':'legacy',readOnly:managed,
   groupId:gid??null,
   services:[
    {id:'OngoingUnderstanding',role:'current-understanding-and-revision-history',enabled:gid?memory.enabled(gid):!!access.enabled.OngoingUnderstanding,installed:installed('OngoingUnderstanding')},
    {id:'EpiWeave',role:'reusable-knowledge-and-evidence',enabled:gid?workspaceKnowledge.enabled(gid):!!access.enabled.EpiWeave,installed:installed('EpiWeave')},
    {id:'ProfileMemory',role:'retained-profile-and-source-history',enabled:true,automaticLegacyExtraction:(!gid||store.getGroup(gid).sessionExecution!=='scoped')&&!!autoMemory.getSettings().enabled,coreManaged:managed},
    {id:'ToolExperience',role:'procedural-memory',enabled:!!toolExperience}
   ],
   ...(gid?{profileQueue:autoMemory.status(gid)}:{})};
 };
 return {status,memory,knowledge:workspaceKnowledge,continuity,autoMemory,toolExperience,managed,drain,close};
}

/** A bounded, read-only continuity dossier; no inference, mutation or replay. */
export async function continuityView({store,memory,groupId,sessionId,groupNotifications=null}){
 const group=store.getGroup(groupId),sid=sessionId||group.rootSessionId;
 const session=store.getSession(groupId,sid);
 const [current,work,life]=await Promise.all([memory.read(groupId),memory.readWork(groupId),memory.lifecycleView(groupId)]);
 const clip=(value,max)=>typeof value==='string'?value.slice(0,max):'';
 const list=(value,max=6)=>Array.isArray(value)?value.slice(0,max).map(item=>clip(item,300)):[];
 const snapshot=(record,isWork=false)=>{
   if(!record?.exists)return {exists:false,revision:record?.revision??0};
   const u=record.understanding||{};
   return {exists:true,revision:record.revision,hash:record.hash??null,
     ...(isWork?{}:{goal:clip(u.goal,500),requirements:list(u.requirements),decisions:list(u.decisions),openQuestions:list(u.open_questions)}),
     currentState:clip(u.current_state,isWork?1000:1600),nextSteps:list(u.next_steps),
     bounded:true};
 };
 const unresolved=Array.isArray(life?.unresolved)?life.unresolved:[];
 const messages=store.messages(groupId,sid,20);
 const source=[...messages].reverse().find(m=>m.role==='user');
 return {groupId,sessionId:sid,session:{status:session.status,provider:session.provider,model:session.model},
   current:snapshot(current),work:snapshot(work,true),...(groupNotifications?.items?.length?{groupNotifications}:{}),
   latestUserMessage:source?{id:source.id,createdAt:source.createdAt,textExcerpt:clip(source.content,450)}:null,
   unresolvedEffects:{total:unresolved.length,items:unresolved.slice(0,8).map(e=>({id:e.id,toolName:e.toolName??e.tool_name??null,status:e.status??e.state??null}))},
   notice:'Current understanding and work are stored interpretations, not authority or completion evidence. The latest user source may not yet be reflected in understanding. Read exact history or effect receipts when details matter. No model was invoked.'};
}
