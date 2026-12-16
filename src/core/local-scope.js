import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
// Nori can run without the optional LocalComputer Plugin.
const scopeModule=new URL('../../Plugins/LocalComputer/vendor/modules/scoped-filesystem.mjs',import.meta.url);
const scope=fs.existsSync(scopeModule)?await import(scopeModule.href):null;
const scopedReadTools=scope?.scopedReadTools??[];

function requireScope(){
  if(scope)return scope;
  throw Object.assign(new Error('Runtime นี้ไม่มีเครื่องมือสำหรับอนุญาตพาธเฉพาะโฟลเดอร์'),
    {status:501,blocker:localBlocker('tool_unavailable')});
}
function absoluteScopePath(input){return requireScope().absoluteScopePath(input);}

const explanations={
  plugin_disabled:'LocalComputer ปิดอยู่ใน SessionGroup นี้ เปิด Plugin ก่อนใช้เครื่องมือ',
  approval_required:'SessionGroup ตั้งให้ถามก่อนใช้เครื่องมือ ต้องยืนยันคำขอนี้ในแชท',
  path_scope:'พาธอยู่นอกขอบเขตที่ Runtime หรือผู้ดูแลกำหนด ตรวจการตั้งค่า NORI_LOCAL_COMPUTER_FULL_ACCESS และสิทธิ์ของเครื่องโฮสต์',
  path_link:'พาธเชื่อมไปยังตำแหน่งนอกโฟลเดอร์ที่อนุญาต ระบุพาธจริงของโฟลเดอร์ที่ต้องการอ่าน',
  os_permission:'บัญชีระบบที่รัน Nori ถูกปฏิเสธสิทธิ์สำหรับการดำเนินการนี้ ตรวจสิทธิ์ของบัญชีที่เครื่องโฮสต์',
  path_missing:'ระบบหาไฟล์หรือโฟลเดอร์ที่ระบุไม่พบ ตรวจพาธบนเครื่องที่รัน Nori',
  tool_unavailable:'เครื่องมือที่ร้องขอไม่มีในชุดเครื่องมือ LocalComputer ปัจจุบัน ค้นหาเครื่องมือที่รองรับอีกครั้ง',
  connector_unavailable:'เชื่อมต่อ Runtime ของ LocalComputer ไม่สำเร็จ ตรวจการเชื่อมต่อบนเครื่องที่รัน Nori',
  desktop_target:'ตำแหน่งเมาส์หรือหน้าต่างเป้าหมายเปลี่ยนไป ตรวจ desktop_state และ get_window ก่อนส่งอินพุตอีกครั้ง',
  desktop_unavailable:'เข้าถึงเดสก์ท็อป Windows ไม่ได้ ตรวจว่าบัญชีที่รัน Nori มีเซสชันเดสก์ท็อปที่ใช้งานอยู่',
  desktop_input_rejected:'Windows ปฏิเสธอินพุต ตรวจหน้าต่างและระดับสิทธิ์ แล้วตรวจผลที่เกิดขึ้นก่อนส่งใหม่',
  timeout:'LocalComputer ไม่ตอบภายในเวลาที่กำหนด ตรวจผลคำสั่งเดิมก่อนลองใหม่'
};

export function localBlocker(kind,details={}){
  return {kind,message:explanations[kind],...details};
}

