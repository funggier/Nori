import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {createWebEgressProxy} from '../src/core/web-egress.js';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const browserDir=path.join(root,'Runtime','Browsers');
if(!fs.existsSync(browserDir))throw Error('Portable Playwright Chromium not installed');
process.env.PLAYWRIGHT_BROWSERS_PATH=browserDir;
const require=createRequire(path.join(root,'Plugins','WebAccess','vendor','package.json'));
const {chromium}=require('playwright-core');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'nori-web-egress-live-'));
let hits=0;
const local=http.createServer((_req,res)=>{hits++;res.end('PRIVATE_FIXTURE_RESPONSE')});
await new Promise(r=>local.listen(0,'127.0.0.1',r));
const port=local.address().port;
const egress=await createWebEgressProxy();
let context;
const result={};
try{
  context=await chromium.launchPersistentContext(path.join(temp,'profile'),{
    proxy:egress.proxyOptions,
    headless:true,acceptDownloads:false,serviceWorkers:'block',javaScriptEnabled:true,
    args:[
      '--no-first-run','--disable-extensions','--disable-background-networking',
      '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1',
      '--proxy-bypass-list=<-loopback>',
      '--force-webrtc-ip-handling-policy=disable_non_proxied_udp'
    ]
  });
  const page=context.pages()[0]||await context.newPage();
  await page.goto('https://example.com/',{waitUntil:'domcontentloaded',timeout:25000});
  result.publicOK=(await page.title()).includes('Example');
  try{await page.goto('http://127.0.0.1:'+port+'/local-only',{timeout:7000})}
  catch(e){result.privateError=e.message.slice(0,150)}
  // A malicious public page may attempt an active fetch into the user's LAN.
  // It must fail before the local fixture ever receives a request.
  await page.goto('https://example.com/',{waitUntil:'domcontentloaded',timeout:25000});
  await page.evaluate(async url=>{
    await fetch(url,{mode:'no-cors',cache:'no-store'}).catch(()=>{});
  },'http://127.0.0.1:'+port+'/script-fetch');
  await page.waitForTimeout(150);
  result.privateServerHits=hits;
  result.privateBlocked=hits===0;
  console.log('BROWSER_EGRESS_LIVE '+JSON.stringify(result));
  if(!result.publicOK||!result.privateBlocked)process.exitCode=2;
}finally{
  if(context)await context.close().catch(()=>{});
  await egress.close();
  await new Promise(r=>local.close(r));
  fs.rmSync(temp,{recursive:true,force:true,maxRetries:5,retryDelay:100});
}
