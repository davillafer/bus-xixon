import test from 'node:test';
import assert from 'node:assert/strict';
import { queued } from '../public/data/cache.js';

test('no lanza más consultas a la vez de las permitidas y sigue tras un fallo', async () => {
  let now = 0, most = 0;
  const ask = queued(async (n) => { most = Math.max(most, ++now); await new Promise((r) => setTimeout(r, 2)); now--; if (n === 1) throw new Error('x'); return n; }, 3);
  const results = await Promise.allSettled([0, 1, 2, 3, 4, 5, 6].map((n) => ask(n)));
  assert.equal(most, 3);
  assert.deepEqual(results.map((r) => r.value), [0, undefined, 2, 3, 4, 5, 6]);
});
