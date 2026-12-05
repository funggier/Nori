import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {createApp} from '../src/server.js';

const runtime=path.resolve('Runtime/Browsers');
if(!fs.existsSync(runtime)){console.log('OPENROUTER_UI_SKIPPED browser runtime not installed');process.exit(0);}
process.env.PLAYWRIGHT_BROWSERS_PATH=runtime;
const require=createRequire(path.resolve('Plugins/WebAccess/vendor/package.json'));
const {chromium}=require('playwright-core');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-or-ui-'));
const listen=server=>new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const local=http.createServer((req,res)=>{
  assert.equal(req.url,'/api/tags');
  res.setHeader('Content-Type','application/json');
  res.end(JSON.stringify({models:[{name:'changed-local-model'}]}));
});
const key='ui-fixture-openrouter-key';
const model={base:'mock://ollama',models:async()=>[{id:'initial-local',name:'Local Model'}]};
const usage={prompt_tokens:42,completion_tokens:5};
let stopped=false,generation=0;
const openRouterFetch=async(url,options)=>{
  assert.equal(options.headers.Authorization,'Bearer '+key);
  const pathname=new URL(url).pathname;
  if(pathname.endsWith('/key'))return Response.json({data:{}});
  if(pathname.endsWith('/models'))return Response.json({data:[{
    id:'vendor/chat',name:'Cloud UI Model',context_length:32000,supported_parameters:[]
  }]});
  assert.equal(pathname,'/api/v1/chat/completions');
  const body=JSON.parse(options.body);
  assert.equal(body.model,'vendor/chat');
  assert.equal(body.tools,undefined);
  generation++;
  if(generation===1)return new Response([
    'data: '+JSON.stringify({choices:[{delta:{content:'Cloud UI answer'}}]}),
    'data: '+JSON.stringify({choices:[],usage}),
    'data: [DONE]'
  ].join('\n\n')+'\n\n');
  await new Promise((resolve,reject)=>{
    const abort=()=>{stopped=true;reject(options.signal.reason);};
    if(options.signal.aborted)abort();
    else options.signal.addEventListener('abort',abort,{once:true});
  });
};
const openCodeKey='oc_sk_ui_fixture';
const openCodeFetch=async(url,options)=>{
  assert.equal(options.headers.Authorization,'Bearer '+openCodeKey);
  const route=new URL(url).pathname;
  if(route==='/inference/v1/models')return Response.json({data:[{
    id:'console-chat',type:'chat',name:'Paid Model',limit:{context:65536},
    capabilities:{tools:{supported:false}},recommended_api:'responses'
  },{id:'sample-model-free',type:'chat',name:'Free Test Model'}]});
  if(route==='/console/api/v1/models')return Response.json({
    'opencode-go':{models:{'go-chat':{
      id:'go-chat',type:'chat',name:'Test Model',limit:{context:65536},capabilities:{tools:{supported:false}}
    }}},
    openai:{models:{gpt:{id:'gpt',type:'chat',name:'GPT Model',limit:{context:128000},
      capabilities:{tools:{supported:false}},
      api:{responses:{base_url:'https://opencode.ai/inference/custom/conn_ui_fixture'}}}}}
  });
  if(route==='/inference/custom/conn_ui_fixture/responses'){
    const body=JSON.parse(options.body);
    assert.equal(body.model,'gpt');
    assert.equal(body.store,false);
    return new Response([
      'data: '+JSON.stringify({type:'response.output_text.delta',delta:'Workspace UI answer'}),
      'data: '+JSON.stringify({type:'response.completed',response:{
        status:'completed',output:[],usage:{input_tokens:42,output_tokens:5}
      }})
    ].join('\n\n')+'\n\n');
  }
  const go=route==='/inference/go/openai/v1/chat/completions';
  assert.ok(go||route==='/inference/openai/v1/chat/completions');
  assert.match(options.headers['x-opencode-session'],/^ses_[a-f0-9]{32}$/);
  assert.equal(JSON.parse(options.body).model,go?'go-chat':'console-chat');
  return new Response([
    'data: '+JSON.stringify({choices:[{delta:{content:go?'Go UI answer':'Console UI answer'}}]}),
    'data: '+JSON.stringify({choices:[],usage}),
    'data: [DONE]'
  ].join('\n\n')+'\n\n');
};
const app=createApp({dataDir:path.join(dir,'Data'),modelBackend:model,
  openRouterKey:'',openRouterFetch,openCodeKey:'',openCodeFetch});
