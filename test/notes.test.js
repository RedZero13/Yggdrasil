import test from 'node:test';
import assert from 'node:assert/strict';
import { dayOf, find, join, KEEP_DAYS, purge, put, summary, tidy, toMarkdown, words } from '../src/shared/notes.js';

const id = (n) => `n-${n}`;
test('only what makes sense is kept, whoever sends it', () => {
  assert.equal(tidy(null), null);
  assert.equal(tidy({ kind: 'letter', id: 'a' }), null);
  assert.equal(tidy({ kind: 'note', id: '../../x' }), null);
  assert.equal(tidy({ kind: 'journal', day: '2026-02-30' }), null, 'no such day');
  assert.equal(tidy({ kind: 'journal', day: '2026-02-28', id: 'other' }).id, 'day-2026-02-28', 'one entry a day on every device');
  const n = tidy({ kind: 'note', id: 'a', title: 'T'.repeat(900), text: 5, pin: 'yes', evil: 1 });
  assert.equal(n.title.length, 200); assert.equal(n.text, ''); assert.ok(!('pin' in n) && !('evil' in n));
});

test('writing adds, then changes the same one; nothing at all isn’t kept', () => {
  const list = [];
  assert.equal(put(list, { id: id(1), kind: 'note', title: ' ', text: '\n' }), null);
  put(list, { id: id(1), kind: 'note', title: 'One', text: 'a' }, 100);
  put(list, { id: id(1), kind: 'note', title: 'One', text: '' }, 200);
  assert.deepEqual(list.map((n) => [n.text, n.made, n.changed]), [['', 100, 200]]);
  put(list, { kind: 'journal', day: '2026-12-26', text: 'x' }); put(list, { kind: 'journal', day: '2026-12-26', text: 'y' });
  assert.equal(list.length, 2);
});

test('lists and search never say what’s in a memo', () => {
  const list = [];
  put(list, { id: id(1), kind: 'memo', title: 'Front door', text: '4471#' });
  put(list, { id: id(2), kind: 'note', title: '', text: 'First line\nSecond 4471# line' });
  assert.ok(!JSON.stringify(summary(list[0])).includes('4471'));
  assert.deepEqual(find(list, '4471').map((n) => n.id), [id(2)]);
  assert.deepEqual(find(list, 'DOOR front').map((n) => n.id), [id(1)]);
  assert.deepEqual([summary(list[1]).title, summary(list[1]).start], ['First line', 'Second 4471# line']);
  assert.equal(words('It’s a well-kept एक note'), 5);
});

test('deleted things go for good after a while, and not before', () => {
  const now = Date.now(); const ago = (d) => now - d * 86_400_000;
  assert.deepEqual(purge([{ id: 1 }, { id: 2, gone: ago(KEEP_DAYS - 1) }, { id: 3, gone: ago(KEEP_DAYS + 1) }], now).map((n) => n.id), [1, 2]);
});

test('what two devices wrote apart is all kept, and an edit beats a deletion', () => {
  const a = { id: 'x', kind: 'note', title: 'Old', text: 'from here', made: 1, changed: 10 };
  const b = { ...a, title: 'New', text: 'from there', changed: 20 };
  const both = join(a, b, 30);
  assert.equal(both.title, 'New'); assert.match(both.text, /from here[\s\S]*from there/); assert.equal(both.changed, 30);
  assert.ok(!('gone' in join({ ...a, gone: 10 }, b, 30)));
  assert.ok(join({ ...a, gone: 10 }, { ...b, gone: 20 }, 30).gone);
});

test('a copy is plain Markdown, without what was deleted', () => {
  const out = toMarkdown([{ id: 'a', kind: 'note', title: 'Kept', text: 'yes', changed: 1 }, { id: 'b', kind: 'note', title: 'Binned', text: 'no', changed: 1, gone: 1 }, { id: 'day-2026-01-02', day: '2026-01-02', kind: 'journal', title: '', text: 'cold', changed: 1 }]);
  assert.match(out, /# Notes\n\n## Kept\n\nyes/); assert.match(out, /# Journal/); assert.doesNotMatch(out, /Binned|Memos/);
  assert.match(dayOf(new Date(2026, 0, 2, 23, 59).getTime()), /^2026-01-02$/);
});
