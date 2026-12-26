// Collections and tab groups, by hand and by keyboard.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { launch, serve, until } from './harness.js';

let k; let net;
before(async () => { net = await serve({ '/': '<title>Trains</title><p>1', '/two': '<title>Hotels</title><p>2', '/three': '<title>Food</title><p>3' }); k = await launch({ port: net.port, settings: { 'shields.https': false } }); });
after(async () => { await k?.close(); await net?.close(); });
const saved = () => k.main(() => globalThis.yggBrowser.saved.data.collections);
const part = () => k.ui.getByRole('region', { name: 'Kyoto' });

test('open tabs become a collection with a name', async () => {
  for (const [i, u] of ['http://a.test/', 'http://a.test/two', 'http://b.test/three'].entries()) { if (i) await k.call('command', 'tab.new'); await k.go(u); }
  await k.call('command', 'tab.collect');
  assert.deepEqual((await saved())[0].items.map((x) => x.title), ['Trains', 'Hotels', 'Food']);
  await k.call('command', 'open.collections');
  await k.ui.getByRole('button', { name: 'Rename Unnamed collection' }).click();
  await k.ui.getByRole('textbox', { name: 'Collection name' }).fill('Kyoto');
  await k.ui.keyboard.press('Enter');
  await until(async () => (await saved())[0].name === 'Kyoto', 'the name');
  await until(() => k.ui.evaluate(() => document.activeElement.getAttribute('aria-expanded') === 'false'), 'the keyboard to stay there');
  await k.ui.keyboard.press('Enter');
  await part().getByRole('list').waitFor();
});

test('pages can be moved, noted and removed, and the keyboard keeps its place', async () => {
  await part().getByRole('button', { name: 'Move Food up' }).click();
  await until(async () => (await saved())[0].items[1].title === 'Food');
  await until(() => k.ui.evaluate(() => document.activeElement.getAttribute('aria-label') === 'Move Food up'), 'the focus');
  await k.ui.keyboard.press('Enter');
  await until(async () => (await saved())[0].items[0].title === 'Food');
  await until(() => k.ui.evaluate(() => /Food/.test(document.activeElement.getAttribute('aria-label'))), 'the focus');
  await part().getByRole('button', { name: 'Write a note for Food' }).click();
  await part().getByRole('textbox', { name: 'Note for Food' }).fill('Book by May');
  await part().getByRole('button', { name: 'Save', exact: true }).click();
  await part().getByText('Book by May').waitFor();
  await part().getByRole('button', { name: 'Remove Hotels from Kyoto' }).click();
  await until(async () => (await saved())[0].items.length === 2);
});

test('it opens as a tab group and only loads the first page', async () => {
  const before = (await k.state()).tabs.length;
  net.seen.length = 0;
  await part().getByRole('button', { name: 'Open all of Kyoto in a tab group' }).click();
  const s = await until(async () => { const x = await k.state(); return x.tabs.length === before + 2 && x; }, 'the tabs');
  const g = s.groups.find((x) => x.name === 'Kyoto');
  const mine = s.tabs.filter((t) => t.group === g.id);
  assert.deepEqual(mine.map((t) => t.title), ['Food', 'Trains']);
  await until(() => net.seen.some((r) => r.path === '/three'));
  assert.ok(!net.seen.some((r) => r.path === '/'));
  await k.call('activate', mine[1].id);
  await until(() => net.seen.some((r) => r.path === '/'), 'the second when it’s looked at');
  // The group itself: rename, fold, keep
  await k.call('editGroup', g.id, { name: 'Japan', hue: 200, folded: true });
  const after = (await k.state()).groups.find((x) => x.id === g.id);
  assert.deepEqual([after.name, after.hue, after.folded], ['Japan', 200, true]);
});

test('copy, delete and undo', async () => {
  await k.call('command', 'open.collections');
  await k.ui.getByRole('button', { name: 'Copy Kyoto as text' }).click();
  await until(async () => (await k.main(({ clipboard }) => clipboard.readText())).includes('- [Food](http://b.test/three)\n  Book by May'), 'the text');
  await k.ui.getByRole('button', { name: 'Delete Kyoto' }).click();
  await until(async () => (await saved()).length === 0);
  await k.ui.getByRole('button', { name: 'Undo', exact: true }).click();
  await until(async () => (await saved())[0]?.name === 'Kyoto');
  assert.deepEqual(k.problems, []);
});
