import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { launch, until } from './harness.js';
import { fakeHome } from './fake-browsers.js';

let k;
const cleanups = [];
before(async () => {
  const HOME = fakeHome({ after: (fn) => cleanups.push(fn) }, process.platform);
  k = await launch({ env: { HOME } });
});
after(async () => { await k?.close(); for (const fn of cleanups) fn(); });

test('everything comes across from Firefox, passwords included', async () => {
  await k.call('setMaster', 'long enough words');
  const hint = k.ui.getByRole('button', { name: 'Bring your bookmarks and passwords over' });
  await hint.click(); // Home offers it to someone new, once.
  await until(async () => (await k.main(() => globalThis.yggBrowser.settings.get('home.settled'))) === true, 'it won’t be offered again');
  const card = k.ui.getByRole('region', { name: 'Firefox' });
  await card.getByRole('button', { name: 'Import from Firefox' }).click();
  await until(async () => /Added 2 bookmarks, 1 page of history,? and 1 password/.test(await card.innerText()), 'the result');
  assert.deepEqual(await k.main(() => { const { vault } = globalThis.yggBrowser.passwords; return vault.data.items.map((i) => [i.origin, i.user, i.pass]); }), [['https://fox.example', 'freya@example.org', 'brísingamen ✨']]);
});

test('only what’s ticked is imported, and nothing twice', async () => {
  const card = k.ui.getByRole('region', { name: 'Google Chrome, Astrid' });
  for (const what of ['History', 'Passwords', 'Extensions']) await card.getByLabel(what).uncheck();
  const go = card.getByRole('button', { name: /^Import from/ });
  await go.click();
  await until(async () => /Added 3 bookmarks\./.test(await card.innerText()), 'the bookmarks');
  await go.click();
  await until(async () => /Added 0 bookmarks\./.test(await card.innerText()), 'nothing new');
  await card.getByLabel('Bookmarks').uncheck();
  await card.getByLabel('Extensions').check();
  await go.click();
  await card.getByRole('button', { name: 'Add Knot helper' }).waitFor();
});

test('bookmarks keep their folders', async () => {
  await k.call('command', 'open.bookmarks');
  const folder = k.ui.getByRole('button', { name: /Craft \/ Rope/ });
  await folder.click();
  assert.equal(await folder.getAttribute('aria-expanded'), 'true');
  await k.ui.getByRole('button', { name: /^Knots/ }).waitFor();
  await k.ui.getByRole('searchbox').fill('deep');
  await k.ui.getByRole('button', { name: /^Deep/ }).waitFor();
});

test('nothing went wrong along the way', () => assert.deepEqual(k.problems, []));
