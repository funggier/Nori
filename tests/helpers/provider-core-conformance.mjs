import assert from 'node:assert/strict';

export function assertProviderCoreConformance({
  stream, lifecycle, writes, expectedWrite, readbacks, phases, finalMessage
}) {
  assert.match(stream, /event: done/);
  assert.doesNotMatch(stream, /event: paused/);
  assert.deepEqual(writes, [expectedWrite], 'A recovered uncertain mutation must not be replayed.');
  assert.ok(readbacks >= 1, 'The uncertain mutation requires an independent SHA-256 readback.');
  assert.equal(lifecycle.unresolved.length, 0);
  assert.equal(lifecycle.recent[0].status, 'succeeded');
  assert.match(lifecycle.recent[0].externalActionId, /^[0-9a-f-]{36}$/);
  assert.equal(finalMessage.pauseReason, undefined);
  assert.equal(phases[0], 'analysis');
  assert.equal(phases.at(-1), 'consolidation');
  assert.ok(phases.filter(phase => phase === 'action').length >= 5);
}
