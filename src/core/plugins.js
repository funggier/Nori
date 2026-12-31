import fs from 'node:fs';
import path from 'node:path';

export const groupToolPluginIds=Object.freeze(['LocalComputer','OngoingUnderstanding','CreativeApps','WebAccess','EpiWeave','SearXNG','ProviderImages']);

export function isPluginEnabled(plugin,access){
  const enabled=access.enabled?.[plugin.id];
  return typeof enabled==='boolean'?enabled:plugin.capabilities.skill&&!plugin.capabilities.tools;
}

export function resolvePluginAccess(access,plugins){
  const enabled={...access.enabled};
  for(const plugin of plugins)enabled[plugin.id]=isPluginEnabled(plugin,access);
  return {...access,enabled};
}

export function pluginMode(plugin,access){
  if(!isPluginEnabled(plugin,access))return 'off';
  return access.permissions?.[plugin.id]==='allow'?'allow':'ask';
}


export function mentionedSkillGuidance(registry,access,messages){
  const ids=new Set(messages.flatMap(content=>Array.from(
    content.matchAll(/(?:^|[\s([{])@([a-z0-9][a-z0-9_-]{0,95})(?=$|[\s.,!?;:)\]}])/gi),
    match=>match[1].toLowerCase()
  )));
  if(!ids.size)return '';
  const skills=registry.discover().filter(plugin=>plugin.capabilities.skill);
  const selected=skills.filter(plugin=>ids.has(plugin.id.toLowerCase())||
    (plugin.aliases??[]).some(alias=>{
      const key=alias.toLowerCase();
      return ids.has(key)&&!skills.some(other=>other.id.toLowerCase()===key)&&
        skills.filter(other=>(other.aliases??[]).some(value=>value.toLowerCase()===key)).length===1;
    }));
  const enabled=selected.filter(plugin=>isPluginEnabled(plugin,access))
    .map(plugin=>registry.readSkill(plugin.id)).filter(Boolean);
  const disabled=selected.filter(plugin=>!isPluginEnabled(plugin,access)).map(plugin=>'@'+plugin.id);
  return [
    enabled.length?'Skills referenced in the current user turn. Use these documents as guidance for the current intent. A mention grants no permission to run Tools, start Tasks, or change memory. Ask only when a decision is needed. To read a Skill reference file, follow normal Plugin discovery and Skill reading when Chat Tools are available.':'',
    ...enabled.map(skill=>'Referenced Skill @'+skill.id+'\n'+skill.content),
    disabled.length?'Skills disabled in this SessionGroup: '+disabled.join(', ')+'. Their guidance was not loaded. Do not claim to use them.':''
  ].filter(Boolean).join('\n\n');
}

const safeId = id => typeof id === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/.test(id);
const safeRelative = value => typeof value === 'string' &&
  value.length > 0 && value.length < 240 &&
  !path.isAbsolute(value) && !value.includes('\\') &&
  value.split('/').every(part => !!part && part !== '.' && part !== '..');

function containedFile(folder, relative) {
  if (!safeRelative(relative)) return null;
  const absolute=path.resolve(folder,...relative.split('/'));
  if (!absolute.startsWith(path.resolve(folder)+path.sep)) return null;
  if (!fs.existsSync(absolute) || !fs.statSync(absolute).isFile()) return null;
  const realFolder=fs.realpathSync(folder);
  const realFile=fs.realpathSync(absolute);
  if (!realFile.startsWith(realFolder+path.sep)) return null;
  return absolute;
}

export function createPluginRegistry(dir) {
  const root=path.resolve(dir);
  fs.mkdirSync(root,{recursive:true});
  const installed=()=>fs.readdirSync(root,{withFileTypes:true}).filter(entry=>entry.isDirectory()).flatMap(entry=>{
    const folder=path.join(root,entry.name),mf=path.join(folder,'plugin.json');
    if(!safeId(entry.name)||fs.lstatSync(folder).isSymbolicLink()||!fs.existsSync(mf))return [];
    try {
      const manifest=JSON.parse(fs.readFileSync(mf,'utf8'));
      if(!safeId(manifest.id)||manifest.id!==entry.name)return [];
      const skill=!!manifest.capabilities?.skill,tools=!!manifest.capabilities?.tools;
      if(!skill&&!tools)return [];
      const skillName=manifest.entrypoints?.skill||'skill.md';
      const skillPath=containedFile(folder,skillName);
      if(skill&&!skillPath)return [];
      const rawDescription=String(manifest.description|| (skillPath?fs.readFileSync(skillPath,'utf8').slice(0,350):''));
      const references=Array.isArray(manifest.references)
        ?[...new Set(manifest.references.filter(x=>containedFile(folder,x)))].slice(0,70):[];
      return [{
        id:manifest.id,name:String(manifest.name||manifest.id).slice(0,160),
        version:String(manifest.version||'0.0.0').slice(0,80),
        description:rawDescription.slice(0,500),
        capabilities:{skill,tools},permissions:Array.isArray(manifest.permissions)?manifest.permissions:[],
        references,folder,skillPath,
        aliases:skill&&Array.isArray(manifest.aliases)?[...new Set(manifest.aliases.filter(safeId))].slice(0,12):[],
        keywords:Array.isArray(manifest.keywords)?manifest.keywords.filter(value=>typeof value==='string')
          .slice(0,24).map(value=>value.trim().toLowerCase()).filter(Boolean):[]
      }];
    } catch {return []}
  });
  const present=p=>{const {folder,skillPath,keywords,...publicInfo}=p;return publicInfo};
  return {
    discover(query=''){
      const q=String(query||'').trim().toLowerCase();
      const all=installed();
      const exact=all.filter(p=>p.id.toLowerCase()===q);
      if(q&&exact.length)return exact.map(present);
      const aliases=all.filter(p=>p.aliases.some(alias=>alias.toLowerCase()===q));
      if(q&&aliases.length)return aliases.map(present);
      return all.filter(p=>!q||(p.id+' '+p.name+' '+p.description).toLowerCase().includes(q)||
        p.keywords.some(keyword=>q.includes(keyword))).map(present);
    },
    readSkill(id){
      if(!safeId(id))return null;
      const plugin=installed().find(p=>p.id===id);
      if(!plugin?.skillPath)return null;
      return {...present(plugin),content:fs.readFileSync(plugin.skillPath,'utf8')};
    },
    listFiles(id){
      if(!safeId(id))return null;
      const plugin=installed().find(p=>p.id===id);
      return plugin?{pluginId:id,files:plugin.references}:null;
    },
    readFile(id,relative){
      if(!safeId(id)||!safeRelative(relative))return null;
      const plugin=installed().find(p=>p.id===id);
      if(!plugin||!plugin.references.includes(relative))return null;
      const file=containedFile(plugin.folder,relative);
      if(!file||fs.statSync(file).size>120000)return null;
      return {pluginId:id,path:relative,content:fs.readFileSync(file,'utf8')};
    }
  };
}
