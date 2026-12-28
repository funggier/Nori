import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const bad=(message,status=400)=>Object.assign(new Error(message),{status});
const scales=Object.freeze(['small','medium','large','research']);
const profiles=Object.freeze([
 {id:'software',focus:'Architecture, interfaces, dependencies, targeted implementation, integration and behavioral tests.'},
 {id:'learning',focus:'Audience, prerequisites, sequencing, examples, accuracy, access and review.'},
 {id:'research',focus:'Questions, competing hypotheses, reliable sources, experimental design, measurements, replication and uncertainty.'},
 {id:'organization',focus:'Inventory, classify, preserve, reorganize deliberately, verify, prefer reversible operations.'},
 {id:'creative',focus:'Intent, constraints, concepts, iterate candidates, compare and validate deliverables.'},
 {id:'data',focus:'Inputs, provenance, quality checks, transformation, analysis, reproducible output and validation.'}
]);
const profileIds=new Set(profiles.map(p=>p.id));
const notice='Working Plans are model-authored interpretations and proposed methods, not authority, permission or verified completion. Compare with current user instructions, actual observations and receipts. Revise the plan when evidence changes.';
export function workingFrameworks(ids=[]){
 if(!Array.isArray(ids)||ids.length>profiles.length||new Set(ids).size!==ids.length||ids.some(id=>!profileIds.has(id)))throw bad('Unknown or duplicate work framework');
 return {general:'Understand the goal, outcome and constraints. Outline the work and dependencies, assess knowledge/tools/resources, choose an approach or hypothesis, act/test, observe real evidence, compare with success criteria, revise understanding and plan; repeat as useful. These are flexible activities, not fixed stages.',
  scales:[...scales],scaleGuidance:'Small: direct approach and meaningful check. Medium: rough end-to-end structure, readiness and progressive detail. Large/research: evolving roadmap, competing hypotheses, dependencies, checkpoints and uncertainty. Ordinary conversation needs no work plan.',
  profiles:(ids.length?ids.map(id=>profiles.find(p=>p.id===id)):profiles).map(p=>({...p})),notice};
}
const checkedText=(v,name,max,{required=true}={})=>{
 if(typeof v!=='string'){if(!required&&v===undefined)return '';throw bad('Invalid '+name);}
 const s=v.trim();if((required&&!s)||s.length>max||s.includes('\0'))throw bad('Invalid '+name+' length');return s;
};
const digest=obj=>crypto.createHash('sha256').update(JSON.stringify(obj),'utf8').digest('hex');

