// Offline acceptance for both Nori-owned Chromium executables after relocation.
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath, pathToFileURL} from 'node:url';
const root=path.resolve(process.argv[2]||fileURLToPath(new URL('..',import.meta.url)));
const browsersDir=path.join(root,'Runtime','Browsers');
const runtimeData=path.join(root,'Data','Runtime');
fs.mkdirSync(runtimeData,{recursive:true});
const dataDir=fs.mkdtempSync(path.join(runtimeData,'ChromiumSmoke-'));
const scratch=path.join(dataDir,'Temp');
const marker=path.join(root,'Plugins','WebAccess','vendor','node_modules','playwright-core','package.json');
if(!fs.existsSync(marker))throw Error('Missing bundled Playwright Core inside Nori');
if(!fs.existsSync(browsersDir))throw Error('Missing Runtime/Browsers inside Nori');
const manifest=JSON.parse(fs.readFileSync(path.join(root,'Plugins','WebAccess','vendor','node_modules','playwright-core','browsers.json'),'utf8'));
const revision=name=>manifest.browsers.find(browser=>browser.name===name)?.revision;
const fullRevision=revision('chromium'),shellRevision=revision('chromium-headless-shell');
if(!fullRevision||!shellRevision||fullRevision!==shellRevision)throw Error('Full Chrome and Headless Shell must use the same Playwright revision');
const fullBinary=path.join(browsersDir,'chromium-'+fullRevision,'chrome-win64','chrome.exe');
const shellBinary=path.join(browsersDir,'chromium_headless_shell-'+shellRevision,'chrome-headless-shell-win64','chrome-headless-shell.exe');
for(const [name,binary] of [['Full Chrome',fullBinary],['Headless Shell',shellBinary]])if(!fs.existsSync(binary))throw Error('Bundled '+name+' executable missing: '+binary);
fs.mkdirSync(scratch,{recursive:true});
const old={PLAYWRIGHT_BROWSERS_PATH:process.env.PLAYWRIGHT_BROWSERS_PATH,TEMP:process.env.TEMP,TMP:process.env.TMP};
process.env.PLAYWRIGHT_BROWSERS_PATH=browsersDir;process.env.TEMP=scratch;process.env.TMP=scratch;
const require=createRequire(path.join(root,'Plugins','WebAccess','vendor','browser.mjs'));
const {chromium}=require('playwright-core');
const {resolveChromeBinary}=await import(pathToFileURL(path.join(root,'Plugins','LocalComputer','vendor','modules','browser-chrome.mjs')).href);
const localComputerChrome=resolveChromeBinary();
if(path.resolve(localComputerChrome)!==path.resolve(fullBinary))throw Error('LocalComputer did not resolve Nori-bundled Full Chrome: '+localComputerChrome);
console.log('LOCALCOMPUTER_BUNDLED_FULL_CHROME_RESOLUTION_OK '+localComputerChrome);
const verify=async(browser,label)=>{const page=await browser.newPage();await page.setContent('<main id="test">'+label+' ready</main>');const text=await page.locator('#test').innerText();if(text!==label+' ready')throw Error(label+' failed offline rendering: '+text);await browser.close()};
let fullBrowser,shellBrowser;
try{
 const env={...process.env,TEMP:scratch,TMP:scratch};
 fullBrowser=await chromium.launch({headless:true,executablePath:fullBinary,env,args:['--no-first-run','--disable-background-networking','--disable-extensions']});
 await verify(fullBrowser,'Full Chrome');fullBrowser=null;console.log('BUNDLED_FULL_CHROME_OFFLINE_LAUNCH_OK '+fullBinary);
 // Without executablePath, Playwright's headless mode resolves the bundled Headless Shell.
 shellBrowser=await chromium.launch({headless:true,env,args:['--no-first-run','--disable-background-networking','--disable-extensions']});
 await verify(shellBrowser,'Headless Shell');shellBrowser=null;console.log('BUNDLED_CHROMIUM_HEADLESS_SHELL_OFFLINE_LAUNCH_OK '+shellBinary);
}finally{
 if(fullBrowser)await fullBrowser.close().catch(()=>{});if(shellBrowser)await shellBrowser.close().catch(()=>{});
 fs.rmSync(dataDir,{recursive:true,force:true,maxRetries:3,retryDelay:100});try{fs.rmdirSync(runtimeData)}catch{}
 for(const key of Object.keys(old))if(old[key]===undefined)delete process.env[key];else process.env[key]=old[key];
}
