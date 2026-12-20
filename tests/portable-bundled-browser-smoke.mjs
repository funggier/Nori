// Offline Chromium/Playwright launch acceptance for a moved portable folder.
// Usage: Runtime\node.exe tests\portable-bundled-browser-smoke.mjs [Nori root]
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const root=path.resolve(process.argv[2]||fileURLToPath(new URL('..',import.meta.url)));
const browsersDir=path.join(root,'Runtime','Browsers');
const runtimeData=path.join(root,'Data','Runtime');
fs.mkdirSync(runtimeData,{recursive:true});
const dataDir=fs.mkdtempSync(path.join(runtimeData,'ChromiumSmoke-'));
const scratch=path.join(dataDir,'Temp');
const profile=path.join(dataDir,'Profile');
const marker=path.join(root,'Plugins','WebAccess','vendor','node_modules','playwright-core','package.json');
if(!fs.existsSync(marker))throw Error('Missing bundled Playwright Core inside Nori');
if(!fs.existsSync(browsersDir))throw Error('Missing Runtime/Browsers inside Nori');
const browserManifest=JSON.parse(fs.readFileSync(path.join(root,'Plugins','WebAccess','vendor','node_modules','playwright-core','browsers.json'),'utf8'));
const shellRevision=browserManifest.browsers.find(browser=>browser.name==='chromium-headless-shell')?.revision;
if(!shellRevision)throw Error('Playwright Chromium Headless Shell revision is missing');
const shellBinary=path.join(browsersDir,'chromium_headless_shell-'+shellRevision,'chrome-headless-shell-win64','chrome-headless-shell.exe');
if(!fs.existsSync(shellBinary))throw Error('Bundled Chromium Headless Shell executable is missing');
if(fs.readdirSync(browsersDir,{withFileTypes:true}).some(entry=>entry.isDirectory()&&/^chromium-\d+$/.test(entry.name)))
  throw Error('Portable package unexpectedly contains the full Chrome for Testing browser binary');
fs.mkdirSync(scratch,{recursive:true});
const old={PLAYWRIGHT_BROWSERS_PATH:process.env.PLAYWRIGHT_BROWSERS_PATH,TEMP:process.env.TEMP,TMP:process.env.TMP};
process.env.PLAYWRIGHT_BROWSERS_PATH=browsersDir;
process.env.TEMP=scratch;
process.env.TMP=scratch;
const require=createRequire(path.join(root,'Plugins','WebAccess','vendor','browser.mjs'));
const {chromium}=require('playwright-core');
let context;
try {
  context=await chromium.launchPersistentContext(profile,{
    headless:true,acceptDownloads:false,
    env:{...process.env,TEMP:scratch,TMP:scratch},
    args:['--no-first-run','--disable-background-networking','--disable-extensions']
  });
  const page=context.pages()[0]||await context.newPage();
  await page.setContent('<title>Nori Portable Chromium</title><main id="test">portable ready</main>');
  const text=await page.locator('#test').innerText();
  if(text!=='portable ready')throw Error('Bundled Chromium failed local page rendering');
  if(!path.resolve(profile).toLowerCase().startsWith(path.resolve(root).toLowerCase()+path.sep))throw Error('Browser profile escaped Nori root');
  console.log('BUNDLED_CHROMIUM_HEADLESS_SHELL_OFFLINE_LAUNCH_OK '+shellBinary);
} finally {
  if(context)await context.close().catch(()=>{});
  fs.rmSync(dataDir,{recursive:true,force:true,maxRetries:3,retryDelay:100});
  // Remove the empty runtime folder only if this acceptance test left it empty.
  try{fs.rmdirSync(runtimeData)}catch{}
  // Browser scratch is isolated and must not delete existing app data.
  for(const k of Object.keys(old)){
    if(old[k]===undefined)delete process.env[k];else process.env[k]=old[k];
  }
}