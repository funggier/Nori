import fs from 'node:fs';
import path from 'node:path';
import {createWebEgressProxy} from '../../../src/core/web-egress.js';
import {parsePublicURL,safeResolve} from '../../../src/core/web-security.js';
import {createNativeWindowController} from './native-window-stream.mjs';
import {inspectBrowserProfileAccess} from './browser-profile.mjs';
import {createProfileAliasManager} from './browser-profile-alias.mjs';

const err=(message,status=400)=>Object.assign(new Error(message),{status});

const operatorKeys=new Set(['Enter','Tab','Backspace','Delete','Escape','ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End','PageUp','PageDown','Space','Control+a','Control+z','Control+y','Control+l','Shift+Tab']);
const inputFields={
  click:['x','y','count'],scroll:['x','y','dx','dy'],type:['text'],key:['key'],move:['x','y','drag'],down:['x','y'],up:['x','y'],rightclick:['x','y'],restore:[],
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
  if(['move','down','up','rightclick'].includes(kind)&&(!coord(action.x)||!coord(action.y)||(kind==='move'&&action.drag!==undefined&&typeof action.drag!=='boolean')))throw err('Invalid native pointer');
  if(kind==='type'&&(typeof action.text!=='string'||action.text.length<1||action.text.length>4000))throw err('Invalid browser text');
  if(kind==='key'&&!operatorKeys.has(action.key))throw err('Unsupported browser key');
  if(kind==='navigate'){
    if(typeof action.url!=='string'||action.url.length>4096)throw err('Invalid browser URL');
    parsePublicURL(action.url);
  }
  return action;
}
export function createWebBrowser({dataDir,browsersDir,executablePath,engine='chromium',headless=true,nativeWindowHelper,windowFps=12,profileAliasManager}){
  if(!['chromium','firefox','webkit'].includes(engine))throw err('Unsupported Playwright browser engine');
  const groups=new Map();let playwright=null,starting=0;
  const nativeMode=engine==='chromium'&&process.platform==='win32'&&!headless&&typeof nativeWindowHelper==='string'&&fs.existsSync(nativeWindowHelper);
  const displayMode=nativeMode?'native-window':'viewport-preview';
  const alias=profileAliasManager||createProfileAliasManager({dataDir});
  const inspectProfile=groupId=>inspectBrowserProfileAccess({dataDir,groupId,engine,nativeMode},alias);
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
    const access=inspectProfile(groupId);if(!access.ready)throw err(access.reason,409);
    let dir=access.directory;
    if(!playwright){
      if(browsersDir)process.env.PLAYWRIGHT_BROWSERS_PATH=browsersDir;
      playwright=await import('playwright-core');
    }
    let browserTemp=path.join(dataDir,'Runtime','BrowserTemp');
    if(access.mode.startsWith('alias-')){const root=alias.acquire();dir=path.join(root,path.relative(dataDir,access.directory));browserTemp=path.join(root,'Runtime','BrowserTemp');}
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
        headless,viewport:nativeMode?null:{width:1280,height:800},acceptDownloads:false,serviceWorkers:'block',javaScriptEnabled:true,
        ignoreHTTPSErrors:false,
        ...(engine==='chromium'?{args:[
          '--no-first-run','--disable-extensions','--disable-background-networking',
          ...(nativeMode?['--window-size=1280,900','--force-renderer-accessibility','--disable-backgrounding-occluded-windows']:[]),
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
    const instance={context,tab,egress,native:nativeMode?createNativeWindowController({helper:nativeWindowHelper,profile:dir,executablePath:resolvedExe||playwright[engine].executablePath(),fps:windowFps}):null,viewers:new Set(),cursor:null,cursorPage:null,windowId:null,blockedPages:new WeakSet()};
    const attach=p=>{
      p.on('dialog',d=>d.dismiss().catch(()=>{}));p.on('download',d=>d.cancel().catch(()=>{}));
      p.on('framenavigated',f=>{
        if(f!==p.mainFrame())return;
        const url=p.url();if(isPreviewable(url)){instance.blockedPages.delete(p);return}
        // Native UI navigation may originate outside Playwright's page API.
        // Suppress any captured view of an ineligible tab and replace it with a blank page.
        instance.blockedPages.add(p);void p.goto('about:blank',{waitUntil:'domcontentloaded',timeout:5000}).catch(()=>p.close().catch(()=>{}));
      });
    };
    const chromeWindowId=async p=>{const c=await context.newCDPSession(p);try{return (await c.send('Browser.getWindowForTarget')).windowId}finally{await c.detach().catch(()=>{})}};
    attach(tab);if(nativeMode)instance.windowId=await chromeWindowId(tab);
    context.on('page',p=>{
      if(!nativeMode){if(p!==tab)p.close().catch(()=>{});return}
      attach(p);void (async()=>{try{if(await chromeWindowId(p)!==instance.windowId){await p.close();return}instance.tab=p;if(!isPreviewable(p.url()))await p.goto('about:blank',{waitUntil:'domcontentloaded',timeout:5000})}catch{await p.close().catch(()=>{})}})();
    });
    groups.set(groupId,instance);
    return instance;
    }catch(error){try{await context.close()}finally{await egress.close()}throw error}
    }finally{starting--;if(!groups.size&&!starting)alias.release()}
  }
  function isPreviewable(url){
    if(url==='about:blank'||url===''||/^chrome:\/\/(?:newtab|new-tab-page)\/?$/.test(url))return true;
    try{parsePublicURL(url);return true}catch{return false}
  }
  async function activeTab(b){
    if(!b.native)return b.tab;
    const pages=b.context.pages().filter(p=>!p.isClosed());
    if(!pages.length)throw err('Browser has no tab',404);
    if(pages.length===1){b.tab=pages[0];return b.tab}
    // The physical window may be occluded or not foreground; DOM visibility can
    // lag a native tab selection. The actual browser omnibox is a second exact
    // selector only when the user isn't editing it, and only for a unique URL.
    if(!b.addressFocused){
      const selected=(await b.native.probe().catch(()=>null))?.selectedTitle;
      if(selected){
        const titled=await Promise.all(pages.map(async p=>({p,title:await p.title().catch(()=>'' )})));
        const matches=titled.filter(({title})=>title&&(selected===title||selected.startsWith(title+' - ')));
        if(matches.length===1){b.tab=matches[0].p;return b.tab;}
      }
    }
    if(!b.addressFocused){
      const address=await b.native.address('address-read').catch(()=>null);
      if(address!==null){
        const normalized=url=>String(url||'').trim().replace(/^https?:\/\//i,'').replace(/\/$/,'');
        const matches=pages.filter(p=>address.trim()?normalized(p.url())===normalized(address):/^(about:blank|chrome:\/\/(newtab|new-tab-page)\/?$)/.test(p.url()));
        if(matches.length===1){b.tab=matches[0];return b.tab}
      }
    }
    const visible=(await Promise.all(pages.map(async p=>({p,visible:await p.evaluate(()=>document.visibilityState==='visible').catch(()=>false)})))).filter(x=>x.visible);
    if(visible.length!==1)throw err('Cannot identify the active Chromium tab; select one tab before returning control',409);
    b.tab=visible[0].p;return b.tab;
  }
  function safeNativeFrame(b,f){
    if(!b.native||b.tab?.isClosed()||b.blockedPages.has(b.tab)||!isPreviewable(b.tab.url()))return null;
    // Other pages can be selected through native window chrome; never stream a known private/non-public tab.
    if(b.context.pages().some(p=>b.blockedPages.has(p)||!isPreviewable(p.url())))return null;
    return {...f,url:b.tab.url(),displayMode,cursor:b.cursor};
  }
  function emitCursor(b){const f=b.native?.latest;if(!f)return;const frame=safeNativeFrame(b,f);if(frame)for(const v of [...b.viewers]){try{v(frame)}catch{b.viewers.delete(v)}}}
  async function moveAgentCursor(b,tab,loc){
    if(!b.native||!b.viewers.size)return;
    const doc=await b.native.probe().catch(()=>null);if(!doc?.document){b.cursor=null;emitCursor(b);return;}
    await loc.scrollIntoViewIfNeeded({timeout:10000});const box=await loc.boundingBox();if(!box)return;
    const viewport=await tab.evaluate(()=>({width:innerWidth,height:innerHeight}));if(viewport.width<1||viewport.height<1)return;
    const target={x:Math.max(0,Math.min(viewport.width-1,box.x+box.width/2)),y:Math.max(0,Math.min(viewport.height-1,box.y+box.height/2))};
    const from=b.cursorPage===tab&&b.cursor?.page?b.cursor.page:{x:0,y:0},steps=(from.x===target.x&&from.y===target.y)?1:7;
    for(let i=1;i<=steps;i++){
      const x=from.x+(target.x-from.x)*i/steps,y=from.y+(target.y-from.y)*i/steps;await tab.mouse.move(x,y);
      const cx=(doc.document.x-doc.x+x/viewport.width*doc.document.width)/doc.width,cy=(doc.document.y-doc.y+y/viewport.height*doc.document.height)/doc.height;
      b.cursor={x:Math.max(0,Math.min(1,cx)),y:Math.max(0,Math.min(1,cy)),owner:'agent',phase:'move',page:{x,y}};b.cursorPage=tab;emitCursor(b);
      if(i<steps)await new Promise(r=>setTimeout(r,12));
    }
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
      const tab=await activeTab(b);await tab.goto(safe,{waitUntil:'domcontentloaded',timeout:25000});
      await requirePublic(tab.url());return contentSnapshot(tab);
    },
    async snapshot(groupId){
      const b=groups.get(groupId);
      if(!b)throw err('Browser not open for this SessionGroup',404);
      const tab=await activeTab(b);if(tab.url()!=='about:blank')await requirePublic(tab.url());return contentSnapshot(tab);
    },
    async click(groupId,cssSelector){
      const b=groups.get(groupId);
      if(!b)throw err('Browser not open for this SessionGroup',404);
      const tab=await activeTab(b);if(tab.url()!=='about:blank')await requirePublic(tab.url());const loc=tab.locator(selector(cssSelector)).first();
      await moveAgentCursor(b,tab,loc);await loc.click({timeout:10000});if(b.cursor){b.cursor={...b.cursor,phase:'click'};emitCursor(b)}
      await tab.waitForLoadState('domcontentloaded',{timeout:9000}).catch(()=>{});await requirePublic(tab.url());return contentSnapshot(tab);
    },
    async fill(groupId,cssSelector,value){
      const b=groups.get(groupId);
      if(!b)throw err('Browser not open for this SessionGroup',404);
      if(typeof value!=='string'||value.length>4000)throw err('Form value too long');
      const tab=await activeTab(b);if(tab.url()!=='about:blank')await requirePublic(tab.url());await tab.locator(selector(cssSelector)).first().fill(value,{timeout:10000});return contentSnapshot(tab);
    },
    async operatorStatus(groupId){
      const b=groups.get(groupId),{directory,...profileStatus}=inspectProfile(groupId);
      if(b&&!b.context.pages().some(p=>!p.isClosed())){await this.close(groupId);return{open:false,displayMode,profileStatus}}
      return{open:!!b,displayMode,profileStatus};
    },
    async operatorStart(groupId){
      if(!(await this.operatorStatus(groupId)).open)await start(groupId);
      return this.operatorStatus(groupId);
    },
    displayMode,
    async operatorSubscribe(groupId,listener,onError){
      const b=groups.get(groupId);if(!b?.native)throw err('Native Browser Window is not available',503);b.viewers.add(listener);
      let release;try{release=await b.native.subscribe(f=>{const frame=safeNativeFrame(b,f);if(frame)listener(frame)},onError)}catch(e){b.viewers.delete(listener);throw e}
      return async()=>{b.viewers.delete(listener);await release()};
    },
    async operatorReturn(groupId){const b=groups.get(groupId);if(b?.native){await activeTab(b);b.addressFocused=false;b.pageFocused=false;b.addressDraft=null}},
    async operatorFrame(groupId){
      const b=groups.get(groupId);
      if(!b||b.tab.isClosed())throw err('Browser is not open for this SessionGroup',404);
      if(b.native)throw err('Native window uses the live stream, not viewport screenshots',409);
      const size=b.tab.viewportSize();
      if(!size)throw err('Browser viewport unavailable',503);
      const bytes=await b.tab.screenshot({type:'jpeg',quality:65,timeout:5000});
      if(bytes.length>1_500_000)throw err('Browser frame exceeded size limit',503);
      return {mimeType:'image/jpeg',image:bytes.toString('base64'),width:size.width,height:size.height,url:b.tab.url()};
    },
    async operatorInput(groupId,raw,observedFrame=null){
      const action=validateOperatorInput(raw);
      const b=groups.get(groupId);
      if(!b||b.tab.isClosed())throw err('Browser is not open for this SessionGroup',404);
      const {kind}=action;let tab;try{tab=await activeTab(b)}catch(e){if(b.native&&['click','scroll','move','down','up','rightclick','restore','type','key'].includes(kind))tab=b.tab;else throw e}
      if(b.native&&!['navigate','back','forward','reload'].includes(kind)){
        const frame=observedFrame||b.native.latest;
        if(kind==='click'&&frame){
          const p=await b.native.probe().catch(()=>null),r=p?.address;
          const x=frame.x+Math.min(frame.width-1,Math.floor(action.x*frame.width)),y=frame.y+Math.min(frame.height-1,Math.floor(action.y*frame.height));
          b.addressFocused=!!(r&&x>=r.x&&x<r.x+r.width&&y>=r.y&&y<r.y+r.height);const doc=p?.document;b.pageFocused=!!(doc&&x>=doc.x&&x<doc.x+doc.width&&y>=doc.y&&y<doc.y+doc.height);b.addressDraft=null;
        }
        if(b.addressFocused&&kind==='key'&&action.key==='Control+a'){
          b.addressDraft='';await b.native.address('address-select').catch(()=>{});return {ok:true};
        }
        if(b.addressFocused&&kind==='type'&&typeof b.addressDraft==='string'){
          const draft=b.addressDraft+action.text;await b.native.address('address-set',draft);b.addressDraft=draft;return {ok:true};
        }
        if(b.addressFocused&&kind==='key'&&action.key==='Backspace'&&typeof b.addressDraft==='string'){
          const draft=b.addressDraft.slice(0,-1);await b.native.address('address-set',draft);b.addressDraft=draft;return {ok:true};
        }
        if(b.addressFocused&&kind==='key'&&action.key==='Enter'){
          const raw=(typeof b.addressDraft==='string'?b.addressDraft:await b.native.address('address-read')).trim();
          // Address-bar Enter is a navigation operation: validate before allowing it,
          // unlike forwarding arbitrary strings/shortcuts to browser chrome.
          const value=/^https?:\/\//i.test(raw)?raw:/^[^\s:/\\]+(?:\.[^\s:/\\]+)+(?:\/.*)?$/.test(raw)?'https://'+raw:raw;
          const safe=await requirePublic(value);tab=await activeTab(b);b.addressFocused=false;b.pageFocused=false;b.addressDraft=null;
          await tab.goto(safe,{waitUntil:'domcontentloaded',timeout:25000});await requirePublic(tab.url());return {ok:true};
        }
        if(b.pageFocused&&kind==='key'&&['Control+a','Control+z','Control+y'].includes(action.key)){await tab.keyboard.press(action.key);return {ok:true}}
        await b.native.input(action,frame);if(['click','rightclick','up','key'].includes(kind)){await new Promise(r=>setTimeout(r,140));const before=b.tab;await activeTab(b).catch(()=>{});if(b.context.pages().length>1&&b.tab===before){await new Promise(r=>setTimeout(r,100));await activeTab(b).catch(()=>{})}emitCursor(b)}return{ok:true};
      }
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
      try{await b.native?.close()}finally{try{await b.context.close()}finally{await b.egress.close()}}
      if(!groups.size&&!starting)alias.release();
      return{closed:true};
    },
    async closeAll(){
      const failed=[];for(const [gid] of groups)try{await this.close(gid)}catch(e){failed.push(e)}
      if(failed.length)throw err('Browser cleanup failed',503);
      if(!starting)alias.release();
    }
  };
}