const group=app.store.createGroup('Provider UI');
const session=app.store.createSession(group.id,'Provider chat');
let context;
try{
  await Promise.all([listen(app.server),listen(local)]);
  const address='http://127.0.0.1:'+app.server.address().port;
  const ollamaUrl='http://127.0.0.1:'+local.address().port;
  context=await chromium.launchPersistentContext(path.join(dir,'BrowserProfile'),{
    headless:true,serviceWorkers:'block',acceptDownloads:false,args:['--no-first-run','--disable-extensions'],
    viewport:{width:1060,height:800}
  });
  const page=context.pages()[0]||await context.newPage(),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(address,{waitUntil:'domcontentloaded'});
  const provider=page.locator('#modelProvider'),models=page.locator('#modelSelect');
  await page.waitForFunction(()=>document.querySelector('#modelProvider')?.options.length===3);
  assert.equal(await provider.inputValue(),'ollama');
  await page.locator('#settingsBtn').click();
  await page.getByRole('button',{name:'Ollama',exact:true}).click();
  await page.locator('#providerConnectionValue').fill(ollamaUrl);
  await page.locator('#saveProviderConnection').click();
  const status=page.locator('#dialogContent [role=status]');
  await status.getByText('บันทึกการเชื่อมต่อแล้ว',{exact:true}).waitFor();
  await page.getByRole('button',{name:'ทดสอบการเชื่อมต่อ',exact:true}).click();
  await status.getByText('เชื่อมต่อได้ · 1 โมเดล',{exact:true}).waitFor();
  const data=await page.request.get(address+'/api/models');
  assert.equal((await data.json()).models[0].id,'changed-local-model');
  await page.getByRole('button',{name:'‹ Settings',exact:true}).click();
  await page.getByRole('button',{name:'OpenRouter',exact:true}).click();
  const value=page.locator('#providerConnectionValue');
  assert.equal(await value.getAttribute('type'),'password');
  await value.fill(key);
  await page.locator('#saveProviderConnection').click();
  await status.getByText('บันทึกการเชื่อมต่อแล้ว',{exact:true}).waitFor();
  assert.equal(await value.inputValue(),'');
  await page.getByRole('button',{name:'ทดสอบการเชื่อมต่อ',exact:true}).click();
  await status.getByText('เชื่อมต่อได้ · 1 โมเดล',{exact:true}).waitFor();
  await page.locator('#dialogClose').click();

  await provider.selectOption('openrouter');
  assert.equal(await models.inputValue(),'');
  await models.selectOption('openrouter://vendor/chat');
  assert.equal(await page.locator('#agentTools').isDisabled(),true);
  await page.locator('#messageInput').fill('Connect to the cloud model');
  await page.locator('#sendBtn').click();
  await page.getByText('Cloud UI answer',{exact:true}).waitFor();
  await page.locator('#contextUsageText').getByText(/Context 42/).waitFor();
  await page.setViewportSize({width:412,height:740});
  assert.equal(await provider.isVisible(),true);
  await page.locator('#messageInput').fill('Exercise the stop button');
  await page.locator('#sendBtn').click();
  const stop=page.getByRole('button',{name:'หยุดการตอบ',exact:true});
  await stop.waitFor();
  const icon=await stop.evaluate(button=>{
    const grid=getComputedStyle(button),square=getComputedStyle(button,'::before');
    return {place:grid.placeItems,shape:square.width+'x'+square.height,content:button.textContent};
  });
  assert.deepEqual(icon,{place:'center',shape:'15pxx15px',content:''});
  const deadline=Date.now()+10000;
  while(generation<2&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,25));
  assert.equal(generation,2);
  await stop.click();
  await page.getByRole('button',{name:'ส่งข้อความ',exact:true}).waitFor();
  assert.equal(stopped,true);
  await page.reload({waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>document.querySelector('#modelSelect')?.value==='openrouter://vendor/chat');
  assert.equal(await provider.inputValue(),'openrouter');
  await page.setViewportSize({width:1060,height:800});
  await page.locator('#settingsBtn').click();
  await page.getByRole('button',{name:'OpenCode',exact:true}).click();
  assert.equal(await value.getAttribute('type'),'password');
  await value.fill(openCodeKey);
  await page.locator('#saveProviderConnection').click();
  await status.getByText('บันทึกการเชื่อมต่อแล้ว',{exact:true}).waitFor();
  await page.getByRole('button',{name:'ทดสอบการเชื่อมต่อ',exact:true}).click();
  await status.getByText('เชื่อมต่อได้ · 3 โมเดล',{exact:true}).waitFor();
  await page.locator('#dialogClose').click();
  app.store.updateSession(group.id,session.id,{model:'opencode://console/sample-model-free'});
  await page.reload({waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>document.querySelector('#modelProvider')?.value==='opencode'&&
    !document.querySelector('#modelSelect')?.disabled);
  assert.equal(await models.inputValue(),'');
  assert.equal(await models.getByText('Free Test Model',{exact:true}).count(),0);
  assert.equal(await models.locator('optgroup[label="ฟรี · ใช้ในแอป OpenCode"]').count(),0);
  await models.selectOption({label:'Go · Test Model'});
  await page.locator('#messageInput').fill('Connect to OpenCode Go');
  await page.locator('#sendBtn').click();
  await page.getByText('Go UI answer',{exact:true}).waitFor();
  await page.getByRole('button',{name:'ส่งข้อความ',exact:true}).waitFor();
  await page.reload({waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>document.querySelector('#modelSelect')?.value==='opencode://go/go-chat');
  assert.equal(await provider.inputValue(),'opencode');
  await models.selectOption({label:'Workspace · OpenAI · GPT Model'});
  await page.locator('#messageInput').fill('Connect to the workspace model');
  await page.locator('#sendBtn').click();
  await page.getByText('Workspace UI answer',{exact:true}).waitFor();
  await page.getByRole('button',{name:'ส่งข้อความ',exact:true}).waitFor();
  await models.selectOption({label:'Console · Paid Model'});
  await page.locator('#messageInput').fill('Connect to the pay-as-you-go model');
  await page.locator('#sendBtn').click();
  await page.getByText('Console UI answer',{exact:true}).waitFor();
  assert.equal(await page.locator('html').evaluate(element=>getComputedStyle(element).colorScheme),'dark');
  assert.deepEqual(errors,[]);
  console.log('MODEL_PROVIDERS_UI_PASS '+JSON.stringify({
    settings:true,liveEndpointChange:true,openRouter:true,openCodeConsole:true,openCodeFreeHidden:true,openCodeGo:true,openCodeWorkspace:true,reload:true,sse:true,usage:true,mobile:true,stopCentered:true
  }));
}finally{
  if(context)await context.close().catch(()=>{});
  await Promise.all([app.server,local].map(server=>new Promise(resolve=>server.close(resolve))));
  await app.memory.close();
  fs.rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:120});
}
