import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createStore} from '../src/core/storage.js';
import {createWebToolBroker} from '../src/core/web-tools.js';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'nori-web-public-smoke-'));
const store=createStore(path.join(temp,'Data')),group=store.createGroup('Web public live smoke');
const browserInstalled=fs.existsSync(path.join(root,'Runtime','Browsers'));
const broker=createWebToolBroker({store,pluginDir:path.join(root,'Plugins')});
store.setPluginAccess(group.id,'WebAccess',true,0);
store.setPluginPermission(group.id,'WebAccess','allow',1,true); // Only a temporary smoke test Group.
const outcomes={browserInstalled,plugin:'WebAccess'};
async function invoke(name,args){
  const ticket=await broker.prepare(group.id,name,args);
  return(await broker.execute(group.id,ticket.ticketId,true)).result.structuredContent;
}
try{
  const read=await invoke('web_read',{url:'https://example.com/'});
  outcomes.reader={ok:read.url.startsWith('https://example.com'),title:read.title,
    chars:read.content.length,finalURL:read.url};
  try{
    const search=await invoke('web_search',{query:'Thailand',provider:'wikipedia',language:'en',limit:3});
    outcomes.wikipedia={ok:search.scope==='wikipedia-articles'&&search.count>0,
      resultCount:search.count,first:search.results[0]?.title||null};
  }catch(e){outcomes.wikipedia={ok:false,error:e.message}}
  if(browserInstalled){
    try{
      const page=await invoke('web_browser_open',{url:'https://example.com/'});
      outcomes.browser={ok:page.url.startsWith('https://example.com')&&page.content.length>60,
        title:page.title,characters:page.content.length};
      await invoke('web_browser_close',{});
    }catch(e){outcomes.browser={ok:false,error:e.message.slice(0,350)}}
  }
  console.log('WEB_ACCESS_LIVE '+JSON.stringify(outcomes));
  if(!outcomes.reader.ok||browserInstalled&&!outcomes.browser?.ok)process.exitCode=2;
}finally{
  await broker.close();
  fs.rmSync(temp,{recursive:true,force:true,maxRetries:6,retryDelay:300});
}
