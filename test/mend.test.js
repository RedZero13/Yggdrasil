import test from 'node:test';
import assert from 'node:assert/strict';
import { mend } from '../src/shared/mend.js';

const empty = { tabs: [], note: '', on: false, n: 0, sites: {}, last: null };
test('what was kept whole comes back as it was', () => {
  const kept = { tabs: [{ id: 'a' }], note: 'Milk, bread', on: true, n: 7, sites: { 'a.test': { x: 1 } }, last: 'b', more: 'kept too' };
  assert.deepEqual(mend(structuredClone(kept), empty), kept);
  assert.deepEqual(mend({ note: '' }, empty), empty);
});
test('only what is damaged starts again', () => {
  assert.deepEqual(mend({ tabs: 'x', note: ['no'], on: 1, n: '7', sites: null, last: 3 }, empty), { ...empty, last: 3 });
  assert.deepEqual(mend({ tabs: [null, { id: 'a' }], note: 'here' }, empty), { ...empty, tabs: [{ id: 'a' }], note: 'here' });
  assert.deepEqual(mend([], empty), empty);
});
