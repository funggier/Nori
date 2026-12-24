import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root=fileURLToPath(new URL('..',import.meta.url));
const read=relative=>fs.readFileSync(path.join(root,relative),'utf8');

test('ChatGPT-MCP Tunnel is managed by Nori Settings as an automatic External Intelligence transport',()=>{
  const provider=read('src/core/chatgpt-mcp/provider.js');
  const tunnel=read('scripts/ChatGPT-MCP-Tunnel.psm1');
  const start=read('scripts/Start-Nori-ChatGPT-MCP-Tunnel.ps1');
  const stop=read('scripts/Stop-Nori-ChatGPT-MCP-Tunnel.ps1');
  assert.ok(provider.includes('nori-chatgpt-mcp'));
  assert.ok(tunnel.includes('server_urls:'));
  assert.ok(tunnel.includes('oauth_discovery: disabled'));
  assert.ok(tunnel.includes('poll_channels: [main]'));
  assert.ok(tunnel.includes('static-credential main MCP channel'));
  assert.ok(!tunnel.includes('commands:'));
  assert.ok(tunnel.includes('CurrentUser'));
  assert.ok(tunnel.includes('CONTROL_PLANE_API_KEY'));
  assert.ok(tunnel.includes('127.0.0.1'));
  assert.ok(start.includes('Test-NoriChatGPTTunnelIdInUse'));
  assert.ok(start.includes('Get-NoriChatGPTMcpEndpoint'));
  assert.ok(start.includes('$Attempt -lt 60'));
  assert.ok(stop.includes('CreationDate'));
  assert.ok(tunnel.includes('ExecutablePath'));
  assert.ok(tunnel.includes('IsNullOrWhiteSpace($ExecutablePath)'));
  assert.ok(tunnel.includes('catch [ArgumentException]'));
  for (const script of ['Setup','Start','Stop','Status']) {
    assert.ok(!fs.existsSync(path.join(root,script+'-Nori-ChatGPT-MCP-Tunnel.cmd')));
  }
  assert.ok(read('src/server.js').includes('chatgptMcpTunnel.start()'));
  assert.ok(read('web/app.js').includes('MCP Server Port'));
  assert.ok(read('scripts/ChatGPT-MCP-Tunnel.psm1').includes('mcp_port = $McpPort'));
  assert.ok(read('scripts/Status-Nori-ChatGPT-MCP-Tunnel.ps1').includes('require-control-plane-poll'));
  assert.ok(read('docs/CHATGPT_MCP_TUNNEL_TH.md').includes('อัตโนมัติ'));
  assert.ok(read('docs/CHATGPT_MCP_TUNNEL_TH.md').includes('Tunnel ID เดียวกัน'));
});

test('Nori tunnel credentials are DPAPI-protected and not embedded in profiles',()=>{
  const tunnel=read('scripts/ChatGPT-MCP-Tunnel.psm1');
  const setup=read('scripts/Setup-Nori-ChatGPT-MCP-Tunnel.ps1');
  assert.ok(tunnel.includes('ProtectedData]::Protect'));
  assert.ok(tunnel.includes('ProtectedData]::Unprotect'));
  assert.ok(tunnel.includes('DataProtectionScope]::CurrentUser'));
  assert.ok(tunnel.includes('Nori|ChatGPT-MCP-Tunnel|v1'));
  assert.ok(tunnel.includes('env:CONTROL_PLANE_API_KEY'));
  assert.ok(setup.includes('Read-LConnectStoredCredential'));
  assert.ok(setup.includes('Write-NoriChatGPTTunnelCredential'));
  assert.ok(setup.includes('LConnect files and active tunnel were not modified'));
});

test('portable build pins and verifies the official OpenAI tunnel-client release and notices',()=>{
  const builder=read('scripts/Build-TunnelClient-Runtime.ps1');
  const mainBuild=read('Build-Portable.ps1');
  const baseBuild=read('scripts/Build-Portable-From-Base.ps1');
  assert.ok(baseBuild.includes('Setup-Nori-ChatGPT-MCP-Tunnel.cmd'));
  assert.ok(baseBuild.includes('Remove-Item -LiteralPath $legacyTunnelWrapper -Force'));
  const manifest=read('third_party/tunnel-client/BINARY-SHA256.txt');
  assert.ok(builder.includes('0.0.23'));
  assert.ok(builder.includes('Get-FileHash'));
  assert.ok(builder.includes('Expand-Archive'));
  assert.ok(builder.includes('openai/tunnel-client'));
  assert.ok(manifest.includes('c1a06b0ee0f6f5c50eef66069d97a1936188420717f20f9461e39d5f127932a4'));
  assert.ok(mainBuild.includes('Build-TunnelClient-Runtime.ps1'));
  assert.ok(mainBuild.includes('chatgpt-mcp-tunnel.test.ps1'));
  assert.ok(mainBuild.includes('Config\\Local.cmd'));
  assert.ok(baseBuild.includes('Build-TunnelClient-Runtime.ps1'));
  assert.ok(baseBuild.includes('Config\\Local.cmd'));
  assert.ok(read('THIRD_PARTY_LICENSES.md').includes('OpenAI Secure MCP Tunnel client'));
  assert.ok(read('third_party/tunnel-client/LICENSE').includes('Apache License'));
  assert.ok(fs.existsSync(path.join(root,'third_party/tunnel-client/windows-amd64.spdx.json')));
  assert.ok(fs.existsSync(path.join(root,'third_party/tunnel-client/SHA256SUMS-v0.0.23.txt')));
});
