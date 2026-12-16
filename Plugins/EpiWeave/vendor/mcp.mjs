import readline from 'node:readline';
import { KnowledgeStore } from './store.mjs';

const store=new KnowledgeStore();
const tools=[
 {name:'epiweave_record',description:'Record one evidence-linked temporal knowledge claim in the global store. Never treat a hypothesis as verified.',inputSchema:{type:'object',required:['subject','predicate','object'],properties:{
 subject:{description:'Entity string or {name,kind}'},predicate:{type:'string'},object:{description:'Literal string/number/bool or {kind:entity,name,kind} / {kind:literal,value}'},
 polarity:{type:'string',enum:['positive','negative']},verification:{type:'string',enum:['hypothesis','reported','observed','verified','disputed','refuted']},confidence:{type:['number','null'],minimum:0,maximum:1},
 validFrom:{type:'string'},validTo:{type:'string'},observedAt:{type:'string'},dedupeKey:{type:'string',description:'Stable key per external source claim to prevent duplicate re-import'},source:{type:'object',properties:{kind:{type:'string',enum:['agent_synthesis','context','ongoing_understanding','manual','tool_result','document','repository','experiment']},ref:{type:'string'},groupId:{type:'string'},sessionId:{type:'string'}}},
 evidence:{type:'array',maxItems:20,items:{type:'object',required:['kind','ref'],properties:{kind:{type:'string',enum:['user_report','document','source_code','test_result','primary_record','observation','research']},ref:{type:'string'},excerpt:{type:'string'},observedAt:{type:'string'}}}},
 links:{type:'array',maxItems:20,items:{type:'object',required:['relation','claimId'],properties:{relation:{type:'string',enum:['supersedes','contradicts','supports']},claimId:{type:'string'}}}},
 notes:{type:'string'}}}},
 {name:'epiweave_ingest',description:'Atomically record 1–20 already-extracted claims from permitted Context/OngoingUnderstanding; this tool cannot read those sources itself.',inputSchema:{type:'object',required:['claims'],properties:{claims:{type:'array',minItems:1,maxItems:20,items:{type:'object'}},expectedStore:{type:'object',required:['generation','eventsCount'],properties:{generation:{type:'string'},eventsCount:{type:'integer',minimum:0}}}}}},
 {name:'epiweave_search',description:'Search the global knowledge store by meaning-bearing terms; returns provenance, evidence and supersession state.',inputSchema:{type:'object',required:['query'],properties:{query:{type:'string'},limit:{type:'integer',minimum:1,maximum:50},includeHistory:{type:'boolean'}}}},
 {name:'epiweave_neighbors',description:'Traverse relationships from one entity with bounded depth; does not fetch the whole graph.',inputSchema:{type:'object',required:['entity'],properties:{entity:{description:'Entity name, ID or {name,kind}'},depth:{type:'integer',minimum:1,maximum:3},limit:{type:'integer',minimum:1,maximum:200},includeHistory:{type:'boolean'}}}},
 {name:'epiweave_history',description:'Read claim revisions and timeline for one entity; includes superseded historical knowledge.',inputSchema:{type:'object',required:['entity'],properties:{entity:{description:'Entity name, ID or {name,kind}'},limit:{type:'integer',minimum:1,maximum:300}}}},
 {name:'epiweave_claim',description:'Read one claim and its complete evidence and revision links.',inputSchema:{type:'object',required:['id'],properties:{id:{type:'string'}}}},
 {name:'epiweave_timeline',description:'Read append-only chronological event history. Time filters apply to record time.',inputSchema:{type:'object',properties:{from:{type:'string'},to:{type:'string'},limit:{type:'integer',minimum:1,maximum:300}}}},
 {name:'epiweave_stats',description:'Show global knowledge store counts and lifecycle policy.',inputSchema:{type:'object',properties:{}}}
];
const dispatch={
 epiweave_record:a=>store.record(a),epiweave_ingest:a=>store.ingest(a.claims,a.expectedStore,a.receiptId),epiweave_import_receipt:a=>store.importReceipt(a.id),epiweave_search:a=>store.search(a.query,a),
 epiweave_neighbors:a=>store.neighbors(a.entity,a),epiweave_history:a=>store.history(a.entity,a),
 epiweave_claim:a=>store.claim(a.id),epiweave_timeline:a=>store.timeline(a),epiweave_stats:()=>store.stats()
};
function output(id,result){process.stdout.write(JSON.stringify({jsonrpc:'2.0',id,result})+'\n');}
function error(id,code,message){process.stdout.write(JSON.stringify({jsonrpc:'2.0',id,error:{code,message}})+'\n');}
const input=readline.createInterface({input:process.stdin,crlfDelay:Infinity});
input.on('line',line=>{
 if(line.length>1048576){error(null,-32600,'Request too large');return;}
 let m;try{m=JSON.parse(line);}catch{error(null,-32700,'Parse error');return;}
 if(!m || m.jsonrpc!=='2.0' || typeof m.method!=='string'){error(m?.id??null,-32600,'Invalid request');return;}
 if(m.id===undefined)return; // notification
 try{
  switch(m.method){
   case 'initialize':
    output(m.id,{protocolVersion:'2025-06-18',capabilities:{tools:{listChanged:false}},serverInfo:{name:'EpiWeave',version:'0.1.0'}});break;
   case 'ping':output(m.id,{});break;
   case 'tools/list':output(m.id,{tools});break;
   case 'tools/call':{
    const name=m.params?.name,fn=dispatch[name];
    if(!fn) {error(m.id,-32602,'Unknown tool');break;}
    try {
     const data=fn(m.params?.arguments || {});
     output(m.id,{content:[{type:'text',text:JSON.stringify(data)}],structuredContent:{result:data},isError:false});
    } catch(e) { output(m.id,{content:[{type:'text',text:String(e.message||e)}],isError:true}); }
    break;
   }
   default:error(m.id,-32601,'Method not found');
  }
 }catch(e){error(m.id,-32603,String(e.message||e));}
});
process.on('SIGINT',()=>{store.close();process.exit(0);});
process.on('SIGTERM',()=>{store.close();process.exit(0);});