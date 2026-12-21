import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root=fileURLToPath(new URL('..',import.meta.url));
const read=relative=>fs.readFileSync(path.join(root,relative),'utf8');

test('Stop-Nori shuts down the detached ChatGPT-MCP Tunnel even when Core is already stopped',()=>{
  const stop=read('scripts/Stop-Nori.ps1');
  const tunnelStop=read('scripts/Stop-Nori-ChatGPT-MCP-Tunnel.ps1');
  const lifecycle=read('scripts/Nori-Lifecycle.ps1');
  const cmd=read('Stop-Nori.cmd');
  const noCoreBranch=stop.slice(stop.indexOf('if(!$status.running)'),stop.indexOf('$rootProcess=$status.instance'));
  assert.ok(cmd.includes('scripts\\Stop-Nori.ps1'));
  assert.ok(noCoreBranch.includes('Stop-NoriOwnedTunnel'));
  assert.ok(stop.includes("Stop-Nori-ChatGPT-MCP-Tunnel.ps1"));
  assert.ok(stop.includes('NORI_TUNNEL_SHUTDOWN_FAILED'));
  assert.ok(stop.lastIndexOf('Stop-NoriOwnedTunnel')>stop.indexOf('Stop-NoriProcessTree'));
  assert.ok(tunnelStop.includes('Test-NoriTunnelCandidate'));
  assert.ok(tunnelStop.includes('ExpectedProfile'));
  assert.ok(tunnelStop.includes('Start-Process -FilePath $TaskKillPath'));
  assert.ok(tunnelStop.includes('Start-Nori-ChatGPT-MCP-Tunnel.ps1'));
  assert.ok(tunnelStop.includes('TUNNEL_STARTUP_PROCESS_STOP_FAILED'));
  assert.ok(lifecycle.includes('Invoke-NoriTaskKillTree'));
  assert.ok(stop.includes('Clear-NoriStaleRuntimeMarkers'));
  assert.ok(stop.includes('NORI_TUNNEL_MARKERS_REMAIN'));
  assert.ok(tunnelStop.includes('TUNNEL_STOP_FAILED'));
  assert.ok(tunnelStop.includes('$RootProcesses = @($Candidates | Sort-Object ProcessId -Unique)'));
  assert.ok(tunnelStop.includes('foreach ($RootProcess in $RootProcesses)'));
  assert.ok(tunnelStop.includes('TUNNEL_STOP_FAILED'));
});