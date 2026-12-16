import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';

const supported=new Set(['LocalComputer','WebAccess','SearXNG','EpiWeave','CreativeApps']);
// Dynamic editor/provider tool identities are bound to their SessionGroup;
// dynamic predecessor names are never shared.
const safeName=s=>typeof s==='string'&&/^[a-zA-Z][a-zA-Z0-9_]{0,95}$/.test(s);
const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const digest=x=>crypto.createHash('sha256').update(JSON.stringify(canonical(x))).digest('hex');
const shapeType=v=>v===null?'null':Array.isArray(v)?'array':typeof v;
const jsonTypes=new Set(['null','array','object','string','number','boolean']);
const identity=(pluginId,skill,tool,groupId)=>{
 if(!supported.has(pluginId)||!safeName(tool?.name)||typeof skill?.content!=='string'||!tool.inputSchema)return null;
 if(pluginId==='CreativeApps'&&typeof groupId!=='string')return null;
 return digest([pluginId,pluginId==='CreativeApps'?groupId:'shared',skill.version??'',skill.content,tool.name,tool.description??'',tool.inputSchema,tool.metadata?.safety??null]);
};
const MAX_RECORDS=600;
export function createToolExperience({dataDir}){
 const file=path.join(dataDir,'Global','ToolExperience','experience.sqlite');
 function db(readOnly=false){
  if(!readOnly)fs.mkdirSync(path.dirname(file),{recursive:true});
  const d=new DatabaseSync(path.toNamespacedPath(file),{readOnly,timeout:3000});
  try{
   if(!readOnly)d.exec('CREATE TABLE IF NOT EXISTS patterns (identity TEXT NOT NULL, shape TEXT NOT NULL, count INTEGER NOT NULL, last_seen INTEGER NOT NULL, PRIMARY KEY(identity,shape))');
   return d;
  }catch(error){d.close();throw error;}
 }
 function learn({pluginId,skill,tool,execution,args,previous,groupId}){
  const id=identity(pluginId,skill,tool,groupId);
  if(!id||execution?.success!==true||execution.toolName!==tool.name||execution.result?.isError===true)return;
  // Save only top-level keys declared by the CURRENT schema and value TYPES.
  // No argument values, outputs, group IDs, paths, credentials, free text or
  // unverified model descriptions are persisted.
  const properties=tool.inputSchema?.properties;
  if(!properties||typeof properties!=='object'||!args||typeof args!=='object'||Array.isArray(args))return;
  const keys=Object.keys(args).sort();
  if(keys.length>24||keys.some(k=>!safeName(k)||!Object.hasOwn(properties,k)))return;
  const parameters=keys.map(name=>({name,type:shapeType(args[name])}));
  if(parameters.some(x=>!jsonTypes.has(x.type)))return;
  const predecessor=pluginId!=='CreativeApps'&&previous?.pluginId===pluginId&&safeName(previous.toolName)&&previous.toolName!==tool.name?previous.toolName:null;
  const pattern=JSON.stringify({parameters,previousTool:predecessor});
  const d=db();
  try{
   d.prepare('INSERT INTO patterns VALUES(?,?,1,?) ON CONFLICT(identity,shape) DO UPDATE SET count=count+1,last_seen=excluded.last_seen').run(id,pattern,Date.now());
   d.prepare('DELETE FROM patterns WHERE rowid IN (SELECT rowid FROM patterns ORDER BY last_seen DESC, rowid DESC LIMIT -1 OFFSET ?)').run(MAX_RECORDS);
  }finally{d.close();}
 }
 function recall({pluginId,skill,tool,groupId}){
  const id=identity(pluginId,skill,tool,groupId);
  if(!id||!fs.existsSync(file))return [];
  const d=db(true);
  try{
   const rows=d.prepare('SELECT shape,count FROM patterns WHERE identity=? ORDER BY count DESC,last_seen DESC LIMIT 3').all(id);
   return rows.flatMap(row=>{
    try{
     const value=JSON.parse(row.shape),properties=tool.inputSchema.properties??{};
     if(!Array.isArray(value.parameters)||value.parameters.length>24||!Number.isSafeInteger(row.count)||row.count<1||
       value.parameters.some(x=>!safeName(x?.name)||!Object.hasOwn(properties,x.name)||!jsonTypes.has(x.type)))return [];
     return [{parameters:value.parameters.map(({name,type})=>({name,type})),previousTool:pluginId!=='CreativeApps'&&safeName(value.previousTool)?value.previousTool:null,brokerSuccesses:row.count}];
    }catch{return [];}
   });
  }finally{d.close();}
 }
 return {learn,recall};
}
