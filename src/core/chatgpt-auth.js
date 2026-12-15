import {createHash,createPublicKey,randomBytes,randomUUID,timingSafeEqual,verify} from 'node:crypto';
import {createServer} from 'node:http';
import {chatGPTCredentialFile} from './chatgpt-credentials.js';
import {providerError as fail} from './chat-completions.js';

const issuer='https://auth.openai.com';
const authorizeUrl=issuer+'/api/accounts/authorize';
const tokenUrl=issuer+'/api/accounts/oauth/token';
const jwksUrl=issuer+'/.well-known/jwks.json';
const revokeUrl=issuer+'/api/accounts/oauth/revoke';
export const chatGPTResource='https://api.openai.com/v1';
const planScope='chatgpt.tokens.use.direct';
const requiredScopes=['resource.invoke',planScope];
const requestedScopes=['openid','profile','email','offline_access',...requiredScopes];
const callbackPath='/auth/callback';
const dynamicClient='dynamic_agent_client';
const invalidRefreshCodes=new Set([
  'invalid_grant','invalid_refresh_token','token_expired','refresh_token_expired',
  'refresh_token_invalidated','refresh_token_reused'
]);
const validClient=id=>typeof id==='string'&&/^oaiapp_[a-zA-Z0-9_-]+$/.test(id)&&id.length<=256;
const randomSecret=()=>randomBytes(32).toString('base64url');
const equals=(left,right)=>{
  if(typeof left!=='string'||typeof right!=='string')return false;
  const a=Buffer.from(left),b=Buffer.from(right);
  return a.length===b.length&&timingSafeEqual(a,b);
};
const canUsePlan=profile=>!!profile?.token&&requiredScopes.every(scope=>profile.token.scopes.includes(scope));

async function request(fetchImpl,url,options={}){
  try{
    return await fetchImpl(url,{...options,signal:AbortSignal.timeout(15000),redirect:'error'});
  }catch{
    throw fail('เชื่อมต่อระบบยืนยันบัญชี ChatGPT ไม่สำเร็จ กรุณาลองอีกครั้ง');
  }
}

async function verifyIdentity(fetchImpl,jwt,{clientId,nonce}){
  const invalid=()=>fail('ยืนยันตัวตนจาก ChatGPT ไม่สำเร็จ กรุณาเชื่อมต่อบัญชีอีกครั้ง');
  if(typeof jwt!=='string'||jwt.length>32768)throw invalid();
  const parts=jwt.split('.');
  if(parts.length!==3||parts.some(part=>!/^[a-zA-Z0-9_-]+$/.test(part)))throw invalid();
  let header,claims;
  try{
    header=JSON.parse(Buffer.from(parts[0],'base64url'));
    claims=JSON.parse(Buffer.from(parts[1],'base64url'));
  }catch{throw invalid();}
  if(header?.alg!=='RS256'||typeof header.kid!=='string')throw invalid();
  const response=await request(fetchImpl,jwksUrl);
  if(!response.ok)throw invalid();
  const {keys}=await response.json().catch(()=>({}))||{};
  const matches=Array.isArray(keys)?keys.filter(key=>key?.kid===header.kid&&key.kty==='RSA'&&
    (!key.use||key.use==='sig')&&(!key.alg||key.alg==='RS256')):[];
  if(matches.length!==1)throw invalid();
  let signatureValid=false;
  try{
    const key=createPublicKey({key:matches[0],format:'jwk'});
    signatureValid=key.asymmetricKeyDetails.modulusLength>=2048&&verify('RSA-SHA256',
      Buffer.from(parts[0]+'.'+parts[1]),key,Buffer.from(parts[2],'base64url'));
  }catch{throw invalid();}
  const audiences=Array.isArray(claims?.aud)?claims.aud:[claims?.aud];
  const now=Date.now()/1000;
  if(!signatureValid||claims?.iss!==issuer||!audiences.includes(clientId)||
    ((audiences.length>1||claims.azp!==undefined)&&claims.azp!==clientId)||
    !Number.isFinite(claims.exp)||!Number.isFinite(claims.iat)||claims.exp<=now-5||claims.iat>now+5||
    (claims.nbf!==undefined&&(!Number.isFinite(claims.nbf)||claims.nbf>now+5))||
    typeof claims.sub!=='string'||!claims.sub||!equals(claims.nonce,nonce))throw invalid();
  return {subject:claims.sub,email:typeof claims.email==='string'?claims.email.slice(0,320):''};
}

