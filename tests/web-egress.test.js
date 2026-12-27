import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import {createWebEgressProxy} from '../src/core/web-egress.js';

const proxyAuth=p=>'Basic '+Buffer.from(p.username+':'+p.password).toString('base64');
async function requestHttp(proxy,target,auth=true){
  return await new Promise((resolve,reject)=>{
    const req=http.request({
      hostname:'127.0.0.1',port:proxy.port,method:'GET',path:target,
      headers:auth?{'Proxy-Authorization':proxyAuth(proxy)}:{}
    },res=>{const pieces=[];res.on('data',c=>pieces.push(c));res.on('end',()=>
      resolve({status:res.statusCode,body:Buffer.concat(pieces).toString()}))});
    req.on('error',reject);req.end();
  });
}
async function requestConnect(proxy,authority,auth=true){
  return await new Promise((resolve,reject)=>{
    const req=http.request({
      hostname:'127.0.0.1',port:proxy.port,method:'CONNECT',path:authority,
      headers:auth?{'Proxy-Authorization':proxyAuth(proxy)}:{}
    });
    req.on('connect',(res,socket,head)=>{
      socket.destroy();resolve(res.statusCode);
    });
    req.on('response',res=>{
      res.resume();res.on('end',()=>resolve(res.statusCode));
    });
    req.on('error',reject);req.end();
  });
}
test('Local Web egress HTTP proxy requires an ephemeral credential and rejects private/localhost targets',async()=>{
  const p=await createWebEgressProxy();
  try{
    assert.equal((await requestHttp(p,'http://example.com/',false)).status,407);
    for(const url of [
      'http://127.0.0.1:8787/api/health','http://169.254.169.254/latest/meta-data/',
      'http://192.168.1.165:8080/','http://localhost/'
    ])assert.equal((await requestHttp(p,url)).status,403,url);
    assert.equal((await requestHttp(p,'file:///C:/Windows/win.ini')).status,400);
    assert.equal(await requestConnect(p,'127.0.0.1:443'),403);
    assert.equal(await requestConnect(p,'169.254.169.254:443'),403);
    assert.equal(await requestConnect(p,'intranet.local:443'),403);
    assert.equal(await requestConnect(p,'example.com:25'),403);
    assert.equal(await requestConnect(p,'example.com:443',false),407);
  }finally{await p.close()}
});
test('All DNS answers are checked again before socket creation, including public->private DNS-rebinding case',async()=>{
  let dials=0,resolutions=0;
  const fakeResolve=async()=>{resolutions++;return[
    {address:'93.184.216.34',family:4},
    {address:'127.0.0.1',family:4}
  ]};
  const p=await createWebEgressProxy({resolve:fakeResolve,dial:async()=>{dials++;throw Error('UNEXPECTED NETWORK DIAL')}});
  try{
    assert.equal(await requestConnect(p,'example.com:443'),403);
    assert.equal((await requestHttp(p,'http://example.com/')).status,403);
    assert.equal(dials,0,'proxy must not dial even when first DNS record appears public');
    assert.equal(resolutions,2);
  }finally{await p.close()}
});
test('HTTPS CONNECT tunnels only to a validated public IP, never re-resolves domain after approval',async()=>{
  const fixture=net.createServer(socket=>{
    socket.on('data',data=>{
      if(data.toString()==='public-test')socket.write('public-ok');
    });
  });
  await listenFetchSafe(fixture);
  const connected=[];
  const p=await createWebEgressProxy({
    resolve:async()=>[{address:'93.184.216.34',family:4}],
    // A mock dial points to the local test fixture; the proxy itself must
    // request the already-validated public IP rather than the DNS hostname.
    dial:(ip,port)=>{
      connected.push({ip,port});
      return new Promise((resolve,reject)=>{
        const s=net.connect(fixture.address().port,'127.0.0.1',()=>resolve(s));
        s.once('error',reject);
      });
    }
  });
  try{
    const response=await new Promise((resolve,reject)=>{
      const req=http.request({
        hostname:'127.0.0.1',port:p.port,method:'CONNECT',path:'example.com:443',
        headers:{'Proxy-Authorization':proxyAuth(p)}
      });
      req.on('connect',(res,socket)=>{
        if(res.statusCode!==200){socket.destroy();reject(Error('Expected 200 CONNECT'));return}
        socket.once('data',chunk=>{socket.destroy();resolve(chunk.toString())});
        socket.resume();
        socket.write('public-test');
      });
      req.on('error',reject);req.end();
    });
    assert.equal(response,'public-ok');
    assert.deepEqual(connected,[{ip:'93.184.216.34',port:443}]);
  }finally{await p.close();await new Promise(resolve=>fixture.close(resolve))}
});

test('browser CONNECT reset during pending DNS is contained and cannot dial after disconnect',async()=>{
  let resolveDNS,acceptedResolve,dials=0;
  const accepted=new Promise(r=>{acceptedResolve=r});
  const p=await createWebEgressProxy({resolve:()=>new Promise(r=>{resolveDNS=r}),dial:async()=>{dials++;throw Error('unexpected disconnected dial')}});
  const socket=net.connect(p.port,'127.0.0.1');socket.on('error',()=>{});
  try{
    p.server.once('connect',(_req,serverSocket)=>acceptedResolve(serverSocket));
    await new Promise((resolve,reject)=>{socket.once('connect',resolve);socket.once('error',reject)});
    socket.write('CONNECT example.com:443 HTTP/1.1\r\nHost: example.com:443\r\nProxy-Authorization: '+proxyAuth(p)+'\r\n\r\n');
    const serverSocket=await accepted;
    assert.equal(typeof resolveDNS,'function');
    assert.doesNotThrow(()=>serverSocket.emit('error',Object.assign(new Error('simulated browser reset'),{code:'ECONNRESET'})));
    assert.equal(serverSocket.destroyed,true);
    resolveDNS([{address:'93.184.216.34',family:4}]);
    await new Promise(r=>setImmediate(r));
    assert.equal(dials,0,'closed browser socket must not create a new remote connection');
    assert.equal(await requestConnect(p,'example.com:443',false),407,'proxy stays operational');
  }finally{if(resolveDNS)resolveDNS([{address:'93.184.216.34',family:4}]);socket.destroy();await p.close()}
});
