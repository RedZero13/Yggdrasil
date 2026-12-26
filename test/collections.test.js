import assert from 'node:assert/strict';
import { test } from 'node:test';
import { asText, join, tidy } from '../src/shared/collections.js';

test('a collection from elsewhere is only taken as far as it makes sense', () => {
  const c = tidy({ id: 'a', name: ' Trip ', note: '  ', items: [{ url: 'https://a.test/' }, { url: 'javascript:alert(1)' }, { url: 'file:///etc/passwd' }, null], extra: 1 });
  assert.deepEqual([c.id, c.name, c.note, c.items.length, c.items[0].title, c.extra], ['a', 'Trip', undefined, 1, 'https://a.test/', undefined]);
  assert.equal(tidy(null), null);
});
test('changed on two devices, both keep their pages', () => {
  const at = (name, changed, ...urls) => tidy({ id: 'a', name, changed, items: urls.map((url) => ({ url })) });
  const both = join(at('Old', 1, 'https://a.test/', 'https://b.test/'), at('New', 2, 'https://a.test/', 'https://c.test/'));
  assert.equal(both.name, 'New');
  assert.deepEqual(both.items.map((x) => x.url), ['https://a.test/', 'https://c.test/', 'https://b.test/']);
});
test('as text, it’s Markdown that no title can break', () => {
  const c = tidy({ name: 'Trip', note: 'June', items: [{ url: 'https://a.test/x_(y)', title: 'A [b]\nc', note: 'near the\nstation' }] });
  assert.equal(asText(c), '# Trip\n\nJune\n\n- [A \\[b\\] c](https://a.test/x_%28y%29)\n  near the station\n');
});
