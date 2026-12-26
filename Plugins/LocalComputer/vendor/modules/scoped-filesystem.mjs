import fs from 'node:fs/promises';
import {constants} from 'node:fs';
import path from 'node:path';

export const scopedReadTools=Object.freeze(['read_text_file','read_file','list_directory','get_file_info']);

const pathFailure=(code,message)=>Object.assign(new Error(message),{code});

export function absoluteScopePath(input){
  if(typeof input!=='string'||input.length>4096||/[\x00-\x1f"]/u.test(input)||!path.isAbsolute(input))
    throw pathFailure('INVALID_LOCAL_SCOPE_PATH','Provide an absolute local filesystem path');
  if(process.platform==='win32'&&(!/^[a-z]:[\\/]/i.test(input)||input.slice(2).includes(':')))
    throw pathFailure('INVALID_LOCAL_SCOPE_PATH','Provide an absolute drive path without a device name or alternate data stream');
  return path.resolve(input);
}

function comparisonPath(value){
  let normalized=String(value);
  if(process.platform==='win32'){
    const uncPrefix='\\\\?\\UNC\\';
    const devicePrefix='\\\\?\\';
    if(normalized.toLowerCase().startsWith(uncPrefix.toLowerCase()))normalized='\\\\'+normalized.slice(uncPrefix.length);
    else if(normalized.startsWith(devicePrefix))normalized=normalized.slice(devicePrefix.length);
    normalized=normalized.toLowerCase();
  }
  return path.resolve(normalized);
}

export function withinScope(candidate,root){
  const relative=path.relative(comparisonPath(root),comparisonPath(candidate));
  return !relative||(!path.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith('..'+path.sep));
}

export async function canonicalScopeRoot(input){
  const root=absoluteScopePath(input);
  const real=await fs.realpath(root);
  if(path.relative(comparisonPath(root),comparisonPath(real))||!(await fs.stat(real)).isDirectory()||real===path.parse(real).root)
    throw pathFailure('INVALID_LOCAL_SCOPE_ROOT','Use a specific existing directory at its canonical path');
  return real;
}

export async function resolveScopedRead(input,root){
  const candidate=absoluteScopePath(input);
  if(!withinScope(candidate,root))
    throw pathFailure('LOCAL_PATH_SCOPE','Access denied - path outside allowed directories: '+candidate);
  const realRoot=await canonicalScopeRoot(root);
  const real=await fs.realpath(candidate);
  if(!withinScope(real,realRoot))
    throw pathFailure('LOCAL_PATH_LINK','Access denied - resolved path outside allowed directories');
  return real;
}

export async function readScopedFile(input,root,reader){
  const target=await resolveScopedRead(input,root);
  const flags=constants.O_RDONLY|(constants.O_NOFOLLOW??0)|(constants.O_NONBLOCK??0);
  const handle=await fs.open(target,flags);
  try{
    const opened=await handle.stat({bigint:true});
    if(!opened.isFile())throw pathFailure('LOCAL_PATH_TYPE','Scoped text reads require a regular file');
    const current=await fs.stat(await resolveScopedRead(input,root),{bigint:true});
    if(opened.dev!==current.dev||opened.ino!==current.ino)
      throw pathFailure('LOCAL_PATH_LINK','The file changed during path verification');
    const result=await reader(handle);
    const after=await fs.stat(await resolveScopedRead(input,root),{bigint:true});
    if(opened.dev!==after.dev||opened.ino!==after.ino)
      throw pathFailure('LOCAL_PATH_LINK','The file changed during scoped read');
    return result;
  }finally{await handle.close();}
}

export async function readScopedText(input,root){
  return readScopedFile(input,root,handle=>handle.readFile('utf8'));
}