const grantedScopes=(payload,previous=[])=>typeof payload?.scope==='string'?payload.scope.split(/\s+/).filter(Boolean):previous;
const hasPlan=scopes=>requiredScopes.every(scope=>scopes.includes(scope));

function parseTokens(payload,previous){
  const scopes=grantedScopes(payload,previous?.scopes);
  if(typeof payload?.access_token!=='string'||!payload.access_token||
    typeof payload.token_type!=='string'||payload.token_type.toLowerCase()!=='bearer'||
    !Number.isFinite(payload.expires_in)||payload.expires_in<=0||
    (hasPlan(scopes)&&
      (typeof payload.refresh_token!=='string'||!payload.refresh_token))){
    throw fail('ChatGPT ส่งข้อมูลยืนยันที่ไม่สมบูรณ์ กรุณาเชื่อมต่อบัญชีอีกครั้ง');
  }
  return {access:payload.access_token,refresh:payload.refresh_token||null,
    expires:Date.now()+payload.expires_in*1000,scopes};
}

function callbackPage(response,status,message){
  response.writeHead(status,{
    'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store',
    'Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'",
    'Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'
  });
  response.end('<!doctype html><html lang="th"><meta charset="utf-8"><meta name="color-scheme" content="dark"><title>Nori · ChatGPT</title>'+
    '<h1>Nori · ChatGPT</h1><p>'+message+'</p><p>ปิดแท็บนี้แล้วกลับไปที่ Nori ได้เลย</p></html>');
}