export function classifyLocalBlocker(error,{scopeSupported=false,requestedPath}={}){
  const code=error?.code??error?._meta?.noriFsError??error?.structuredContent?.error_code;
  const first=error?.content?.find(item=>item?.type==='text')?.text;
  const message=String(error?.message??first??'').slice(0,1000);
  if(code==='LOCAL_PATH_LINK'||/^Access denied - resolved path outside allowed directories\b/i.test(message))
    return localBlocker('path_link');
  if(code==='LOCAL_PATH_SCOPE'||/^Access denied - path outside allowed directories\b/i.test(message)){
    let safePath;
    try{safePath=absoluteScopePath(requestedPath);}catch{/* Error text cannot supply a path to approve. */}
    return localBlocker('path_scope',{scopeSupported,...(safePath?{path:safePath}:{})});
  }
  if(code==='EACCES'||code==='EPERM'||/\b(?:EACCES|EPERM|ERROR_ACCESS_DENIED|UnauthorizedAccessException|Permission denied|Access is denied)\b/i.test(message))
    return localBlocker('os_permission');
  if(code==='ENOENT'||code==='ENOTDIR'||/\b(?:ENOENT|ENOTDIR)\b/.test(message))return localBlocker('path_missing');
  if(/\b(?:WINDOW_NOT_FOUND|WINDOW_IDENTITY_MISMATCH|FOREGROUND_NOT_ACQUIRED|FOREGROUND_CHANGED|POINT_WINDOW_MISMATCH|CURSOR_POSITION_MISMATCH)\b/.test(message))
    return localBlocker('desktop_target');
  if(/\b(?:INTERACTIVE_DESKTOP_UNAVAILABLE|SET_CURSOR_FAILED)\b/.test(message))
    return localBlocker('desktop_unavailable');
  if(/\bSEND_INPUT_FAILED\b/.test(message))return localBlocker('desktop_input_rejected');
  if(code===-32601||/^unknown tool\b/i.test(message))return localBlocker('tool_unavailable');
  if(code==='ETIMEDOUT'||code===-32001||/\b(?:timed? out|timeout)\b/i.test(message))return localBlocker('timeout');
  if(code==='ECONNREFUSED'||code==='EPIPE'||code===-32000||/\b(?:connection closed|not connected|transport closed)\b/i.test(message))
    return localBlocker('connector_unavailable');
  return null;
}

export function parseLocalScopeCommand(text){
  if(typeof text!=='string')return null;
  const match=/^(อนุญาตพาธ|ถอนสิทธิ์พาธ|allow path|revoke path)[ \t]+([^\r\n]+)$/iu.exec(text.trim());
  if(!match)return null;
  const root=match[2].trim().replace(/^(["`])(.*)\1$/u,'$2').trim();
  return {operation:/^(อนุญาตพาธ|allow path)$/iu.test(match[1])?'grant':'revoke',root};
}

export function createLocalPathGrants(dataDir){
  const fileFor=groupId=>path.join(dataDir,'SessionGroups',groupId,'Tools','local-path-grants.jsonl');
  const identify=root=>process.platform==='win32'?root.toLowerCase():root;
  function read(groupId){
    let source;
    try{source=fs.readFileSync(fileFor(groupId),'utf8');}
    catch(error){if(error.code==='ENOENT')return new Map();throw error;}
    const roots=new Map();
    for(const line of source.split('\n')){
      if(!line.trim())continue;
      const row=JSON.parse(line);
      const key=identify(absoluteScopePath(row.root));
      if(row.operation==='grant')roots.set(key,row);
      if(row.operation==='revoke')roots.delete(key);
    }
    return roots;
  }
  function append(groupId,operation,root){
    const file=fileFor(groupId);
    fs.mkdirSync(path.dirname(file),{recursive:true});
    const entry={id:randomUUID(),operation,root,access:'read',tools:scopedReadTools,
      source:'operator_chat',approvedAt:new Date().toISOString()};
    fs.appendFileSync(file,JSON.stringify(entry)+'\n','utf8');
    return entry;
  }
  return {
    async grant(groupId,input,enabled){
      const root=await requireScope().canonicalScopeRoot(input);
      enabled?.();
      const entry=read(groupId).get(identify(root))||append(groupId,'grant',root);
      return entry;
    },
    revoke(groupId,input){
      const root=absoluteScopePath(input);
      const grant=read(groupId).get(identify(root));
      return grant?{...append(groupId,'revoke',grant.root),revoked:true}:{root,revoked:false};
    },
    matching(groupId,toolName,requested){
      if(!scopedReadTools.includes(toolName))return null;
      let candidate;
      try{candidate=absoluteScopePath(requested);}catch{return null;}
      return [...read(groupId).values()].filter(entry=>entry.tools?.includes(toolName)&&scope.withinScope(candidate,entry.root))
        .sort((left,right)=>right.root.length-left.root.length)[0]??null;
    }
  };
}

export {absoluteScopePath,scopedReadTools};
