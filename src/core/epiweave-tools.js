import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {spawn} from 'node:child_process';

const failure=(message,status=400)=>Object.assign(new Error(message),{status});
const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const short=(v,n=400)=>String(v??'').slice(0,n);
const READ_ONLY=new Set(['epiweave_search','epiweave_neighbors','epiweave_history','epiweave_claim','epiweave_timeline','epiweave_stats']);
const WRITE=new Set(['epiweave_record','epiweave_ingest']);
const ALLOWED=new Set([...READ_ONLY,...WRITE]);
const TRANSFER='epiweave_transfer_workspace_hypothesis';
const transferTool={name:TRANSFER,description:'Explicitly share an assessed reusable Workspace hypothesis with GLOBAL EpiWeave, visible to other SessionGroups. Only use when appropriate for global sharing; not verified knowledge. Use candidateId and revision from Workspace search transfer metadata; no raw source excerpts are transferred. Re-transfer updated assessment to supersede prior version.',inputSchema:{type:'object',additionalProperties:false,required:['candidateId','revision'],properties:{candidateId:{type:'string'},revision:{type:'string'}}},metadata:{family:'global-knowledge',safety:'global-knowledge-write'}};
const receiptIdPattern=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

// A real MCP stdio client; instantiated lazily to keep normal Nori chats untouched.
class EpiWeaveMcp {
  constructor(serverPath,dataDir) {
    this.path=serverPath;
    this.dataDir=dataDir;
    this.child=null;
    this.pending=new Map();
    this.counter=0;
    this.ready=null;
    this.closed=false;
    this.buffer='';
  }
  start() {
    if(this.closed)throw failure('EpiWeave MCP client closed',503);
    if(this.child)return;
    const child=spawn(process.execPath,[this.path],{
      cwd:path.dirname(this.path),
      env:{...process.env,EPIWEAVE_DATA_DIR:this.dataDir},stdio:['pipe','pipe','pipe'],
      windowsHide:true
    });
    this.child=child;
    child.stdout.setEncoding('utf8');
    child.stdout.on('data',chunk=>{
      this.buffer+=chunk;
      if(this.buffer.length>2_000_000){
        this.abort(new Error('EpiWeave MCP response exceeded maximum size'));return;
      }
      let index;
      while((index=this.buffer.indexOf('\n'))>=0){
        const line=this.buffer.slice(0,index);
        this.buffer=this.buffer.slice(index+1);
        let msg;
        try{msg=JSON.parse(line)}catch{continue;}
        const waiter=this.pending.get(msg.id);
        if(!waiter)continue;
        clearTimeout(waiter.timer);
        this.pending.delete(msg.id);
        if(msg.error)waiter.reject(failure(short(msg.error.message),503));
        else waiter.resolve(msg.result);
      }
    });
    child.stderr.on('data',()=>{}); // drain; never log secrets or source data
    child.on('error',error=>this.abort(error));
    child.on('exit',(code)=>this.abort(new Error('EpiWeave MCP server stopped (exit '+code+')')));
  }
  abort(error) {
    for(const waiter of this.pending.values()){
      clearTimeout(waiter.timer);
      waiter.reject(failure(short(error?.message||error),503));
    }
    this.pending.clear();
    this.buffer='';
    this.ready=null;
    if(this.child){
      const child=this.child;
      this.child=null;
      if(child.exitCode===null)child.kill();
    }
  }
  request(method,params={}) {
    this.start();
    return new Promise((resolve,reject)=>{
      const id=++this.counter;
      const timer=setTimeout(()=>{
        this.pending.delete(id);
        this.abort(new Error('EpiWeave MCP timeout'));
        reject(failure('EpiWeave MCP timeout',504));
      },10000);
      timer.unref?.();
      this.pending.set(id,{timer,resolve,reject});
      this.child.stdin.write(JSON.stringify({jsonrpc:'2.0',id,method,params})+'\n',err=>{
        if(err){
          const waiter=this.pending.get(id);
          if(waiter){
            clearTimeout(waiter.timer);
            this.pending.delete(id);
            waiter.reject(failure('Failed to send EpiWeave tool request',503));
          }
          this.abort(err);
        }
      });
    });
  }
  async ensureReady(){
    if(!this.ready){
      this.ready=(async()=>{
        const response=await this.request('initialize',{
          protocolVersion:'2025-06-18',
          capabilities:{},clientInfo:{name:'Nori-EpiWeave',version:'0.1.0'}
        });
        if(response?.serverInfo?.name!=='EpiWeave')throw failure('Unexpected MCP server identity',503);
        const meta=await this.request('tools/list');
        if(!Array.isArray(meta?.tools))throw failure('Invalid EpiWeave tool catalog',503);
        return meta.tools.filter(t=>ALLOWED.has(t.name)).map(t=>({
          name:t.name,description:t.description,inputSchema:t.inputSchema,
          metadata:{family:'global-knowledge',safety:READ_ONLY.has(t.name)?'knowledge-read':'global-knowledge-write'}
        }));
      })().catch(err=>{this.ready=null;this.abort(err);throw err});
    }
    return this.ready;
  }
  async invoke(name,args){
    await this.ensureReady();
    return this.request('tools/call',{name,arguments:args});
  }
  async close(){
    this.closed=true;
    const child=this.child;
    const exited=!child||child.exitCode!==null
      ?Promise.resolve()
      :new Promise(resolve=>{
        const timer=setTimeout(resolve,4000);
        child.once('close',()=>{clearTimeout(timer);resolve()});
      });
    this.abort(new Error('Nori is closing EpiWeave MCP'));
    await exited;
  }
}

