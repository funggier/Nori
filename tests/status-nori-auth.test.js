import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('..',import.meta.url));
const status=fs.readFileSync(path.join(root,'scripts/Status-Nori.ps1'),'utf8');
const stop=fs.readFileSync(path.join(root,'scripts/Stop-Nori.ps1'),'utf8');
const lifecycle=fs.readFileSync(path.join(root,'scripts/Nori-Lifecycle.ps1'),'utf8');

test('Status-Nori resolves LAN auth from the matching custom launcher without executing or exposing it',()=>{
  assert.ok(status.includes('Get-NoriLanPassword -Port $uri.Port'));
  assert.ok(stop.includes('Get-NoriLanPassword -Port $uri.Port'));
  assert.ok(lifecycle.includes('function Get-NoriLanPassword([int]$Port)'));
  assert.ok(lifecycle.includes("-Filter 'Start-Nori-*.cmd'"));
  assert.match(lifecycle, /NORI_PORT=\(\[\^"\]\*\)/);
  assert.match(lifecycle, /NORI_LAN_PASSWORD=\(\[\^"\]\*\)/);
  assert.ok(lifecycle.includes('[IO.File]::ReadAllText($launcher.FullName)'));
  assert.ok(lifecycle.includes('[Environment]::ExpandEnvironmentVariables'));
  assert.ok(lifecycle.includes('$portMatch.Groups[1].Value.Trim() -eq [string]$Port'));
  assert.ok(lifecycle.includes('$launcherCandidates.Count -eq 1'));
  assert.ok(!lifecycle.includes('Start-Process -FilePath $launcher'));
  assert.ok(!status.includes('Write-Host $secret'));
  assert.ok(!stop.includes('Write-Host $secret'));
});