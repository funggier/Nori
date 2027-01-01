import fs from 'node:fs';import path from 'node:path';
const required=['node.exe','npm.cmd','npx.cmd','node_modules/npm/bin/npm-cli.js','node_modules/npm/bin/npx-cli.js','node_modules/npm/LICENSE'];
export function portableNodeEnvironment({projectDir,dataDir,env=process.env,workspaceHome}={}){
 const runtime=path.resolve(projectDir,'Runtime');const result={...env};
 const complete=required.every(name=>{try{return fs.statSync(path.join(runtime,name)).isFile();}catch{return false;}});
 if(!complete){if(fs.existsSync(path.join(runtime,'npm-manifest.json')))throw new Error('Nori portable Node/npm runtime is incomplete. Extract a complete release ZIP.');return{available:false,env:result};}
 const data=path.resolve(dataDir),home=workspaceHome?path.resolve(workspaceHome):null;
 const prefix=home?path.join(home,'npm-global'):path.join(data,'Runtime','npm-global');
 const cache=home?path.join(home,'Cache','npm'):path.join(data,'Cache','npm');
 const config=home?path.join(home,'npm'):path.join(data,'Runtime','npm');
 const pathKey=Object.keys(result).find(x=>x.toLowerCase()==='path')||'Path';const previous=result[pathKey]||'';
 const seen=new Set();result[pathKey]=[runtime,prefix,...previous.split(path.delimiter)].filter(x=>{if(!x)return false;const key=process.platform==='win32'?path.normalize(x).toLowerCase():path.normalize(x);if(seen.has(key))return false;seen.add(key);return true;}).join(path.delimiter);
 for(const k of Object.keys(result))if(k!==pathKey&&k.toLowerCase()==='path')delete result[k];
 const settings={NPM_CONFIG_CACHE:cache,NPM_CONFIG_PREFIX:prefix,NPM_CONFIG_USERCONFIG:path.join(config,'user.npmrc'),NPM_CONFIG_GLOBALCONFIG:path.join(config,'global.npmrc')};
 for(const [key,val] of Object.entries(settings)){for(const old of Object.keys(result))if(old.toLowerCase()===key.toLowerCase())delete result[old];result[key]=val;}
 return {available:true,env:result};
}
export function configurePortableNodeProcess({projectDir,dataDir}){
 const configured=portableNodeEnvironment({projectDir,dataDir,env:process.env});if(!configured.available)return false;
 // Only the current Nori process and its descendants, never the OS PATH.
 const allowed=new Set(['path','npm_config_cache','npm_config_prefix','npm_config_userconfig','npm_config_globalconfig']);
 for(const key of Object.keys(process.env))if(allowed.has(key.toLowerCase())&&!Object.hasOwn(configured.env,key))delete process.env[key];
 for(const [key,value] of Object.entries(configured.env))if(allowed.has(key.toLowerCase()))process.env[key]=value;
 return true;
}