export function createChatGPTAuth({dataDir,fetchImpl=fetch,storage=chatGPTCredentialFile(dataDir),canChange=()=>true}){
  let state={hostId:'urn:uuid:'+randomUUID(),activeId:null,profiles:[]};
  let pending=null,lastError=null,writeQueue=Promise.resolve();
  try{
    const saved=storage.read();
    if(saved){
      if(typeof saved.hostId!=='string'||!Array.isArray(saved.profiles))throw new Error();
      state=saved;
    }
  }catch{lastError='อ่านข้อมูลบัญชี ChatGPT ไม่สำเร็จ กรุณาเชื่อมต่อบัญชีบนเครื่องนี้อีกครั้ง';}

  function exclusive(operation){
    const next=writeQueue.then(operation);
    writeQueue=next.catch(()=>{});
    return next;
  }
  function save(next){
    try{storage.write(next);}catch{throw fail('บันทึกบัญชี ChatGPT ลงเครื่องนี้ไม่สำเร็จ');}
    state=next;
  }
  const find=id=>state.profiles.find(profile=>profile.id===id);
  function replace(profile,activeId=state.activeId){
    const profiles=find(profile.id)?state.profiles.map(item=>item.id===profile.id?profile:item):
      [...state.profiles,profile];
    save({...state,activeId,profiles});
  }
  function requireIdle(){
    if(!canChange())throw fail('กรุณารอให้ Nori ทำงานรอบปัจจุบันเสร็จก่อนจัดการบัญชี',409);
  }
  function visible(){
    const profiles=state.profiles.filter(profile=>profile.identity).map(profile=>({
      id:profile.id,email:profile.identity.email,connected:!!profile.signedIn,sharing:canUsePlan(profile),allowLan:!!profile.allowLan
    }));
    const active=profiles.find(profile=>profile.id===state.activeId);
    return {profiles,activeId:active?.id||null,connected:!!active?.connected,
      sharing:!!active?.sharing,allowLan:!!active?.allowLan,pending:!!pending,error:lastError};
  }
  function close(attempt=pending){
    if(!attempt)return;
    clearTimeout(attempt.timer);
    attempt.server.close();
    if(pending===attempt)pending=null;
  }
  async function tokenRequest(params){
    const response=await request(fetchImpl,tokenUrl,{
      method:'POST',body:new URLSearchParams({...params,resource:chatGPTResource})
    });
    const payload=await response.json().catch(()=>null);
    return {ok:response.ok,payload};
  }
  async function finish(attempt,url){
    if(url.searchParams.has('error'))throw fail('ยกเลิกการยืนยันบัญชีหรือ ChatGPT ไม่อนุญาตให้เชื่อมต่อ',400);
    const code=url.searchParams.get('code');
    const receivedId=url.searchParams.get('client_id');
    const clientId=attempt.profile?.id||receivedId;
    if(!code||!validClient(clientId)||(receivedId&&receivedId!==clientId))
      throw fail('ข้อมูลยืนยันจาก ChatGPT ไม่ครบ กรุณาลองอีกครั้ง',400);

    // Retain an issued registration if the one-time code expires during exchange.
    if(!find(clientId))replace({id:clientId,identity:null,token:null});
    const {ok,payload}=await tokenRequest({grant_type:'authorization_code',client_id:clientId,
      code,code_verifier:attempt.verifier,redirect_uri:attempt.redirectUri});
    if(!ok)throw fail('แลกรหัสยืนยันบัญชี ChatGPT ไม่สำเร็จ กรุณาเชื่อมต่ออีกครั้ง');
    const identity=await verifyIdentity(fetchImpl,payload?.id_token,{clientId,nonce:attempt.nonce});
    if(attempt.profile?.identity&&identity.subject!==attempt.profile.identity.subject)
      throw fail('บัญชีที่ยืนยันต่างจากบัญชีที่เลือก กรุณาเลือกบัญชีเดิมหรือเพิ่มบัญชีใหม่',400);
    const token=hasPlan(grantedScopes(payload))||typeof payload?.access_token==='string'?parseTokens(payload):null;
    requireIdle();
    replace({id:clientId,identity,token,signedIn:true,allowLan:!!attempt.profile?.allowLan},clientId);
    lastError=null;
    return canUsePlan(find(clientId));
  }
  function callback(attempt,req,res){
    const url=new URL('http://127.0.0.1'+(req.url.startsWith('/')?req.url:'/'));
    if(req.method!=='GET'||req.headers.host!==new URL(attempt.redirectUri).host||url.pathname!==callbackPath){
      res.writeHead(404).end();
      return;
    }
    if(pending!==attempt||attempt.received||!equals(url.searchParams.get('state'),attempt.state)){
      callbackPage(res,400,'คำขอยืนยันนี้ไม่ถูกต้องหรือหมดอายุ');
      return;
    }
    attempt.received=true;
    clearTimeout(attempt.timer);
    void exclusive(async()=>{
      try{
        if(pending!==attempt)throw fail('คำขอยืนยันบัญชีนี้สิ้นสุดแล้ว',409);
        const sharing=await finish(attempt,url);
        callbackPage(res,200,sharing?'เชื่อมต่อบัญชี ChatGPT สำเร็จ':'ลงชื่อเข้าใช้สำเร็จ กรุณาเปิดสิทธิ์ใช้แพ็กเกจ ChatGPT ใน Nori');
      }catch(error){
        lastError=error.status?error.message:'ยืนยันบัญชี ChatGPT ไม่สำเร็จ กรุณาลองอีกครั้ง';
        callbackPage(res,400,'เชื่อมต่อบัญชี ChatGPT ไม่สำเร็จ ดูรายละเอียดใน Settings ของ Nori');
      }finally{close(attempt);}
    });
  }
  function start({profileId,add=false}={}){
    return exclusive(async()=>{
      requireIdle();
      const current=find(state.activeId);
      const incomplete=state.profiles.find(item=>!item.identity);
      const profile=profileId?find(profileId):add?incomplete:current||incomplete;
      if(profileId&&!profile)throw fail('ไม่พบบัญชี ChatGPT ที่เลือก',404);
      close();
      const attempt={profile,state:randomSecret(),nonce:randomSecret(),verifier:randomSecret()};
      if(!state.profiles.length)save(state);
      attempt.server=createServer((req,res)=>callback(attempt,req,res));
      await new Promise((resolve,reject)=>{
        attempt.server.once('error',reject);
        attempt.server.listen(0,'127.0.0.1',resolve);
      }).catch(()=>{throw fail('เปิดพอร์ตสำหรับยืนยันบัญชี ChatGPT บนเครื่องนี้ไม่สำเร็จ');});
      attempt.server.unref();
      attempt.redirectUri='http://127.0.0.1:'+attempt.server.address().port+callbackPath;
      attempt.timer=setTimeout(()=>{
        lastError='หมดเวลายืนยันบัญชี ChatGPT กรุณาลองอีกครั้ง';
        close(attempt);
      },600000);
      attempt.timer.unref();
      pending=attempt;
      lastError=null;
      const params=new URLSearchParams({
        response_type:'code',client_id:profile?.id||dynamicClient,redirect_uri:attempt.redirectUri,
        scope:requestedScopes.join(' '),resource:chatGPTResource,ext_agent_host_id:state.hostId,
        state:attempt.state,nonce:attempt.nonce,code_challenge_method:'S256',
        code_challenge:createHash('sha256').update(attempt.verifier).digest('base64url')
      });
      if(!profile)params.set('agent_name_hint','Nori');
      if(profile?.signedIn&&!canUsePlan(profile))params.set('prompt','consent');
      return {url:authorizeUrl+'?'+params};
    });
  }
  function select(profileId){
    return exclusive(()=>{
      requireIdle();
      if(!find(profileId)?.identity)throw fail('ไม่พบบัญชี ChatGPT ที่เลือก',404);
      close();
      save({...state,activeId:profileId});
      lastError=null;
      return visible();
    });
  }
  function allowLan(enabled){
    return exclusive(()=>{
      requireIdle();
      const profile=find(state.activeId);
      if(!canUsePlan(profile))throw fail('เชื่อมต่อบัญชี ChatGPT ก่อนเปิดใช้งานผ่าน LAN',409);
      replace({...profile,allowLan:enabled});
      return visible();
    });
  }
  function signOut(){
    return exclusive(async()=>{
      requireIdle();
      close();
      const profile=find(state.activeId);
      if(profile?.signedIn)replace({...profile,token:null,signedIn:false,allowLan:false});
      let revoked=true;
      if(profile?.token?.refresh){
        revoked=false;
        for(let i=0;i<2;i++){
          const response=await request(fetchImpl,revokeUrl,{method:'POST',body:new URLSearchParams({
            token:profile.token.refresh,token_type_hint:'refresh_token',client_id:profile.id
          })}).catch(()=>null);
          if(response?.status===200){revoked=true;break;}
          if(response&&response.status<500)break;
        }
      }
      lastError=revoked?null:'ออกจากระบบใน Nori แล้ว กรุณาตรวจการยกเลิกสิทธิ์ใน Settings ของ ChatGPT';
      return visible();
    });
  }
  function credentials(profileId){
    // OAuth refresh tokens rotate. Re-read the profile inside this queue so
    // concurrent model listings and turns always use the latest saved token.
    return exclusive(async()=>{
      const profile=find(state.activeId);
      if(profileId!==undefined&&profileId!==profile?.id)throw fail('บัญชี ChatGPT ที่เลือกเปลี่ยนไป กรุณาเริ่มรอบใหม่',409);
      if(!canUsePlan(profile))throw fail('เชื่อมต่อบัญชีและอนุญาตให้ Nori ใช้แพ็กเกจ ChatGPT ใน Settings',401);
      if(profile.token.expires>Date.now()+60000)return {profileId:profile.id,access:profile.token.access};
      const {ok,payload}=await tokenRequest({grant_type:'refresh_token',client_id:profile.id,
        refresh_token:profile.token.refresh});
      if(!ok){
        if(invalidRefreshCodes.has(payload?.error?.code||payload?.error)){
          replace({...profile,token:null,signedIn:false});
          lastError='เซสชัน ChatGPT หมดอายุ กรุณาเชื่อมต่อบัญชีอีกครั้ง';
          throw fail(lastError,401);
        }
        throw fail('ต่ออายุการเชื่อมต่อ ChatGPT ไม่สำเร็จ กรุณาลองอีกครั้ง');
      }
      const token=parseTokens(payload,profile.token);
      replace({...profile,token});
      if(!canUsePlan(find(profile.id)))throw fail('กรุณาเปิดสิทธิ์ใช้แพ็กเกจ ChatGPT ให้ Nori ใน Settings',403);
      return {profileId:profile.id,access:token.access};
    });
  }
  return {visible,start,select,allowLan,signOut,credentials,isCompleting:()=>!!pending?.received,close:()=>close()};
}
