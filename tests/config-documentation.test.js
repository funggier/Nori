import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('..',import.meta.url));
const file=relative=>fs.readFileSync(path.join(root,relative),'utf8');
const envPattern=/(?:process\.env|(?<![\w.])env)\.(NORI_[A-Z0-9_]+)|\$env:(NORI_[A-Z0-9_]+)/g;
function sourcePaths(parent){
  const found=[];
  const walk=dir=>{
    for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
      if(['node_modules','.git','dist','Runtime','Data'].includes(entry.name))continue;
      const full=path.join(dir,entry.name);
      if(entry.isDirectory())walk(full);
      else if(/\.(?:js|mjs|ps1|cmd)$/.test(entry.name))found.push(full);
    }
  };
  walk(path.join(root,parent));
  return found;
}
const runtimeSources=[...sourcePaths('src'),...sourcePaths('scripts'),...sourcePaths('Plugins')];
const expected=new Set();
for(const p of runtimeSources){
  const body=fs.readFileSync(p,'utf8');
  for(const m of body.matchAll(envPattern)){
    const key=m[1]||m[2];
    if(!key.startsWith('NORI_LAUNCH_')&&!['NORI_RUN_BROWSER_E2E','NORI_TEST_CHROME_BINARY','NORI_TEST_LOCALPYTHON_MODEL','NORI_TEST_TTS_MODEL','NORI_TEST_PAXA_MODEL','NORI_TEST_STREAMING_MODEL','NORI_TEST_PAXA_STREAM_MODEL','NORI_TEST_THAI_WAV','NORI_SHUTDOWN_TOKEN'].includes(key))expected.add(key);
  }
}

test('Every user-supported NORI environment override has a complete Config sample and Thai manual entry',()=>{
  const example=file('Config/Local.example.cmd');
  const guide=file('docs/CONFIG_TH.md');
  const tick=String.fromCharCode(96);
  assert.equal(expected.size,30,'Review new environment settings and update documentation when this changes');
  for(const key of [...expected].sort()){
    assert.match(example,new RegExp('rem set "'+key+'='),'missing commented sample for '+key);
    assert.ok(guide.includes(tick+key+tick),'missing Thai manual entry for '+key);
    assert.ok(guide.includes('set "'+key+'='),'missing complete manual example for '+key);
  }
  const sampleKeys=[...example.matchAll(/rem set "(NORI_[A-Z0-9_]+)=/g)].map(m=>m[1]);
  assert.deepEqual(new Set(sampleKeys),expected,'Example must not advertise unsupported or internal settings');
  assert.match(guide,/Settings.+fallback/i);
  assert.match(file('Config/README.md'),/CONFIG_TH\.md/);
});
test('Both portable builders require bundled Chromium, and relocation tests launch it',()=>{
  for(const p of ['Build-Portable.ps1','scripts/Build-Portable-From-Base.ps1']){
    if(!fs.existsSync(path.join(root,p)))continue; // Source-only builder is not shipped inside the portable app.
    const body=file(p);
    assert.match(body,/Assert-BundledChromium\.ps1/);
    assert.match(body,/portable-bundled-browser-smoke\.mjs/);
    assert.match(body,/safe-suspension\.js/,'Portable builder must retain the Safe Suspension Core module');
    assert.match(body,/browser-chrome\.mjs/,'Portable builder must include the LocalComputer Chrome lifecycle fix');
    assert.match(body,/browser-chrome-launch-handoff\.test\.js/,'Portable builder must carry the Chrome handoff regression test');
    assert.match(body,/--test-concurrency=1/,'Portable regression suites must run sequentially to avoid false timeout failures');
  }
  const relocation=file('scripts/Test-Portable-Relocation.ps1');
  assert.match(relocation,/Assert-BundledChromium\.ps1/);
  assert.match(relocation,/portable-bundled-browser-smoke\.mjs/);
  assert.match(relocation,/safe-suspension\.test\.js/);
  assert.match(relocation,/safe-suspension-browser-integration\.test\.js/);
  assert.match(relocation,/NORI_RUN_BROWSER_E2E/);
  assert.match(relocation,/--test-concurrency=1/);
  assert.match(file('src/core/web-tools.js'),/path\.resolve\(path\.resolve\(pluginDir,'\.\.'\),env\.NORI_WEB_BROWSER_EXECUTABLE\)/);
  assert.match(file('Plugins/WebAccess/vendor/browser.mjs'),/BrowserTemp/);
  const browserAssert=file('scripts/Assert-BundledChromium.ps1');
  assert.match(browserAssert,/name -eq 'chromium'/);
  assert.match(browserAssert,/name -eq 'chromium-headless-shell'/);
  assert.match(browserAssert,/chrome-win64.*chrome\.exe/);
  assert.match(browserAssert,/chrome-headless-shell-win64.*chrome-headless-shell\.exe/);
  assert.doesNotMatch(browserAssert,/RequireHeadlessOnly/);
  const browserSmoke=file('tests/portable-bundled-browser-smoke.mjs');
  assert.match(browserSmoke,/BUNDLED_FULL_CHROME_OFFLINE_LAUNCH_OK/);
  assert.match(browserSmoke,/BUNDLED_CHROMIUM_HEADLESS_SHELL_OFFLINE_LAUNCH_OK/);
  assert.match(browserSmoke,/LOCALCOMPUTER_BUNDLED_FULL_CHROME_RESOLUTION_OK/);
  assert.match(file('scripts/Build-Portable-From-Base.ps1'),/browser-chrome-launch-handoff\.test\.js/);
  assert.match(relocation,/browser-chrome-launch-handoff\.test\.js/);
  // Installed-speech relocation must return to the named disposable guard path before the destructive Stop smoke.
  assert.match(relocation,/INSTALLED_SPEECH_WHOLE_FOLDER_AND_DATA_COPY_PASS[\s\S]*?\$stopRoot=Join-Path \$destination 'Moved Nori With Spaces'[\s\S]*?Move-Item -LiteralPath \$relocated -Destination \$stopRoot[\s\S]*?\$relocated=\$stopRoot/);
  assert.match(file('scripts/Test-Portable-Stop-Move-Delete.ps1'),/Split-Path -Leaf \$root\) -ne 'Moved Nori With Spaces'/);
});
