import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

// Historical metadata from actual authorized filesystem receipts. No file contents,
// arbitrary scans or model-generated claims; no permission to access a listed path.
const supported=new Set(['write_file','edit_file','create_directory','list_directory','directory_tree','get_file_info','read_text_file','read_file','file_hash','move_file','copy_path','delete_path']);
const capacity=20000;
const validPath=v=>typeof v==='string'&&v.length<=4096&&!/[\u0000-\u001f]/.test(v)&&path.isAbsolute(v);
const normalize=v=>validPath(v)?path.normalize(v):null;
const key=p=>process.platform==='win32'?p.toLowerCase():p;
const within=(p,root)=>key(p)===key(root)||key(p).startsWith(key(root).replace(/[\\/]+$/,'')+path.sep);
const kindOf=v=>['file','directory','link','other','unknown'].includes(v)?v:'unknown';
const resultObject=r=>{try{return JSON.parse(r?.content?.[0]?.text)}catch{return null}};
const validName=n=>typeof n==='string'&&n.length>0&&n!=='.'&&n!=='..'&&n===path.basename(n)&&!/[\\/\u0000-\u001f]/.test(n);

export function createWorkspaceResourceMap({store}){
 function filename(gid){store.getGroup(gid);return path.join(store.baseDir,'SessionGroups',gid,'Tools','workspace-map.json')}
 function load(gid){const f=filename(gid);return fs.existsSync(f)?JSON.parse(fs.readFileSync(f,'utf8')):{version:1,entries:[],evicted:0}}
 function save(gid,data){
  const f=filename(gid),temp=f+'.'+crypto.randomUUID()+'.tmp';
  fs.mkdirSync(path.dirname(f),{recursive:true});
  try{fs.writeFileSync(temp,JSON.stringify(data),'utf8');fs.renameSync(temp,f)}
  finally{if(fs.existsSync(temp))fs.unlinkSync(temp)}
 }
 function observe(gid,{toolName,args,result,actionId,observedAt=new Date().toISOString()}){
  if(!supported.has(toolName)||result?.isError||!result||typeof actionId!=='string')return false;
  const target=normalize(args?.path),source=normalize(args?.source),destination=normalize(args?.destination);
  if(!target&&!(source&&destination))return false;
  const data=load(gid),entries=new Map(data.entries.map(e=>[key(e.path),e]));
  const receipt={receiptId:actionId,tool:toolName,observedAt};
  let changed=false;
  function set(p,kind,status='observed',mutation=false,extra={}){
   if(!p)return;const previous=entries.get(key(p));
   entries.set(key(p),{path:p,kind:kind==='unknown'&&previous?previous.kind:kindOf(kind),status,...receipt,
    ...(previous?.lastMutation?{lastMutation:previous.lastMutation}:{}),
    ...(mutation?{lastMutation:{...receipt,status}}:{}),...extra});changed=true;
  }
  const parent=p=>{const d=path.dirname(p);if(d!==p)set(d,'directory')};
  function absentTree(p,mutation=false){for(const e of entries.values())if(within(e.path,p))set(e.path,e.kind,'absent',mutation);set(p,entries.get(key(p))?.kind??'unknown','absent',mutation)}
  function listing(dir,children,complete){
   set(dir,'directory','observed',false,{listing:{complete,count:children.length,...receipt}});
   const seen=new Set();
   for(const c of children){if(!validName(c.name))continue;const child=path.join(dir,c.name);seen.add(key(child));set(child,kindOf(c.kind??c.type))}
   // Only a complete exact listing can establish that a previously seen immediate
   // child is missing at observation time. A bounded/filtered listing cannot.
   if(complete)for(const e of [...entries.values()])if(e.path!==dir&&key(path.dirname(e.path))===key(dir)&&!seen.has(key(e.path)))absentTree(e.path);
  }
  if(toolName==='write_file'&&typeof args.content==='string'){set(target,'file','observed',true);parent(target)}
  else if(toolName==='create_directory'){set(target,'directory','observed',true);parent(target)}
  else if(toolName==='edit_file'){
   const r=resultObject(result);if(r?.contract!=='edit_file.v1'||!['applied','unchanged','preview'].includes(r.status))return false;
   if(r.status==='applied')set(target,'file','observed',true);else set(target,'file');
  }else if(toolName==='list_directory'){
   const r=result.structuredContent;
   if(r?.contract!=='nori.directory-list.v1'||normalize(r.path)!==target||!Array.isArray(r.entries)||r.entries.length>10000||!r.entries.every(c=>validName(c?.name)))return false;
   listing(target,r.entries,r.complete===true&&r.total===r.entries.length);
  }else if(toolName==='directory_tree'){
   const r=resultObject(result);if(!Array.isArray(r))return false;
   let count=0;const visit=(dir,nodes,depth)=>{if(depth>128||!Array.isArray(nodes)||count+nodes.length>capacity||!nodes.every(c=>validName(c?.name)))return;count+=nodes.length;listing(dir,nodes,false);for(const n of nodes)if(n.type==='directory'&&Array.isArray(n.children))visit(path.join(dir,n.name),n.children,depth+1)};
   visit(target,r,0);
  }else if(toolName==='get_file_info'){
   const r=resultObject(result);if(!r||!['file','directory','other'].includes(r.type))return false;set(target,r.type);
  }else if(['read_text_file','read_file','file_hash'].includes(toolName)){set(target,'file');parent(target)}
  else if(toolName==='delete_path'){
   const r=resultObject(result);if(r?.removed!==true)return false;absentTree(target,true);
  }else if(toolName==='move_file'){
   const prior=[...entries.values()].filter(e=>within(e.path,source)&&e.status==='observed');
   absentTree(source,true);
   if(prior.length)for(const e of prior)set(path.join(destination,path.relative(source,e.path)),e.kind,'observed',true);
   else set(destination,'unknown','observed',true);
   parent(destination);
  }else if(toolName==='copy_path'){
   const r=resultObject(result);if(!r||!['file','directory'].includes(r.type))return false;
   set(destination,r.type,'observed',true);parent(destination);
  }
  if(!changed)return false;
  let values=[...entries.values()];
  if(values.length>capacity){
   values.sort((a,b)=>b.observedAt.localeCompare(a.observedAt));data.evicted+=values.length-capacity;values=values.slice(0,capacity);
  }
  save(gid,{version:1,entries:values,evicted:data.evicted});return true;
 }
 function query(gid,{root='',offset=0,limit=20,recent=false}={}){
  if((root&&!validPath(root))||!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(limit)||limit<1||limit>40)throw Object.assign(Error('Invalid workspace map query: absolute root, offset >= 0, limit 1..40'),{status:400});
  const data=load(gid),r=root?normalize(root):null;
  const all=data.entries.filter(e=>!r||within(e.path,r));
  all.sort((a,b)=>recent?(b.lastMutation?.observedAt??b.observedAt).localeCompare(a.lastMutation?.observedAt??a.observedAt)||key(a.path).localeCompare(key(b.path)):key(a.path).localeCompare(key(b.path)));
  const selected=[];let chars=0;
  for(const e of all.slice(offset,offset+limit)){const size=JSON.stringify(e).length;if(chars+size>8500&&selected.length)break;chars+=size;selected.push(e)}
  return {root:r,entries:selected,total:all.length,nextOffset:offset+selected.length<all.length?offset+selected.length:null,evicted:data.evicted,
    note:'Historical authorized observations, not a live filesystem scan. A path can change after its timestamp. Use list_directory or directory_tree for current names; read_text_file (with line ranges) for content. Missing map entries do not prove absence.'};
 }
 function summary(gid,{maxChars=3200}={}){
  const q=query(gid,{limit:24,recent:true}),entries=[];
  for(const e of q.entries){
   const row={path:e.path,kind:e.kind,status:e.status,receiptId:e.receiptId,tool:e.tool,observedAt:e.observedAt,...(e.lastMutation&&e.lastMutation.receiptId!==e.receiptId?{lastMutation:e.lastMutation}:{}),...(e.listing?{listingComplete:e.listing.complete}:{})};
   if(JSON.stringify([...entries,row]).length>maxChars)break;entries.push(row);
  }
  return {entries,total:q.total,more:q.total>entries.length||q.evicted>0,note:'Recorded facts at observation time, not permission or live verification. Fetch more with nori_read_workspace_map; list/read current files as needed. Preserve settled work unless a deliberate revision is needed.'};
 }
 return {observe,query,summary};
}
