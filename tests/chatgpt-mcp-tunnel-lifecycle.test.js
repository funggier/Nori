import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {shouldStopChatGPTMcpTunnel} from '../src/server.js';

test('isolated ChatGPT-MCP app does not stop a tunnel it does not own',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nori-mcp-tunnel-owner-'));
 const settingsFile=path.join(dir,'connection.json');
 try{
  assert.equal(shouldStopChatGPTMcpTunnel({enabled:true,settingsFile}),false,
   'temporary test Data without tunnel settings must not stop the installed Runtime tunnel');
  assert.equal(shouldStopChatGPTMcpTunnel({enabled:true,settingsFile,injectedSettings:true}),true,
   'an explicitly injected manager is owned by this app');
  assert.equal(shouldStopChatGPTMcpTunnel({enabled:true,settingsFile,pendingAutoConnect:true}),true,
   'an in-flight startup must be settled and stopped');
  fs.writeFileSync(settingsFile,'{}');
  assert.equal(shouldStopChatGPTMcpTunnel({enabled:true,settingsFile}),true,
   'a configured runtime owns its tunnel lifecycle');
  assert.equal(shouldStopChatGPTMcpTunnel({enabled:false,settingsFile}),false,
   'disabled ChatGPT-MCP must not stop an existing tunnel');
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});