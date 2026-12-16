import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createApp} from '../src/server.js';
import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
import {isPrivateLanHost,validateBindHost,checkServerAccess} from '../src/core/lan-access.js';

const pass='a-very-long-private-password-for-nori';
const header=(value=pass,user='nori')=>'Basic '+Buffer.from(user+':'+value).toString('base64');

test('Private LAN host validator allows only specific RFC1918 IPv4 and requires a strong secret',()=>{
  for(const host of ['192.168.1.165','10.0.0.9','172.16.0.1','172.31.255.254'])
    {assert.ok(isPrivateLanHost(host));assert.doesNotThrow(()=>validateBindHost(host,pass));}
  for(const host of ['0.0.0.0','1.1.1.1','127.0.0.2','169.254.0.1','172.32.1.1','100.64.0.1','::','::1','192.169.1.1','example.com']){
    assert.equal(isPrivateLanHost(host),false);
    if(host!=='::1')assert.throws(()=>validateBindHost(host,pass));
  }
  for(const host of ['localhost','127.0.0.1','::1'])assert.doesNotThrow(()=>validateBindHost(host,undefined));
  assert.throws(()=>validateBindHost('192.168.1.165','short'),/NORI_LAN_PASSWORD/);
  assert.throws(()=>validateBindHost('192.168.1.165',undefined),/NORI_LAN_PASSWORD/);
});

test('LAN challenge protects every path, rejects wrong host and wrong credentials',()=>{
  const response={headers:{},setHeader(key,val){this.headers[key]=val;}};
  const request=(host,authorization)=>({headers:{host,...(authorization?{authorization}:{})}});
  const call=(host,authorization)=>{
    response.headers={};
    try{checkServerAccess(request(host,authorization),response,'192.168.1.165',pass);return 200;}
    catch(e){return e.status;}
  };
  assert.equal(call('192.168.1.165:8787'),401);
  assert.equal(response.headers['WWW-Authenticate'],'Basic realm="Nori LAN", charset="UTF-8"');
  assert.equal(call('192.168.1.165:8787',header('wrong')),401);
  assert.equal(call('192.168.1.165:8787',header(pass,'wrong')),401);
  assert.equal(call('127.0.0.1:8787',header()),403);
  assert.equal(call('192.168.1.165:8787',header()),200);
  assert.equal(call('192.168.1.165:8787','Basic bad$'),401);
  assert.equal(call('127.0.0.1:8787'),403);
  assert.equal((()=>{try{checkServerAccess(request('127.0.0.1:8787'),response,'127.0.0.1',null);return 200}catch(e){return e.status}})(),200);
});

test('Real HTTP LAN login gates UI, health, API writes and same-origin protection',async(t)=>{
  const folder=fs.mkdtempSync(path.join(os.tmpdir(),'nori-lan-auth-'));
  const backend={base:'mock://provider',async catalog(){return {online:true,models:[]};},definitionsForUi(){return [];},close(){},};
  const app=createApp({enableUnderstandingLifecycle:false,dataDir:path.join(folder,'Data'),modelBackend:backend,lanPassword:pass,enableAutomaticMemory:false});
  try{
    // The test only runs a live LAN bind on an actual configured interface.
    const host=process.env.NORI_LAN_SMOKE_HOST||'127.0.0.1';
    const assignedPort=await listenFetchSafe(app.server,host);
    const base='http://'+host+':'+assignedPort;
    if(isPrivateLanHost(host)){
      const req=(url,options={})=>fetch(base+url,options);
      for(const url of ['/','/app.js','/api/health','/api/groups']){
        const result=await req(url);assert.equal(result.status,401,url);
        assert.ok(result.headers.get('www-authenticate')?.includes('Nori LAN'));
      }
      const denied=await req('/api/groups',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:'bad'})});
      assert.equal(denied.status,401);
      const wrong=await req('/api/health',{headers:{Authorization:header('wrong')}});
      assert.equal(wrong.status,401);
      const authed={Authorization:header()};
      const valid=await req('/api/health',{headers:authed});assert.equal(valid.status,200);
      assert.equal((await valid.json()).ok,true);
      const cross=await req('/api/groups',{method:'POST',headers:{...authed,'Content-Type':'application/json',Origin:'https://attacker.invalid'},body:JSON.stringify({name:'bad'})});
      assert.equal(cross.status,403);
      const created=await req('/api/groups',{method:'POST',headers:{...authed,'Content-Type':'application/json'},body:JSON.stringify({name:'LAN authorized'})});
      assert.equal(created.status,201);assert.equal((await created.json()).group.name,'LAN authorized');
    }else{
      const ok=await fetch(base+'/api/health');assert.equal(ok.status,200);
    }
  }finally{
    await new Promise(r=>app.server.close(r));
    fs.rmSync(folder,{recursive:true,force:true});
  }
});