export function createWorkingPlans({store}){
 function dir(gid,sid){store.getSession(gid,sid);return path.join(store.baseDir,'SessionGroups',gid,'Sessions',sid,'WorkingPlan')}
 const filename=revision=>String(revision).padStart(10,'0')+'.json';
 function versions(d){return fs.existsSync(d)?fs.readdirSync(d).filter(x=>/^\d{10}\.json$/.test(x)).map(x=>Number(x.slice(0,-5))).filter(x=>x>0).sort((a,b)=>b-a):[]}
 function exact(gid,sid,d,revision){
  const f=path.join(d,filename(revision));if(!fs.existsSync(f))throw bad('Working Plan revision not found',404);
  const row=JSON.parse(fs.readFileSync(f,'utf8'));const {hash,...body}=row;
  if(body.revision!==revision||body.groupId!==gid||body.sessionId!==sid||hash!==digest(body))throw bad('Working Plan integrity mismatch',409);
  return row;
 }
 function latest(gid,sid,d=dir(gid,sid)){const revision=versions(d)[0]??0;return revision?exact(gid,sid,d,revision):null}
 function read(gid,sid,{revision=null,offset=0,limit=4500,history=false}={}){
  if((revision!==null&&(!Number.isSafeInteger(revision)||revision<1||revision>9999999999))||!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(limit)||limit<1||limit>12000||typeof history!=='boolean')throw bad('Invalid Working Plan query');
  const d=dir(gid,sid),all=versions(d),current=all[0]??0;
  if(history){
   const selected=all.filter(r=>revision===null||r<revision).slice(0,8);
   return {revision:current,history:selected.map(r=>{const {document,...row}=exact(gid,sid,d,r);return row}),nextRevision:selected.length===8&&all.some(r=>r<selected.at(-1))?selected.at(-1):null,notice};
  }
  const chosen=revision??current;if(!chosen)return {revision:0,currentRevision:0,document:'',notice,frameworks:[]};
  const row=exact(gid,sid,d,chosen),part=row.document.slice(offset,offset+limit);
  return {...row,document:part,currentRevision:current,documentLength:row.document.length,nextOffset:offset+part.length<row.document.length?offset+part.length:null,notice};
 }
 function save(gid,sid,input,source){
  const d=dir(gid,sid),prior=latest(gid,sid,d),current=prior?.revision??0;
  if(!input||!Number.isSafeInteger(input.expectedRevision)||input.expectedRevision<0)throw bad('Expected Working Plan revision required');
  if(input.expectedRevision!==current)throw bad('Working Plan changed; read latest revision first',409);
  if(!source||typeof source.turnId!=='string'||!source.turnId||source.turnId.length>200||typeof source.messageId!=='string'||store.messageById(gid,sid,source.messageId)?.role!=='user')throw bad('Working Plan requires a current user source');
  if(!scales.includes(input.scale))throw bad('Invalid Working Plan scale');
  const frameworks=input.frameworks??[];workingFrameworks(frameworks);
  const goal=checkedText(input.goal,'goal',600),document=checkedText(input.document,'document',12000),nextStep=checkedText(input.nextStep,'next step',500,{required:false});
  // A retry that carries the latest revision and the same content is a no-op.
  if(prior&&prior.goal===goal&&prior.scale===input.scale&&prior.document===document&&prior.nextStep===nextStep&&JSON.stringify(prior.frameworks)===JSON.stringify(frameworks)&&prior.source.messageId===source.messageId)return prior;
  if(current>=9999999999)throw bad('Working Plan revision capacity reached',409);
  const body={groupId:gid,sessionId:sid,revision:current+1,previousHash:prior?.hash??null,goal,scale:input.scale,frameworks:[...frameworks],document,nextStep,
   source:{messageId:source.messageId,turnId:source.turnId},updatedAt:new Date().toISOString()};
  const row={...body,hash:digest(body)};fs.mkdirSync(d,{recursive:true});const target=path.join(d,filename(row.revision)),tmp=target+'.'+crypto.randomUUID()+'.tmp';
  try{fs.writeFileSync(tmp,JSON.stringify(row),'utf8');if(fs.existsSync(target))throw bad('Working Plan changed',409);fs.renameSync(tmp,target)}
  finally{if(fs.existsSync(tmp))fs.unlinkSync(tmp)}
  return row;
 }
 function summary(gid,sid,{maxChars=1400}={}){
  const row=latest(gid,sid);if(!row)return null;
  // Keep core identity and latest next step; a bounded preview is not a substitute for the revisioned document.
  const cap=Math.max(480,maxChars);
  const spec={revision:row.revision,hash:row.hash,goal:row.goal.slice(0,Math.min(600,Math.floor(cap/4))),scale:row.scale,frameworks:row.frameworks,nextStep:row.nextStep.slice(0,Math.min(500,Math.floor(cap/4))),sourceMessageId:row.source.messageId};
  let preview=row.document.slice(0,Math.max(0,cap-JSON.stringify(spec).length-45));
  const view=()=>({...spec,preview,truncated:preview.length<row.document.length||spec.goal.length<row.goal.length||spec.nextStep.length<row.nextStep.length});
  while(JSON.stringify(view()).length>cap&&preview.length)preview=preview.slice(0,Math.floor(preview.length/2));
  while(JSON.stringify(view()).length>cap&&(spec.goal.length>30||spec.nextStep.length>30)){if(spec.goal.length>=spec.nextStep.length)spec.goal=spec.goal.slice(0,Math.max(30,spec.goal.length-20));else spec.nextStep=spec.nextStep.slice(0,Math.max(30,spec.nextStep.length-20));}
  return view();
 }
 return {read,save,summary,frameworks:workingFrameworks};
}
