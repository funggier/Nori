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
const maxDepth=3,maxNestedKeys=12,maxItems=6;
// Record only schema-declared names and JSON types, never literal arguments.
function valueShape(value,schema,depth=0){
 const shape={type:shapeType(value)};
 if(depth>=maxDepth||!jsonTypes.has(shape.type))return shape;
 if(shape.type==='object'&&schema?.properties){
  const fields=Object.keys(value).sort().filter(k=>safeName(k)&&Object.hasOwn(schema.properties,k)).slice(0,maxNestedKeys);
  if(fields.length)shape.fields=fields.map(name=>({name,...valueShape(value[name],schema.properties[name],depth+1)}));
 }else if(shape.type==='array'&&schema?.items&&!Array.isArray(schema.items)){
  const shapes=new Map();
  for(const item of value.slice(0,maxItems)){
   const observed=valueShape(item,schema.items,depth+1);
   if(jsonTypes.has(observed.type))shapes.set(JSON.stringify(observed),observed);
  }
  if(shapes.size)shape.items=[...shapes.values()];
 }
 return shape;
}
function recalledShape(value,schema,depth=0){
 if(!jsonTypes.has(value?.type))return null;
 const shape={type:value.type};
 if(depth>=maxDepth)return shape;
 if(shape.type==='object'&&schema?.properties&&Array.isArray(value.fields)){
  const fields=value.fields.slice(0,maxNestedKeys).flatMap(field=>{
   if(!safeName(field?.name)||!Object.hasOwn(schema.properties,field.name))return [];
   const child=recalledShape(field,schema.properties[field.name],depth+1);
   return child?[{name:field.name,...child}]:[];
  });
  if(fields.length)shape.fields=fields;
 }else if(shape.type==='array'&&schema?.items&&!Array.isArray(schema.items)&&Array.isArray(value.items)){
  const items=value.items.slice(0,maxItems).map(item=>recalledShape(item,schema.items,depth+1)).filter(Boolean);
  if(items.length)shape.items=items;
 }
 return shape;
}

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
   if(!readOnly){
    d.exec('CREATE TABLE IF NOT EXISTS patterns (identity TEXT NOT NULL, shape TEXT NOT NULL, count INTEGER NOT NULL, last_seen INTEGER NOT NULL, PRIMARY KEY(identity,shape))');
    d.exec('CREATE TABLE IF NOT EXISTS learned_tools (group_id TEXT NOT NULL, plugin_id TEXT NOT NULL, tool_name TEXT NOT NULL, identity TEXT NOT NULL, last_seen INTEGER NOT NULL, PRIMARY KEY(group_id,plugin_id,tool_name))');
    d.exec('CREATE TABLE IF NOT EXISTS failures (identity TEXT NOT NULL, shape TEXT NOT NULL, failure_kind TEXT NOT NULL, count INTEGER NOT NULL, last_seen INTEGER NOT NULL, PRIMARY KEY(identity,shape,failure_kind))');
   }
   return d;
  }catch(error){d.close();throw error;}
 }
 function learn({pluginId,skill,tool,execution,args,previous,groupId}){
  const id=identity(pluginId,skill,tool,groupId);
  if(!id||execution?.success!==true||execution.toolName!==tool.name||execution.result?.isError===true)return;
  // Save only bounded schema-declared keys and JSON value types, including
  // nested arguments. No values, outputs, paths or credentials are persisted.
  const properties=tool.inputSchema?.properties;
  if(!properties||typeof properties!=='object'||!args||typeof args!=='object'||Array.isArray(args))return;
  const keys=Object.keys(args).sort();
  if(keys.length>24||keys.some(k=>!safeName(k)||!Object.hasOwn(properties,k)))return;
  const parameters=keys.map(name=>({name,...valueShape(args[name],properties[name])}));
  if(parameters.some(x=>!jsonTypes.has(x.type)))return;
  const predecessor=pluginId!=='CreativeApps'&&previous?.pluginId===pluginId&&safeName(previous.toolName)&&previous.toolName!==tool.name?previous.toolName:null;
  const pattern=JSON.stringify({parameters,previousTool:predecessor});
  const d=db();
  try{
   d.prepare('INSERT INTO learned_tools VALUES(?,?,?,?,?) ON CONFLICT(group_id,plugin_id,tool_name) DO UPDATE SET identity=excluded.identity,last_seen=excluded.last_seen').run(typeof groupId==='string'?groupId:'shared',pluginId,tool.name,id,Date.now());
   d.prepare('DELETE FROM learned_tools WHERE rowid IN (SELECT rowid FROM learned_tools ORDER BY last_seen DESC,rowid DESC LIMIT -1 OFFSET ?)').run(MAX_RECORDS);
   d.prepare('INSERT INTO patterns VALUES(?,?,1,?) ON CONFLICT(identity,shape) DO UPDATE SET count=count+1,last_seen=excluded.last_seen').run(id,pattern,Date.now());
   d.prepare('DELETE FROM patterns WHERE rowid IN (SELECT rowid FROM patterns ORDER BY last_seen DESC, rowid DESC LIMIT -1 OFFSET ?)').run(MAX_RECORDS);
  }finally{d.close();}
 }
 function learnFailure({pluginId,skill,tool,execution,args,readOnly,preDispatchValidation=false,groupId}){
  const id=identity(pluginId,skill,tool,groupId);
  const failureKinds=new Set(['invalid_arguments','tool_reported_error','timeout','connector_unavailable','tool_unavailable',
   'path_scope','path_link','path_missing','os_permission','desktop_target','desktop_unavailable','desktop_input_rejected']);
  if(!id||execution?.success!==false||execution.toolName!==tool.name||
    (readOnly!==true&&!(preDispatchValidation===true&&execution.blocker?.kind==='invalid_arguments')))return;
  const reportedKind=execution.blocker?.kind;
  if(reportedKind&&!failureKinds.has(reportedKind))return;
  const failureKind=reportedKind||'tool_reported_error';
  const properties=tool.inputSchema?.properties;
  if(!properties||typeof properties!=='object'||!args||typeof args!=='object'||Array.isArray(args))return;
  const keys=Object.keys(args).sort();
  if(keys.length>24||keys.some(k=>!safeName(k)||!Object.hasOwn(properties,k)))return;
  const parameters=keys.map(name=>({name,...valueShape(args[name],properties[name])}));
  if(parameters.some(x=>!jsonTypes.has(x.type)))return;
  const shape=JSON.stringify({parameters});
  const d=db();
  try{
   d.prepare('INSERT INTO failures VALUES(?,?,?,1,?) ON CONFLICT(identity,shape,failure_kind) DO UPDATE SET count=count+1,last_seen=excluded.last_seen')
    .run(id,shape,failureKind,Date.now());
   d.prepare('DELETE FROM failures WHERE rowid IN (SELECT rowid FROM failures ORDER BY last_seen DESC, rowid DESC LIMIT -1 OFFSET ?)').run(MAX_RECORDS);
  }finally{d.close();}
 }
 function recallFailures({pluginId,skill,tool,groupId}){
  const id=identity(pluginId,skill,tool,groupId);
  if(!id||!fs.existsSync(file))return [];
  const d=db();
  try{
   return d.prepare('SELECT shape,failure_kind,count FROM failures WHERE identity=? ORDER BY count DESC,last_seen DESC LIMIT 5').all(id)
    .flatMap(row=>{
     try{
      const value=JSON.parse(row.shape),properties=tool.inputSchema.properties??{};
      if(!Array.isArray(value.parameters)||value.parameters.length>24||!Number.isSafeInteger(row.count)||row.count<1||
       value.parameters.some(x=>!safeName(x?.name)||!Object.hasOwn(properties,x.name)||!jsonTypes.has(x.type)))return [];
      return [{parameters:value.parameters.map(item=>({name:item.name,...recalledShape(item,properties[item.name])})),failureKind:row.failure_kind,observations:row.count}];
     }catch{return [];}
    });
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
     return [{parameters:value.parameters.map(item=>({name:item.name,...recalledShape(item,properties[item.name])})),previousTool:pluginId!=='CreativeApps'&&safeName(value.previousTool)?value.previousTool:null,brokerSuccesses:row.count}];
    }catch{return [];}
   });
  }finally{d.close();}
 }
  function recentTools(groupId,limit=6){
  if(!fs.existsSync(file)||typeof groupId!=='string')return [];
  const d=db(true);
  try{
   // Same Group first; only static non-CreativeApps identities may be
   // suggested across Groups. Never store argument values or results.
   const exists=d.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='learned_tools'").get();
   if(!exists)return [];
   const entries=d.prepare("SELECT plugin_id,tool_name FROM learned_tools WHERE group_id=? OR plugin_id!='CreativeApps' ORDER BY (group_id=?) DESC,last_seen DESC LIMIT 60").all(groupId,groupId);
   const seen=new Set();
   return entries.flatMap(r=>{
    const key=r.plugin_id+':'+r.tool_name;
    if(seen.has(key)||!supported.has(r.plugin_id)||!safeName(r.tool_name))return [];
    seen.add(key);return [{pluginId:r.plugin_id,toolName:r.tool_name}];
   }).slice(0,Math.max(0,Math.min(12,Number(limit)||0)));
  }finally{d.close();}
 }
 return {learn,learnFailure,recall,recallFailures,recentTools};
}
