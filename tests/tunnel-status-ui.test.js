import test from 'node:test';
import assert from 'node:assert/strict';
import {describeTunnelStatus} from '../web/tunnel-status-ui.js';

test('current ready observation overrides stale connection error',()=>{
  const result=describeTunnelStatus({configured:true,running:true,ready:true,process_id:12,connectionState:'ready'}, {connectionError:'earlier startup timeout'});
  assert.equal(result.state,'ready');
  assert.match(result.text,/ready/i);
  assert.doesNotMatch(result.text,/timeout|failed/i);
});
test('a running process without verified readiness is not shown as connected',()=>{
  const x=describeTunnelStatus({configured:true,running:true,ready:false,process_id:12,readiness_reason:'control_plane_not_ready'});
  assert.equal(x.state,'running_not_ready');
  assert.match(x.text,/not ready/i);
  assert.doesNotMatch(x.text,/\bConnected\b/);
});
test('busy operation renders the active message, and failed status refresh is not a false disconnected claim',()=>{
  const x=describeTunnelStatus({configured:true,running:false},{busyMessage:'Connecting Tunnel…',connectionError:'old error'});
  assert.equal(x.text,'Connecting Tunnel…');
  const y=describeTunnelStatus({configured:true,running:true,ready:true},{statusError:'status probe failed'});
  assert.equal(y.state,'status_unknown');
  assert.match(y.text,/status probe failed/);
});
