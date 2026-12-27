import fs from 'node:fs';import path from 'node:path';
// Chromium on Windows still uses some APIs that cannot open deep profile
// subdirectories. Leave a conservative component budget; reject before launching.
export const NATIVE_WINDOWS_PROFILE_PATH_BUDGET=185;
const codes=Object.freeze({chromium:'c',firefox:'f',webkit:'w'});
const error=(message,status=409)=>Object.assign(new Error(message),{status});
export function inspectGroupBrowserProfile({dataDir,groupId,engine='chromium',platform=process.platform,nativeMode=false,exists=fs.existsSync}){
  if(typeof dataDir!=='string'||!dataDir||typeof groupId!=='string'||!(/^[A-Za-z0-9_-]{1,100}$/).test(groupId)||!Object.hasOwn(codes,engine))throw error('Invalid Group browser profile identity',400);
  const p=platform==='win32'?path.win32:path.posix,group=p.join(p.resolve(dataDir),'SessionGroups',groupId);
  const legacy=p.join(group,'WebAccess','BrowserProfile',engine),compact=p.join(group,'B',codes[engine]);
  const old=exists(legacy),fresh=exists(compact),budget=platform==='win32'&&engine==='chromium'&&nativeMode?NATIVE_WINDOWS_PROFILE_PATH_BUDGET:null;
  if(old&&fresh)return{directory:null,pathLength:null,budget,ready:false,storage:'conflict',reason:'Both legacy and compact browser profiles exist; automatic selection or merging would risk profile data'};
  const directory=old?legacy:compact,pathLength=directory.length,storage=old?'legacy':'compact';
  if(budget!==null&&pathLength>budget)return{directory,pathLength,budget,ready:false,storage,reason:old?'Existing Chromium profile path is too long for Native Window on Windows; move Nori or Data to a shorter path. Existing profile is preserved.':'Chromium profile path is too long for Native Window on Windows; move Nori or Data to a shorter path before opening this browser.'};
  return{directory,pathLength,budget,ready:true,storage,reason:null};
}
export function resolveGroupBrowserProfile(options){const status=inspectGroupBrowserProfile(options);if(!status.ready)throw error(status.reason);return status.directory}

export function inspectBrowserProfileAccess(options,aliasManager){
  const raw=inspectGroupBrowserProfile(options);
  if(raw.ready)return{...raw,mode:'direct',effectivePathLength:raw.pathLength};
  if(raw.storage==='conflict')return{...raw,mode:'conflict',effectivePathLength:null};
  if(!aliasManager)return{...raw,mode:'path-too-long',effectivePathLength:null};
  const alias=aliasManager.inspect();
  if(!alias.ready)return{...raw,mode:'path-too-long',effectivePathLength:null,reason:'Chromium profile path is too long; '+alias.reason};
  const relative=path.win32.relative(path.win32.resolve(options.dataDir),raw.directory),effective=path.win32.join(alias.root,relative);
  if(path.win32.isAbsolute(relative)||relative.startsWith('..')||effective.length>raw.budget)return{...raw,mode:'path-too-long',effectivePathLength:effective.length,reason:'Chromium profile path is too long even with a short drive alias'};
  return{...raw,ready:true,mode:alias.inUse?'alias-in-use':'alias-available',effectivePathLength:effective.length,reason:null};
}