export function createEpiWeaveToolBroker({pluginDir,store,workspaceKnowledge}){
  const folder=path.join(path.resolve(pluginDir),'EpiWeave');
  const manifest=path.join(folder,'plugin.json');
  const serverPath=path.join(folder,'vendor','mcp.mjs');
  const globalData=path.join(store.baseDir,'Global','EpiWeave');
  const tickets=new Map();
  let client=null;
  let closing=null;
  function installed(){
    if(!fs.existsSync(manifest)||!fs.existsSync(serverPath))
      throw failure('EpiWeave Plugin is not installed',404);
  }
  function runtime(){
    installed();
    if(!client)client=new EpiWeaveMcp(serverPath,globalData);
    return client;
  }
  function access(gid){
    // This also enforces that the SessionGroup exists, avoiding zombie actions.
    return store.getPluginAccess(gid);
  }
  function enabled(gid){
    installed();
    const a=access(gid);
    if(a.enabled.EpiWeave!==true)throw failure('EpiWeave is disabled in this SessionGroup',403);
    return a;
  }
  function mode(a){return a.permissions?.EpiWeave==='allow'?'allow':'ask'}
  function stamp(gid,args,sessionId){
    const input=JSON.parse(JSON.stringify(args));
    const source=x=>({
      ...(object(x)?x:{}),groupId:gid,
      // Agent-supplied session ID is NEVER trusted. Only the Core supplies it.
      ...(sessionId?{sessionId}:{sessionId:null})
    });
    const prepared=x=>({...x,source:source(x.source),
      ...(typeof x.dedupeKey==='string'?{dedupeKey:gid+':'+x.dedupeKey}:{})});
    if(Array.isArray(input.claims))return {...input,claims:input.claims.map(c=>object(c)?prepared(c):c)};
    return prepared(input);
  }
  async function catalog(){
    const list=await runtime().ensureReady();
    return workspaceKnowledge?[...list,transferTool]:list;
  }
  function resolveTransfer(gid,args){
    const v=workspaceKnowledge?.transfer(gid,args.candidateId);
    if(!v||v.revision!==args.revision)throw failure('Workspace hypothesis unavailable, ineligible or changed; search again',409);
    return v;
  }
  async function transfer(gid,ticket){
    const v=resolveTransfer(gid,ticket.args);
    const call=async(name,args)=>{
      const result=await runtime().invoke(name,args);
      if(result?.isError||!result?.structuredContent)throw failure('EpiWeave transfer could not read global state',503);
      return result.structuredContent.result;
    };
    const stats=await call('epiweave_stats',{});
    if(typeof stats?.generation!=='string'||!Number.isSafeInteger(stats?.counts?.events))throw failure('Invalid global store snapshot',503);
    const sourceRef='workspace-hypothesis:'+v.candidateId;
    // Stable entity identity prevents title collisions between groups.
    const entity={name:sourceRef,kind:'workspace-hypothesis'};
    const history=await call('epiweave_history',{entity,limit:300});
    if(!Array.isArray(history?.claims))throw failure('Invalid global history',503);
    if(history.claims.length>=300)throw failure('Transfer history requires inspection before another revision',409);
    const prior=history.claims.filter(c=>!c.superseded&&c.sourceGroup===gid&&c.sourceRef===sourceRef&&c.predicate==='hypothesis');
    if(prior.length>20)throw failure('Too many active global versions; inspect before transfer',409);
    const latest=resolveTransfer(gid,ticket.args);
    if(latest.revision!==v.revision||enabled(gid).revision!==ticket.revision)throw failure('Transfer changed before dispatch',409);
    const claim={subject:entity,predicate:'hypothesis',object:v.insight,verification:v.assessment==='potential_conflict'?'disputed':'hypothesis',
      source:{kind:'agent_synthesis',ref:sourceRef},dedupeKey:'workspace:'+v.candidateId+':'+v.revision,
      notes:JSON.stringify({title:v.title,conditions:v.conditions,assessment:v.assessment,distinctRootsByRelation:v.distinctRootsByRelation,meaning:'Provisional model interpretation of scoped historical observations, not independent verification. Recheck in the target workspace.'}),
      links:prior.map(c=>({claimId:c.id,relation:'supersedes'}))};
    const result=await runtime().invoke('epiweave_ingest',stamp(gid,{claims:[claim],expectedStore:{generation:stats.generation,eventsCount:stats.counts.events}},ticket.sessionId));
    if(result?.isError||!Array.isArray(result?.structuredContent?.result)||result.structuredContent.result.length!==1)
      return {isError:true,content:[{type:'text',text:'Global transfer not confirmed; inspect current global state before retrying'}]};
    return result;
  }
  // A shared hypothesis remains a historical global record. Recheck only its
  // already-shared revision on demand; never expose private source text or
  // automatically perform a global write under another group's authority.
  function reviewClaim(claim){
    if(!workspaceKnowledge||!object(claim)||claim.superseded||claim.sourceKind!=='agent_synthesis'||
      claim.subjectKind!=='workspace-hypothesis'||claim.predicate!=='hypothesis'||
      typeof claim.sourceGroup!=='string'||typeof claim.sourceRef!=='string')return claim;
    const prefix='workspace-hypothesis:';
    if(claim.subject!==claim.sourceRef||!claim.sourceRef.startsWith(prefix))return claim;
    const candidateId=claim.sourceRef.slice(prefix.length);
    if(!receiptIdPattern.test(candidateId))return claim;
    let notes;try{notes=JSON.parse(claim.notes);}catch{return claim;}
    if(typeof notes?.title!=='string'||typeof notes?.assessment!=='string'||
      !object(notes.distinctRootsByRelation))return claim;
    // Legacy transfer notes contain every field of the original preview hash.
    const revision=crypto.createHash('sha256').update(JSON.stringify({
      candidateId,title:notes.title,insight:claim.object,conditions:notes.conditions,
      assessment:notes.assessment,distinctRootsByRelation:notes.distinctRootsByRelation
    })).digest('hex');
    let current=null;
    try{current=workspaceKnowledge.transfer(claim.sourceGroup,candidateId);}catch{}
    const state=!current?'source_unavailable':current.revision===revision?'current':'review_required';
    const meaning=state==='current'?'Shared assessment matches the available origin revision; still provisional.':
      state==='review_required'?'Origin assessment changed since sharing; recheck before relying on this claim.':
      'Origin assessment cannot be checked; retain as historical provisional knowledge, not current evidence.';
    return {...claim,workspaceReview:{state,meaning}};
  }
  function reviewRead(name,result){
    if(!workspaceKnowledge||result?.isError||!result?.structuredContent)return result;
    const data=result.structuredContent.result;
    let reviewed=data;
    if(name==='epiweave_search'&&Array.isArray(data))reviewed=data.map(reviewClaim);
    else if(name==='epiweave_claim')reviewed=reviewClaim(data);
    else if(['epiweave_neighbors','epiweave_history'].includes(name)&&Array.isArray(data?.claims))
      reviewed={...data,claims:data.claims.map(reviewClaim)};
    if(reviewed===data)return result;
    return {...result,structuredContent:{...result.structuredContent,result:reviewed},
      content:[{type:'text',text:JSON.stringify(reviewed)}]};
  }
  function audit(gid,entry){
    const directory=path.join(store.baseDir,'SessionGroups',gid,'Tools');
    fs.mkdirSync(directory,{recursive:true});
    // Never record raw arguments, knowledge contents or tool output.
    fs.appendFileSync(path.join(directory,'audit.jsonl'),JSON.stringify(entry)+'\n','utf8');
  }
  function purge(){
    for(const [id,t] of tickets)if(Date.now()>t.expires)tickets.delete(id);
  }
  return {
    async tools(gid,query=''){
      access(gid);installed();
      const list=await catalog();
      const q=String(query||'').toLowerCase().trim();
      return list.filter(t=>!q||(t.name+' '+t.description+' '+t.metadata.family).toLowerCase().includes(q));
    },
    async prepare(gid,toolName,args,{sessionId=null}={}){
      const settings=enabled(gid);
      if(!ALLOWED.has(toolName)&&!(workspaceKnowledge&&toolName===TRANSFER))throw failure('Unsupported EpiWeave tool',404);
      if(!object(args))throw failure('EpiWeave tool arguments must be an object');
      const serialized=JSON.stringify(args);
      if(serialized.length>30000)throw failure('EpiWeave tool arguments too large',413);
      const list=await catalog();
      const tool=list.find(x=>x.name===toolName);
      if(!tool)throw failure('EpiWeave MCP tool unavailable',503);
      if(sessionId!==null&&(!/^[0-9a-f-]{36}$/i.test(sessionId)))throw failure('Invalid Session ID');
      purge();
      if(tickets.size>=1000)throw failure('Too many pending approvals',429);
      let prepared=WRITE.has(toolName)?stamp(gid,args,sessionId):JSON.parse(serialized);
      if(toolName===TRANSFER){
        if(Object.keys(args).sort().join(',')!=='candidateId,revision')throw failure('Only candidateId and revision are accepted');
        prepared=resolveTransfer(gid,args);
      }
      if(Object.hasOwn(prepared,'receiptId')){
        if(toolName!=='epiweave_ingest'||!receiptIdPattern.test(prepared.receiptId))throw failure('Invalid EpiWeave import receipt ID');
        prepared.receiptId=gid+':'+prepared.receiptId;
      }
      const id=crypto.randomUUID(),now=Date.now(),ticket={
        id,gid,toolName,args:prepared,sessionId,revision:settings.revision,
        expires:now+120000,risk:READ_ONLY.has(toolName)?'knowledge-read':'global-knowledge-write'
      };
      tickets.set(id,ticket);
      const permission=mode(settings);
      return {ticketId:id,plugin:'EpiWeave',toolName,arguments:prepared,description:tool.description,
        risk:ticket.risk,family:'global-knowledge',
        permission,requiresConfirmation:permission==='ask',expiresAt:new Date(ticket.expires).toISOString()};
    },
    async execute(gid,ticketId,confirmed){
      const settings=enabled(gid),permission=mode(settings);
      if(permission==='ask'&&confirmed!==true)throw failure('EpiWeave tool requires approval',403);
      purge();
      const ticket=tickets.get(ticketId);
      if(!ticket||ticket.gid!==gid)throw failure('EpiWeave ticket expired or not found',404);
      tickets.delete(ticketId);
      if(ticket.revision!==settings.revision)throw failure('EpiWeave permissions changed: request a new approval',409);
      const actionId=crypto.randomUUID(),startedAt=new Date().toISOString();
      let success=false,message='';
      try{
        let result=await (ticket.toolName===TRANSFER?transfer(gid,ticket):runtime().invoke(ticket.toolName,ticket.args));
        if(READ_ONLY.has(ticket.toolName))result=reviewRead(ticket.toolName,result);
        success=result?.isError!==true;
        message=success?'completed':'EpiWeave MCP tool returned isError';
        if(JSON.stringify(result).length>160000){
          result={isError:!success,content:[{type:'text',text:'EpiWeave result was too large; narrow the query'}]};
          success=false;message='result exceeded limit';
        }
        return {actionId,toolName:ticket.toolName,success,result};
      }catch(error){message=short(error.message);throw error}
      finally{
        audit(gid,{actionId,groupId:gid,pluginId:'EpiWeave',toolName:ticket.toolName,
          risk:ticket.risk,permission,confirmed:confirmed===true,startedAt,finishedAt:new Date().toISOString(),
          success,message});
      }
    },
    async readImportReceipt(gid,receiptId){
      enabled(gid);
      if(!receiptIdPattern.test(receiptId))throw failure('Invalid EpiWeave import receipt ID');
      const result=await runtime().invoke('epiweave_import_receipt',{id:gid+':'+receiptId});
      if(result?.isError)throw failure('EpiWeave import receipt unavailable',502);
      return result?.structuredContent?.result;
    },
    discard(gid,ticketId){if(tickets.get(ticketId)?.gid===gid)tickets.delete(ticketId);},
    async close(){
      if(closing)return closing;
      if(!client)return;
      const c=client;client=null;
      closing=c.close().finally(()=>{closing=null;});
      return closing;
    }
  };
}