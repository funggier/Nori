import path from 'node:path';
import {createUnderstandingLifecycle} from './understanding/lifecycle.js';
import {openRecoverableUnderstanding,createRecoveryBackup,backupStatus,acknowledgeRecovery,recoveryState} from './understanding/recovery.js';

const httpError=(message,status=400)=>Object.assign(new Error(message),{status});
const now=()=>new Date().toISOString();
const clamp=(value,max)=>String(value??'').trim().slice(0,max);
const hasLegacy=x=>!!(x?.summary||x?.decisions?.length||x?.facts?.length||x?.nextSteps?.length);
const legacyEvidence=values=>(Array.isArray(values)?values:[])
  .slice(0,100).map(claim=>({claim:clamp(claim,1600),source:'Previous Nori understanding.json',status:'reported'}))
  .filter(e=>e.claim);
const dedup=values=>[...new Set(values.filter(Boolean))];
const workProject='work-checkpoints';
const retainedWork=24;
const emptySnapshot=group=>({
  goal:clamp(group.goal||('Maintain ongoing understanding for SessionGroup '+group.name),12000),
  requirements:[],decisions:[],current_state:'',open_questions:[],next_steps:[],evidence:[]
});

export function createUnderstandingManager({store,coreRequired=false,legacyTasks=null}){
  const connections=new Map(),opening=new Map(),lifecycles=new WeakMap();
  async function open(groupId){
    const group=store.getGroup(groupId); // Rejects unknown/invalid IDs before any filesystem access.
    if(connections.has(groupId))return connections.get(groupId);
    if(opening.has(groupId))return opening.get(groupId);
    const promise=(async()=>{
      const dataDir=path.join(store.baseDir,'SessionGroups',groupId,'OngoingUnderstanding');
      const database=openRecoverableUnderstanding(dataDir);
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
        const lifecycle=createUnderstandingLifecycle(database);lifecycle.recover();
        if(coreRequired&&legacyTasks)lifecycle.importLegacy(legacyTasks(groupId));
        // Rebuild the history projection from the durable slot before it can rotate.
        if(enabled(groupId)){const slots=lifecycle.view();for(const entry of [slots.previous,slots.current]){if(entry?.workCheckpoint)persistWork(database,describeWork(entry.turnId,entry.workCheckpoint));}}
        lifecycles.set(database,lifecycle);
        connections.set(groupId,database);
        return database;
      }catch(error){database.close();throw error}
    })();
    opening.set(groupId,promise);
    try{return await promise}finally{opening.delete(groupId)}
  }
  const enabled=gid=>coreRequired||store.getPluginAccess(gid).enabled?.OngoingUnderstanding!==false;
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
  async function save(groupId,{expectedRevision,understanding,changeReason='Updated Nori SessionGroup understanding',sourceRefs=[],requestId,recordSourceChange=false,signal=null}){
    if(!enabled(groupId))throw httpError('OngoingUnderstanding is disabled for this SessionGroup',403);
    const database=await open(groupId);
    signal?.throwIfAborted();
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
        record_source_change:recordSourceChange===true,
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
      changeReason:['ollama','openrouter','opencode'].includes(payload.source)?'Model synthesized group understanding':'Edited SessionGroup understanding in Nori',
      sourceRefs:['ollama','openrouter','opencode'].includes(payload.source)?[payload.source+':session-summary']:['nori:manual-edit']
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
  async function readWork(groupId,revision){
    const database=await open(groupId);
    return revision===undefined?database.readCurrent(workProject):database.readRevision(workProject,revision);
  }
  async function saveWork(groupId,checkpoint){
    const database=await open(groupId);
    if(!enabled(groupId))throw httpError('OngoingUnderstanding is disabled for this SessionGroup',403);
    return persistWork(database,checkpoint);
  }
  function persistWork(database,checkpoint){
    const current=database.readCurrent(workProject);
    const previous=current.understanding||{
      ...emptySnapshot({goal:'Retain source-linked Core work checkpoints for this SessionGroup'}),
      current_state:''
    };
    const prefix=checkpoint.key+'#';
    const old=previous.evidence.find(entry=>entry.source.startsWith(prefix));
    if(old){
      const sequence=Number(old.source.slice(prefix.length).split(' ')[0]);
      // Slow writers and retries must not replace newer Task readings.
      if(sequence>=checkpoint.sequence)
        return {revision:current.revision,hash:current.hash};
    }
    const entry={claim:checkpoint.claim,status:checkpoint.status,
      source:prefix+checkpoint.sequence+' '+checkpoint.refs.join(' ')};
    const saved=database.save({
      project_id:workProject,kind:'project',title:'Nori work checkpoints',
      expected_revision:current.revision,
      understanding:{...previous,current_state:checkpoint.summary??previous.current_state,
        evidence:[...previous.evidence.filter(item=>!item.source.startsWith(prefix)),entry].slice(-retainedWork)},
      change_reason:'Nori Core saved a source-linked work checkpoint',
      source_refs:checkpoint.refs
    });
    // readCurrent verifies the stored revision checksum before returning it.
    const persisted=database.readCurrent(workProject);
    if(persisted.revision!==saved.revision||persisted.hash!==saved.hash||
      persisted.understanding.evidence.at(-1)?.source!==entry.source)
      throw httpError('The work checkpoint could not be verified after saving',409);
    return {revision:persisted.revision,hash:persisted.hash};
  }
  function describeWork(turnId,checkpoint){
    const refs=['analysis:'+turnId,...checkpoint.effectIds.map(id=>'effect:'+id),...checkpoint.readReceipts.map(x=>'broker-read:'+x.id)];
    const claim='Interaction '+turnId+' reached '+checkpoint.roundsCompleted+' model rounds. Tool receipt states: '+JSON.stringify(checkpoint.counts)+'. Read-only broker successes in recent trace: '+checkpoint.readReceipts.length+'. This is recorded activity, not proof of project completion.';
    return {key:'understanding-turn:'+turnId,sequence:checkpoint.roundsCompleted,claim,status:checkpoint.counts.uncertain||checkpoint.counts.dispatching?'unknown':'observed',refs,...(checkpoint.handoff?{summary:'Model-reported work handoff (unverified, not authorization): '+JSON.stringify(checkpoint.handoff)}:{})};
  }
  async function bootstrap(groupId,loadedRecord=null){
    if(!enabled(groupId))return '';
    const record=loadedRecord??await read(groupId),u=record.understanding;
    const content=record.exists?[
      'SessionGroup OngoingUnderstanding revision '+record.revision+' (persistent across Sessions):',
      u.goal?'Group goal: '+u.goal:'',
      u.current_state?'Current understanding (AI synthesis, not independently verified): '+u.current_state:'',
      u.requirements.length?'Requirements: '+u.requirements.join('; '):'',
      u.decisions.length?'Decisions: '+u.decisions.join('; '):'',
      u.next_steps.length?'Proposed next steps (not user approval): '+u.next_steps.join('; '):'',
      u.open_questions.length?'Open questions: '+u.open_questions.join('; '):'',
      u.evidence.length?'Previously reported/observed evidence (check provenance): '+u.evidence.map(e=>e.claim+' ['+e.status+']').join('; '):''
    ].filter(Boolean).join('\n'):'';
    let work='';
    try{
      const checkpoints=await readWork(groupId);
      if(checkpoints.exists){
        const entries=checkpoints.understanding.evidence.slice(-6).map(item=>item.claim+' ['+item.source+']');
        work='Core OngoingUnderstanding work checkpoints R'+checkpoints.revision+
          ' (metadata observed in the Group ledger; a broker receipt does not attest a project outcome or authorize a Tool):\n'+
          entries.join('\n').slice(0,5000);
      }
    }catch(error){console.error('[Nori] Work checkpoint read failed:',error.code||error.status||'unknown');}
    const archived=coreRequired?(await open(groupId),lifecycles.get(connections.get(groupId)).legacyOverview()):[];
    const legacyContext=archived.length?'Migrated legacy work goals and historical plan metadata (not current permission or proof of completion): '+JSON.stringify(archived.slice(0,12)).slice(0,4500):'';
    return [content.slice(0,15000),work,legacyContext].filter(Boolean).join('\n\n');
  }
  return {
    available:()=>true,
    enabled,
    permission:gid=>store.getPluginAccess(gid).permissions?.OngoingUnderstanding==='allow'?'allow':'ask',
    accessRevision:gid=>store.getPluginAccess(gid).revision,
    read,save,view,updateLegacyView,note,bootstrap,readWork,saveWork,
    async lifecycle(gid){const db=await open(gid);return lifecycles.get(db)},
    async checkpointActiveWork(gid,turnId,details){
      const db=await open(gid),life=lifecycles.get(db);
      const checkpoint=life.workCheckpoint(turnId,details);
      const revision=persistWork(db,describeWork(turnId,checkpoint));
      return {...checkpoint,historyRevision:revision.revision,historyHash:revision.hash};
    },
    async countUnresolved(){let count=0;for(const group of store.listGroups()){const db=await open(group.id),life=lifecycles.get(db);count+=life.countUnresolved();if(recoveryState(db.dataDir)?.state==='review_required')count++;}return count;},

    async lifecycleView(gid){const db=await open(gid),life=lifecycles.get(db);return {...life.view(),...life.effects(),pendingCount:life.pendingCount(),legacyTasks:life.legacyOverview().map(({id,status,goal,revision})=>({id,status,goal,revision})),...backupStatus(db.dataDir)}},
    async backup(gid,options){return createRecoveryBackup(await open(gid),options)},
    async recovery(gid){return recoveryState((await open(gid)).dataDir)},
    async acknowledgeRecovery(gid,note){return acknowledgeRecovery((await open(gid)).dataDir,note)},
    async restoreRevision(gid,revision,expectedRevision){const original=await read(gid),db=await open(gid);if(original.revision!==expectedRevision)throw httpError('Understanding revision conflict',409);const target=db.readRevision('sessiongroup',revision);return save(gid,{expectedRevision,understanding:target.understanding,changeReason:'Operator restored understanding from Revision '+revision,sourceRefs:['restored:'+target.hash]})},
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
