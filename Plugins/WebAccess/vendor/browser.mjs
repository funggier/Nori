import fs from 'node:fs';
import path from 'node:path';
import {createWebEgressProxy} from '../../../src/core/web-egress.js';
import {parsePublicURL,safeResolve} from '../../../src/core/web-security.js';

const err=(message,status=400)=>Object.assign(new Error(message),{status});
export function createWebBrowser({dataDir,browsersDir,executablePath,engine='chromium',headless=true}){
  if(!['chromium','firefox','webkit'].includes(engine))throw err('Unsupported Playwright browser engine');
  const groups=new Map();let playwright=null;
  const requirePublic=async url=>{
    const u=parsePublicURL(url);
    await safeResolve(u);
    return u.href;
  };
  async function start(groupId){
    if(groups.has(groupId))return groups.get(groupId);
    if(groups.size>=3)throw err('Browser group limit reached; close another Web Access browser session',429);
    if(!playwright){
      if(browsersDir)process.env.PLAYWRIGHT_BROWSERS_PATH=browsersDir;
      playwright=await import('playwright-core');
    }
    const dir=path.join(dataDir,'SessionGroups',groupId,'WebAccess','BrowserProfile',engine);
    const browserTemp=path.join(dataDir,'Runtime','BrowserTemp');
    fs.mkdirSync(dir,{recursive:true});
    fs.mkdirSync(browserTemp,{recursive:true});
    const resolvedExe=executablePath?path.resolve(executablePath):undefined;
    if(resolvedExe&&!fs.existsSync(resolvedExe))throw err('Configured browser executable does not exist',503);
    // Start a short-lived authenticated loopback proxy BEFORE the browser.
    // Its dial target is the public IP validated by the Nori DNS guard.
    const egress=await createWebEgressProxy();
    let context;
    try{
      context=await playwright[engine].launchPersistentContext(dir,{
        // Keep Chromium scratch files inside Nori's portable Data folder.
        env:{...process.env,TEMP:browserTemp,TMP:browserTemp},
        ...(resolvedExe?{executablePath:resolvedExe}:{}),
        proxy:egress.proxyOptions,
        headless,acceptDownloads:false,serviceWorkers:'block',javaScriptEnabled:true,
        ignoreHTTPSErrors:false,
        ...(engine==='chromium'?{args:[
          '--no-first-run','--disable-extensions','--disable-background-networking',
          // Chromium must not fall back to its own DNS or implicit direct
          // connections to loopback. The local proxy is the sole DNS exception.
          '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1',
          '--proxy-bypass-list=<-loopback>',
          '--force-webrtc-ip-handling-policy=disable_non_proxied_udp'
        ]}:{})
      });
    }catch(error){
      await egress.close();
      throw err('Browser runtime unavailable. Install the optional '+engine+' browser into Runtime/Browsers using scripts/Install-WebBrowser.ps1 or configure NORI_WEB_BROWSER_EXECUTABLE. '+error.message,503);
    }
    let tab=context.pages()[0]||await context.newPage();
    // All page/network subrequests have their URLs checked independently.
    // A local authenticated egress proxy checks public DNS and pins each
    // connection's destination IP. This interception adds defense in depth;
    // neither mechanism replaces an OS firewall/network sandbox.
    await context.route('**/*',async route=>{
      try{
        await requirePublic(route.request().url());
        await route.continue();
      }catch{await route.abort('blockedbyclient').catch(()=>{})}
    });
    if(typeof context.routeWebSocket==='function')
      await context.routeWebSocket('**/*',ws=>ws.close());
    context.on('page',p=>{
      if(p!==tab)p.close().catch(()=>{});
    });
    tab.on('dialog',d=>d.dismiss().catch(()=>{}));
    tab.on('download',d=>d.cancel().catch(()=>{}));
    const instance={context,tab,egress};
    groups.set(groupId,instance);
    return instance;
  }
  function contentSnapshot(tab){
    return Promise.all([
      tab.title().catch(()=>''),tab.locator('body').innerText({timeout:9000}).catch(()=>'')
    ]).then(([title,text])=>({title:title.slice(0,350),url:tab.url(),
      content:text.slice(0,16000),truncated:text.length>16000}));
  }
  const selector=input=>{
    if(typeof input!=='string'||input.length<1||input.length>300||
       /^\s*(?:javascript|data):/i.test(input))throw err('Invalid CSS selector');
    return input;
  };
  return{
    async open(groupId,url){
      const safe=await requirePublic(url);
      const b=await start(groupId);
      await b.tab.goto(safe,{waitUntil:'domcontentloaded',timeout:25000});
      // Confirm final navigation, not merely the originally supplied URL.
      await requirePublic(b.tab.url());
      return contentSnapshot(b.tab);
    },
    async snapshot(groupId){
      const b=groups.get(groupId);
      if(!b)throw err('Browser not open for this SessionGroup',404);
      return contentSnapshot(b.tab);
    },
    async click(groupId,cssSelector){
      const b=groups.get(groupId);
      if(!b)throw err('Browser not open for this SessionGroup',404);
      await b.tab.locator(selector(cssSelector)).first().click({timeout:10000});
      await b.tab.waitForLoadState('domcontentloaded',{timeout:9000}).catch(()=>{});
      await requirePublic(b.tab.url());
      return contentSnapshot(b.tab);
    },
    async fill(groupId,cssSelector,value){
      const b=groups.get(groupId);
      if(!b)throw err('Browser not open for this SessionGroup',404);
      if(typeof value!=='string'||value.length>4000)throw err('Form value too long');
      await b.tab.locator(selector(cssSelector)).first().fill(value,{timeout:10000});
      return contentSnapshot(b.tab);
    },
    async close(groupId){
      const b=groups.get(groupId);if(!b)return{closed:false};
      groups.delete(groupId);
      try{await b.context.close()}finally{await b.egress.close()}
      return{closed:true};
    },
    async closeAll(){
      for(const [gid] of groups)await this.close(gid).catch(()=>{});
    }
  };
}