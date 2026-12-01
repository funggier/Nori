import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {pathToFileURL} from 'node:url';

const httpError=(message,status=400)=>Object.assign(new Error(message),{status});
const now=()=>new Date().toISOString();
const clamp=(value,max)=>String(value??'').trim().slice(0,max);
const hasLegacy=x=>!!(x?.summary||x?.decisions?.length||x?.facts?.length||x?.nextSteps?.length);
const legacyEvidence=values=>(Array.isArray(values)?values:[])
  .slice(0,100).map(claim=>({claim:clamp(claim,1600),source:'Previous Nori understanding.json',status:'reported'}))
  .filter(e=>e.claim);
const dedup=values=>[...new Set(values.filter(Boolean))];
const emptySnapshot=group=>({
  goal:clamp(group.goal||('Maintain ongoing understanding for SessionGroup '+group.name),12000),
  requirements:[],decisions:[],current_state:'',open_questions:[],next_steps:[],evidence:[]
});

export function createUnderstandingManager({store,pluginDir}){
  const vendor=path.join(path.resolve(pluginDir),'OngoingUnderstanding','vendor','store.mjs');
  const connections=new Map(),opening=new Map();
  let upstream=null;
  async function open(groupId){
    const group=store.getGroup(groupId); // Rejects unknown/invalid IDs before any filesystem access.
    if(connections.has(groupId))return connections.get(groupId);
    if(opening.has(groupId))return opening.get(groupId);
    const promise=(async()=>{
      if(!fs.existsSync(vendor))throw httpError('OngoingUnderstanding Plugin is not installed',503);
      const module=upstream||await import(pathToFileURL(vendor).href);
      upstream=module;
      const dataDir=path.join(store.baseDir,'SessionGroups',groupId,'OngoingUnderstanding');
      const database=new module.UnderstandingStore({dataDir});
      try{
        const original=store.getUnderstanding(groupId);
        const existing=database.readCurrent('sessiongroup');
        if(enabled(groupId)&&!existing.exists&&hasLegacy(original)){
          const snapshot=emptySnapshot(group);
          snapshot.current_state=clamp(original.summary,24000);
          snapshot.decisions=dedup((original.decisions||[]).map(x=>clamp(x,1400)));
          snapshot.next_steps=dedup((original.nextSteps||[]).map(x=>clamp(x,1400)));
          snapshot.evidence=legacyEvidence(original.facts);
          database.save({
            project_id:'sessiongroup',kind:'project',title:group.name,expected_revision:0,
            understanding:snapshot,change_reason:'Non-destructive migration of existing Nori understanding.json',
            source_refs:['legacy:understanding.json'],request_id:'nori-legacy-understanding-v1'
          });
        }
        connections.set(groupId,database);
        return database;
      }catch(error){database.close();throw error}
    })();
    opening.set(groupId,promise);
    try{return await promise}finally{opening.delete(groupId)}
  }
  const enabled=gid=>store.getPluginAccess(gid).enabled?.OngoingUnderstanding!==false;
  async function read(groupId){
    const db=await open(groupId);
    let original=db.readCurrent('sessiongroup');
    // If a Plugin was opened while disabled, migrate only after re-enabling.
    if(!original.exists&&enabled(groupId)){
      const old=store.getUnderstanding(groupId);
      if(hasLegacy(old)){
        const snapshot=emptySnapshot(store.getGroup(groupId));
        snapshot.current_state=clamp(old.summary,24000);
        snapshot.decisions=dedup((old.decisions||[]).map(x=>clamp(x,1400)));
        snapshot.next_steps=dedup((old.nextSteps||[]).map(x=>clamp(x,1400)));
        snapshot.evidence=legacyEvidence(old.facts);
        db.save({project_id:'sessiongroup',kind:'project',title:store.getGroup(groupId).name,
          expected_revision:0,understanding:snapshot,
          change_reason:'Non-destructive migration of existing Nori understanding.json',
          source_refs:['legacy:understanding.json'],request_id:'nori-legacy-understanding-v1'});
        original=db.readCurrent('sessiongroup');
      }
    }
    return original.exists?original:{
      exists:false,project_id:'sessiongroup',revision:0,
      understanding:emptySnapshot(store.getGroup(groupId)),hash:null
    };
  }
  async function save(groupId,{expectedRevision,understanding,changeReason='Updated Nori SessionGroup understanding',sourceRefs=[],requestId}){
    if(!enabled(groupId))throw httpError('OngoingUnderstanding is disabled for this SessionGroup',403);
    const database=await open(groupId);
    const current=database.readCurrent('sessiongroup');
    if(current.exists&&expectedRevision!==current.revision || !current.exists&&expectedRevision!==0)
      throw httpError('Understanding revision conflict: reload before saving',409);
    if(!understanding||typeof understanding!=='object'||Array.isArray(understanding))
      throw httpError('Understanding snapshot must be an object');
    try{
      return database.save({
        project_id:'sessiongroup',kind:'project',title:store.getGroup(groupId).name,
        expected_revision:expectedRevision,
        understanding,change_reason:clamp(changeReason,2400)||'Updated SessionGroup understanding',
        source_refs:Array.isArray(sourceRefs)?sourceRefs.slice(0,25):[],
        ...(requestId?{request_id:requestId}:{})
      });
    }catch(error){
      if(error.code==='CONFLICT')throw httpError(error.message,409);
      throw error;
    }
  }
  async function view(groupId){
    const current=await read(groupId);
    const value=current.understanding;
    return {
      revision:current.revision,summary:value.current_state,
      facts:value.evidence.map(e=>e.claim),decisions:value.decisions,
      nextSteps:value.next_steps,source:'OngoingUnderstanding',
      updatedAt:current.created_at||null,hash:current.hash||null,
      requirements:value.requirements,openQuestions:value.open_questions
    };
  }
  async function updateLegacyView(groupId,payload){
    if(!enabled(groupId))throw httpError('OngoingUnderstanding is disabled for this SessionGroup',403);
    const current=await read(groupId),prev=current.understanding;
    if(payload.expectedRevision!==current.revision)throw httpError('Understanding revision conflict',409);
    const strings=x=>dedup((Array.isArray(x)?x:[]).map(v=>clamp(v,1400))).slice(0,120);
    const summary=payload.summary===undefined?prev.current_state:clamp(payload.summary,24000);
    const decisions=payload.decisions===undefined?prev.decisions:strings(payload.decisions);
    const next_steps=payload.nextSteps===undefined?prev.next_steps:strings(payload.nextSteps);
    const evidence=payload.facts===undefined?prev.evidence:legacyEvidence(payload.facts);
    const snapshot={...prev,current_state:summary,decisions,next_steps,evidence};
    await save(groupId,{
      expectedRevision:current.revision,understanding:snapshot,
      changeReason:payload.source==='ollama'?'Ollama synthesized group understanding':'Edited SessionGroup understanding in Nori',
      sourceRefs:payload.source==='ollama'?['ollama:session-summary']:['nori:manual-edit']
    });
    return view(groupId);
  }
  async function note(groupId,{kind,text,source='user',expectedRevision}={}){
    if(!enabled(groupId))throw httpError('OngoingUnderstanding is disabled for this SessionGroup',403);
    if(!['fact','decision','next_step','state'].includes(kind))throw httpError('Invalid understanding note kind');
    const value=clamp(text,1400);
    if(!value)throw httpError('Understanding note must not be empty');
    const current=await read(groupId);
    if(expectedRevision!==undefined&&expectedRevision!==current.revision)throw httpError('Understanding revision conflict',409);
    const snapshot=JSON.parse(JSON.stringify(current.understanding));
    if(kind==='fact'){
      if(!snapshot.evidence.some(e=>e.claim===value)){
        if(snapshot.evidence.length>=100)throw httpError('Evidence capacity reached; synthesize before adding more',409);
        snapshot.evidence.push({claim:value,source:clamp(source,1300)||'Nori user dialogue',status:'reported'});
      }
    }else if(kind==='decision'){
      snapshot.decisions=dedup([...snapshot.decisions,value]).slice(0,120);
    }else if(kind==='next_step'){
      snapshot.next_steps=dedup([...snapshot.next_steps,value]).slice(0,120);
    }else{
      snapshot.current_state=value;
    }
    return save(groupId,{expectedRevision:current.revision,understanding:snapshot,
      changeReason:'Nori recorded '+kind+' from the current conversation',sourceRefs:['nori:agent-note']});
  }
  async function bootstrap(groupId){
    if(!enabled(groupId))return '';
    const record=await read(groupId),u=record.understanding;
    if(!record.exists)return '';
    const content=[
      'SessionGroup OngoingUnderstanding revision '+record.revision+' (persistent across Sessions):',
      u.goal?'Group goal: '+u.goal:'',
      u.current_state?'Current understanding: '+u.current_state:'',
      u.requirements.length?'Requirements: '+u.requirements.join('; '):'',
      u.decisions.length?'Decisions: '+u.decisions.join('; '):'',
      u.next_steps.length?'Next steps: '+u.next_steps.join('; '):'',
      u.evidence.length?'Previously reported/observed evidence (check provenance): '+u.evidence.map(e=>e.claim+' ['+e.status+']').join('; '):''
    ].filter(Boolean).join('\n');
    return content.slice(0,15000);
  }
  return {
    available:()=>fs.existsSync(vendor),
    enabled,
    permission:gid=>store.getPluginAccess(gid).permissions?.OngoingUnderstanding==='allow'?'allow':'ask',
    accessRevision:gid=>store.getPluginAccess(gid).revision,
    read,save,view,updateLegacyView,note,bootstrap,
    async listRevisions(gid,{limit=30,offset=0}={}){return(await open(gid)).listRevisions('sessiongroup',{limit,offset})},
    async readRevision(gid,revision){return(await open(gid)).readRevision('sessiongroup',revision)},
    async verify(gid){return(await open(gid)).verifyProject('sessiongroup')},
    async closeGroup(gid){
      const pending=opening.get(gid);
      if(pending)await pending.catch(()=>{});
      const conn=connections.get(gid);
      if(conn){conn.close();connections.delete(gid);}
    },
    async close(){
      // Close SQLite WAL handles owned by Nori to allow clean archive/relocation.
      await Promise.allSettled([...opening.values()]);
      for(const conn of connections.values())conn.close();
      connections.clear();
    }
  };
}
