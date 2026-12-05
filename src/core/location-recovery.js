import fs from 'node:fs';
import path from 'node:path';

const locationTool='creative_set_program_location';
const validationError='An executable path must refer to an existing file';
const oldDispatchNote='Tool dispatch was attempted; external outcome cannot be assumed';
const isLegacyAction=action=>action.pluginId==='CreativeApps'&&action.toolName===locationTool&&
 action.status==='uncertain'&&!action.externalActionId&&action.note===oldDispatchNote;
const within=(entry,action)=>Boolean(entry.startedAt&&entry.finishedAt&&
 action.createdAt<=entry.startedAt&&entry.startedAt<=entry.finishedAt&&entry.finishedAt<=action.updatedAt);

// v0.29.0 treated this pre-write validation rejection as an uncertain dispatch.
// Recover only a unique broker audit receipt attributable to one legacy action.
export function recoverLegacyLocationRejection(task,tasksDir,readTask){
 const wanted=task.actions.filter(isLegacyAction);
 if(!wanted.length)return false;
 const file=path.join(tasksDir,'..','Tools','audit.jsonl');
 let entries,actions;
 try{
  if(fs.statSync(file).size>8*1024*1024)return false;
  entries=fs.readFileSync(file,'utf8').split(/\r?\n/).filter(Boolean).map(line=>JSON.parse(line))
   .filter(entry=>entry.groupId===task.groupId&&entry.pluginId==='CreativeApps'&&entry.toolName===locationTool&&
    entry.success===false&&entry.message===validationError&&/^[0-9a-f-]{36}$/i.test(entry.actionId));
  actions=fs.readdirSync(tasksDir,{withFileTypes:true})
   .filter(entry=>entry.isDirectory()&&/^[0-9a-f-]{36}$/i.test(entry.name))
   .flatMap(entry=>readTask(path.join(tasksDir,entry.name,'task.json')).actions)
   .filter(action=>action.pluginId==='CreativeApps'&&action.toolName===locationTool);
 }catch{return false;}
 let changed=false;
 for(const action of wanted){
  const matches=entries.filter(entry=>within(entry,action));
  if(matches.length!==1)continue;
  const [entry]=matches;
  if(actions.filter(item=>within(entry,item)).length!==1||actions.some(item=>item.externalActionId===entry.actionId))continue;
  action.status='blocked';
  action.externalActionId=entry.actionId;
  action.note='Recovered a unique Creative Apps audit receipt for a location rejected before changes';
  action.updatedAt=new Date().toISOString();
  changed=true;
 }
 return changed;
}
