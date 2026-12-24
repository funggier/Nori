import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('..',import.meta.url));
const launcher=fs.readFileSync(path.join(root,'Start-Nori-8898.cmd'),'utf8');
const config=fs.readFileSync(path.join(root,'Config','Local.example.cmd'),'utf8');

test('Port-8898 LAN launcher declares example defaults and delegates to the standard lifecycle',()=>{
  assert.match(launcher,/set "NORI_HOST=192\.168\.1\.162"/);
  assert.match(launcher,/set "NORI_PORT=8898"/);
  assert.match(launcher,/set "NORI_LAN_PASSWORD=.{16,}"/);
  assert.match(launcher,/set "NORI_CHATGPT_MCP_ENABLED=1"/);
  assert.ok(launcher.indexOf('set "NORI_LAN_PASSWORD=')<launcher.indexOf('call "%~dp0Config\\Local.cmd"'));
  assert.match(launcher,/scripts\\Start-Nori\.ps1/);
  assert.match(launcher,/pause/);
});

test('Port-8898 launcher documents its private-config override and insecure sample credential boundary',()=>{
  assert.match(launcher,/Private Config overrides the example defaults/);
  assert.match(launcher,/Replace the sample host\/password/);
  assert.match(config,/Never ship it in a ZIP/);
});
