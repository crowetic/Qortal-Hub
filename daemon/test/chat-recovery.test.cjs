const { test } = require('node:test');
const assert = require('node:assert/strict');
const { ChatRecovery } = require('../dist/native');

test('advertise only after admission, coalesce refreshes and cancel replay on loss', async () => {
  const calls = [];
  const recovery = new ChatRecovery({
    notifyOverlayHealthChanged: () => calls.push('ready'),
    reannounceSubscriptions: () => calls.push('replay'),
    announceSubscriptionsToPeer: (peer) => calls.push(peer),
  });
  const up = { verified: 1, activeNeighbors: 1 };
  const down = { verified: 0, activeNeighbors: 0, candidates: 2 };
  recovery.topology(down);
  recovery.topology(up);
  recovery.verified('a');
  recovery.topology(up);
  recovery.topology(down);
  recovery.topology(up);
  recovery.verified('b');
  await new Promise((resolve) => setTimeout(resolve, 650));
  assert.deepEqual(calls, ['ready', 'a', 'ready', 'b', 'replay']);
  recovery.reset();
});
