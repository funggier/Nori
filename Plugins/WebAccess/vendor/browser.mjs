import fs from 'node:fs';
import path from 'node:path';
import {createWebEgressProxy} from '../../../src/core/web-egress.js';
import {parsePublicURL,safeResolve} from '../../../src/core/web-security.js';

const err=(message,status=400)=>Object.assign(new Error(message),{status});

const operatorKeys=new Set(['Enter','Tab','Backspace','Delete','Escape','ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End','PageUp','PageDown','Space','Control+a','Control+z','Control+y','Shift+Tab']);
const inputFields={
  click:['x','y','count'],scroll:['x','y','dx','dy'],type:['text'],key:['key'],
  navigate:['url'],back:[],forward:[],reload:[]
};
const coord=v=>Number.isFinite(v)&&v>=0&&v<=1;
const delta=v=>Number.isFinite(v)&&Math.abs(v)<=1200;
export function validateOperatorInput(action){
  if(!action||typeof action!=='object'||Array.isArray(action)||!Object.hasOwn(inputFields,action.kind)||
    Object.keys(action).some(k=>k!=='kind'&&!inputFields[action.kind].includes(k)))throw err('Invalid NoriComputer operator input');
  const {kind}=action;
  if(kind==='click'&&(!coord(action.x)||!coord(action.y)||action.count!==undefined&&![1,2].includes(action.count)))throw err('Invalid browser click');
  if(kind==='scroll'&&(!coord(action.x)||!coord(action.y)||!delta(action.dx)||!delta(action.dy)))throw err('Invalid browser scroll');
  if(kind==='type'&&(typeof action.text!=='string'||action.text.length<1||action.text.length>4000))throw err('Invalid browser text');
  if(kind==='key'&&!operatorKeys.has(action.key))throw err('Unsupported browser key');
  if(kind==='navigate'){
    if(typeof action.url!=='string'||action.url.length>4096)throw err('Invalid browser URL');
    parsePublicURL(action.url);
  }
  return action;
}
export function createWebBrowser({dataDir,browsersDir,executablePath,engine='chromium',headless=true}){
  if(!['chromium','firefox','webkit'].includes(engine))throw err('Unsupported Playwright browser engine');
  const groups=new Map();let playwright=null,starting=0;
  const requirePublic=async url=>{
    const u=parsePublicURL(url);
    await safeResolve(u);
    return u.href;
  };
  async function start(groupId){
    if(groups.has(groupId))return groups.get(groupId);
    if(groups.size+starting>=3)throw err('Browser group limit reached; close another Web Access browser session',429);
    starting++;
    try{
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
        headless,viewport:{width:1280,height:800},acceptDownloads:false,serviceWorkers:'block',javaScriptEnabled:true,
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
    try{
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
    }catch(error){try{await context.close()}finally{await egress.close()}throw error}
    }finally{starting--}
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
    async operatorStatus(groupId){
      const b=groups.get(groupId);
      if(b?.tab.isClosed()){await this.close(groupId);return{open:false}}
      return{open:!!b};
    },
    async operatorStart(groupId){
      if(!(await this.operatorStatus(groupId)).open)await start(groupId);
      return this.operatorStatus(groupId);
    },
    async operatorFrame(groupId){
      const b=groups.get(groupId);
      if(!b||b.tab.isClosed())throw err('Browser is not open for this SessionGroup',404);
      const size=b.tab.viewportSize();
      if(!size)throw err('Browser viewport unavailable',503);
      const bytes=await b.tab.screenshot({type:'jpeg',quality:65,timeout:5000});
      if(bytes.length>1_500_000)throw err('Browser frame exceeded size limit',503);
      return {mimeType:'image/jpeg',image:bytes.toString('base64'),width:size.width,height:size.height,url:b.tab.url()};
    },
    async operatorInput(groupId,raw){
      const action=validateOperatorInput(raw);
      const b=groups.get(groupId);
      if(!b||b.tab.isClosed())throw err('Browser is not open for this SessionGroup',404);
      const tab=b.tab,{kind}=action;
      if(kind==='navigate'){
        const safe=await requirePublic(action.url);
        await tab.goto(safe,{waitUntil:'domcontentloaded',timeout:25000});
        await requirePublic(tab.url());
      }else if(kind==='back'||kind==='forward'||kind==='reload'){
        const options={waitUntil:'domcontentloaded',timeout:25000};
        if(kind==='back')await tab.goBack(options);
        if(kind==='forward')await tab.goForward(options);
        if(kind==='reload')await tab.reload(options);
        if(tab.url()!=='about:blank')await requirePublic(tab.url());
      }else if(kind==='click'||kind==='scroll'){
        const size=tab.viewportSize();
        if(!size)throw err('Browser viewport unavailable',503);
        const x=Math.min(size.width-1,Math.floor(action.x*size.width));
        const y=Math.min(size.height-1,Math.floor(action.y*size.height));
        if(kind==='click')await tab.mouse.click(x,y,{clickCount:action.count??1});
        else {await tab.mouse.move(x,y);await tab.mouse.wheel(action.dx,action.dy)}
      }else if(kind==='type')await tab.keyboard.insertText(action.text);
      else if(kind==='key')await tab.keyboard.press(action.key);
      return {ok:true};
    },
    async close(groupId){
      const b=groups.get(groupId);if(!b)return{closed:false};
      groups.delete(groupId);
      try{await b.context.close()}finally{await b.egress.close()}
      return{closed:true};
    },
    async closeAll(){
      const failed=[];for(const [gid] of groups)try{await this.close(gid)}catch(e){failed.push(e)}
      if(failed.length)throw err('Browser cleanup failed',503);
    }
  };
}