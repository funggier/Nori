import {openCurrentGroupMenu} from './workspace-navigation-test-helpers.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {createApp} from '../src/server.js';
import {listenFetchSafe} from './helpers/fetch-safe-port.mjs';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
process.env.PLAYWRIGHT_BROWSERS_PATH ||= path.join(root,'Runtime','Browsers');
const {chromium}=createRequire(path.join(root,'Plugins','WebAccess','vendor','package.json'))('playwright-core');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-research-ui-'));
const app=createApp({dataDir:path.join(dir,'Data'),modelBackend:{base:'mock://research-ui',models:async()=>[{id:'mock',name:'Mock'}]},enableAutomaticMemory:false});
let browser;
try{
 const group=app.store.createGroup('Research Workspace'),other=app.store.createGroup('Other Workspace');
 const s=app.store.createSession(group.id,'First','mock');
 app.store.createSession(other.id,'Other','mock');
 const candidate={source:0,role:'user',category:'procedure',title:'Portable relocation fixture',insight:'Test isolated relocation before distribution.',conditions:'Same target OS',quote:'Test relocation'};
 app.workspaceKnowledge.learn(group.id,[candidate],[{userId:'source1',sessionId:s.id,userExcerpt:'Test relocation'}]);
 const pool=app.workspaceKnowledge.related(group.id,[{userExcerpt:'Portable relocation fixture'}]);
 const actionId=crypto.randomUUID();
 app.workspaceKnowledge.observe(group.id,{sessionId:s.id,pluginId:'LocalComputer',args:{},execution:{toolName:'git_status',success:true,actionId,result:{content:[{type:'text',text:JSON.stringify({repo_root:path.join(dir,'private-project'),head:'a'.repeat(40),clean:true})}]}}});
 app.workspaceKnowledge.assess(group.id,[{candidate:0,source:0,relation:'limits',quote:'"clean":true',reason:'Git cleanliness alone is not a relocation test.'}],pool,app.workspaceKnowledge.pendingOutcomes(group.id));
 const life=await app.memory.lifecycle(group.id);
 life.begin({turnId:'research-fixture',sessionId:s.id,baseRevision:0});
 life.update('research-fixture',{phase:'acting',analysis:{interpretation:'Research',goal:'Evaluate portable relocation',context:'Fixture',uncertainty:'Unknown',approach:'Test',continuation:true}});
 for(let i=1;i<=14;i++)await app.memory.checkpointActiveWork(group.id,'research-fixture',{roundsCompleted:i,handoff:{progress:'Attempt '+i,nextStep:'Experiment '+i},resources:{calls:i,reportedCalls:i,promptTokens:10*i,completionTokens:2*i,elapsedMs:100*i}});
 life.update('research-fixture',{phase:'completed'});
 await listenFetchSafe(app.server);
 browser=await chromium.launchPersistentContext(path.join(dir,'Browser'),{headless:true,args:['--no-first-run','--disable-extensions']});
 const page=browser.pages()[0]||await browser.newPage(),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.goto('http://127.0.0.1:'+app.server.address().port,{waitUntil:'domcontentloaded'});
 await page.waitForFunction(()=>document.querySelectorAll('.groupTitle').length===2,null,{timeout:15000});
 await page.locator('.groupTitle').filter({hasText:'Research Workspace'}).click();
 await openCurrentGroupMenu(page);await page.locator('#groupCortex').click();await page.locator('#groupKnowledge').click();
 await page.getByText('Workspace Hypotheses',{exact:true}).click();
 await page.locator('#workspaceHypothesisQuery').fill('Portable relocation');await page.locator('#workspaceHypothesisSearch').click();
 await page.waitForFunction(()=>document.querySelector('#workspaceHypothesisResults')?.textContent.includes('scope_limited'),null,{timeout:10000});
 assert.match(await page.locator('#workspaceHypothesisResults').innerText(),/hypothesis|Git cleanliness alone/);
 await page.getByText('Source excerpts',{exact:true}).click();
 assert.match(await page.locator('#workspaceHypothesisResults').innerText(),/Test relocation/);
 assert.equal(app.workspaceKnowledge.synthesize(group.id,[{method:'deduction',parents:[0],category:'procedure',
  title:'Manifest comparison',insight:'Compare the manifest after moving the portable package.',
  conditions:'Same target OS',test:'Hash the package manifest before and after moving.'}],pool).added,1);
 const conflictId=crypto.randomUUID();
 app.workspaceKnowledge.observe(group.id,{sessionId:s.id,pluginId:'LocalComputer',args:{},execution:{toolName:'git_status',success:true,actionId:conflictId,
  result:{content:[{type:'text',text:JSON.stringify({repo_root:path.join(dir,'private-project'),head:'b'.repeat(40),clean:false})}]}}});
 const receipts=app.workspaceKnowledge.pendingOutcomes(group.id);
 assert.equal(app.workspaceKnowledge.assess(group.id,[{candidate:0,source:receipts.findIndex(x=>x.excerpt.includes('"clean":false')),
  relation:'refutes',quote:'"clean":false',reason:'The fixture raised a new conflict in the original scope.'}],pool,receipts).added,1);
 await page.locator('#workspaceHypothesisQuery').fill('Manifest comparison');
 await page.locator('#workspaceHypothesisSearch').click();
 await page.getByText('Unresolved conflict in source hypothesis “Portable relocation fixture”',{exact:true}).waitFor();
 assert.doesNotMatch(await page.locator('#workspaceHypothesisResults').innerText(),/Eligible for controlled global transfer/);
 await page.locator('#dialogClose').click();
 await openCurrentGroupMenu(page);await page.locator('#groupCortex').click();await page.locator('#groupUnderstanding').click();
 await page.getByRole('button',{name:'Research & Work History',exact:true}).click();
 await page.getByRole('button',{name:'Back to work checkpoints',exact:true}).waitFor({timeout:10000});
 await page.waitForFunction(()=>document.querySelector('#dialogContent').textContent.includes('140 input + 28 output tokens'),null,{timeout:10000});
 assert.match(await page.locator('#dialogContent').innerText(),/140 input \+ 28 output tokens/);
 await page.getByRole('button',{name:'Older checkpoints',exact:true}).click();
 await page.waitForFunction(()=>document.querySelector('#dialogContent').textContent.includes('Experiment 1'),null,{timeout:10000});
 await page.locator('#dialogClose').click();
 await page.locator('.groupTitle').filter({hasText:'Other Workspace'}).click();
 await openCurrentGroupMenu(page);await page.locator('#groupCortex').click();await page.locator('#groupKnowledge').click();
 await page.getByText('Workspace Hypotheses',{exact:true}).click();
 await page.locator('#workspaceHypothesisQuery').fill('Portable relocation');await page.locator('#workspaceHypothesisSearch').click();
 await page.waitForFunction(()=>document.querySelector('#workspaceHypothesisResults')?.textContent.includes('No matching hypotheses'),null,{timeout:10000});
 assert.deepEqual(errors,[]);
 console.log('RESEARCH_KNOWLEDGE_UI_PASS',JSON.stringify({hypotheses:true,provenance:true,assessment:true,inheritedConflict:true,workHistory:true,resourceUsage:true,paging:true,scope:true}));
}finally{
 await browser?.close();
 if(app.server.listening)await new Promise(done=>app.server.close(done));
 for(const key of ['autoMemory','autoRollover','groupContinuity','memory','tools','creativeTools','webTools','epiweaveBroker'])await app[key]?.close?.();
 fs.rmSync(dir,{recursive:true,force:true,maxRetries:8,retryDelay:100});
}