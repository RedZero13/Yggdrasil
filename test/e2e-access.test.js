// WCAG 2.2 AA, checked by axe-core on every screen, in light, dark and high contrast.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { launch, serve, wait } from './harness.js';

const axe = fs.readFileSync(new URL('../node_modules/axe-core/axe.min.js', import.meta.url), 'utf8');
let net;
let k;
before(async () => {
  net = await serve({ 'a.org/': '<title>A page</title><h1>A</h1>', 'b.org/': '<title>Bee</title>', 'c.org/': '<title>Sea</title>' });
  k = await launch({ port: net.port, settings: { 'shields.https': false, 'home.name': 'Ada' } });
  await k.call('addBookmark', { text: 'a.org', title: 'A site', home: true });
  await k.call('addTask', 'Call Sam tomorrow 3pm');
  await k.call('addTask', 'Something overdue');
  await k.main(() => {
    const b = globalThis.yggBrowser;
    b.saved.data.tasks.at(-1).due = Date.now() - 60_000;
    b.saved.data.tasks.at(-1).told = true;
    b.saved.data.later.push({ id: 'l', url: 'http://a.org/', title: 'Later', at: Date.now() });
    b.saved.data.snoozed.push({ id: 's', url: 'http://b.org/', title: 'Snoozed', spaceId: b.spaces[0].id, until: Date.now() + 9e6 });
    const item = { at: Date.now(), read: false, url: 'http://a.org/', title: 'A site', more: [] };
    b.watch.items.push({ ...item, id: '1', kind: 'change', headline: 'Price down: £5 to £4', total: 2, diff: [{ under: 'Price', was: '£5', now: '£4' }] }, { ...item, id: '2', kind: 'post', headline: 'A post', more: ['About it'] });
    b.savedChanged();
    b.watch.changed();
  });
  await k.go('http://a.org/');
  await k.main(() => { const w = globalThis.yggBrowser.lastWindow; w.group(['http://b.org/', 'http://c.org/'].map((url) => w.open({ url, background: true }).id), null, { name: 'Group' }); });
});
after(async () => { await k?.close(); await net?.close(); });

async function audit(where) {
  await wait(350);
  if (!await k.ui.evaluate(() => !!globalThis.axe)) await k.ui.evaluate(axe);
  const found = await k.ui.evaluate(async () => (await globalThis.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] })).violations
    .map((v) => `${v.id}: ${v.nodes.slice(0, 4).map((n) => `${n.target} ${n.any[0]?.message ?? ''}`).join(' | ')}`));
  assert.deepEqual(found, [], where);
}

test('a new look applies at once, without text fading from the old one', async () => {
  await k.ui.evaluate(() => { globalThis.faded = []; addEventListener('transitionrun', (e) => { if (e.propertyName === 'color') globalThis.faded.push(e.target.className); }, true); });
  for (const look of ['dark', 'light']) { await k.call('set', 'look.theme', look); await wait(250); }
  assert.deepEqual(await k.ui.evaluate(() => globalThis.faded), []);
  await k.call('set', 'look.theme', 'system');
});

const SCREENS = {
  page: () => k.call('command', 'tab.next'),
  home: () => k.call('command', 'tab.new'),
  menu: () => k.call('command', 'bar.menu'),
  updates: async () => { await k.call('command', 'open.updates'); await k.ui.locator('.update .toggle').first().click(); },
  ...Object.fromEntries(['history', 'downloads', 'passwords', 'sync', 'devices', 'import', 'webapps', 'extensions', 'later'].map((x) => [x, () => k.call('command', `open.${x}`)])),
  manager: () => k.call('command', 'open.manager'),
  library: () => k.call('command', 'open.bookmarks'),
  bar: () => k.call('command', 'bar.open'),
  worlds: () => k.ui.locator('.space').first().click(),
  'new world': () => k.call('command', 'space.new'),
  profiles: () => k.call('command', 'open.profiles'),
};
for (const [look, set] of Object.entries({ light: {}, dark: { 'look.theme': 'dark' }, 'light frame': { 'look.theme': 'light', 'look.frame': 'light' }, 'high contrast': { 'look.frame': 'deep', 'look.contrast': true } })) {
  test(`${look}: every screen passes`, async (t) => {
    for (const [key, value] of Object.entries(set)) await k.call('set', key, value);
    for (const [name, go] of Object.entries(SCREENS)) {
      await t.test(name, async () => { await go(); await audit(name); await k.ui.keyboard.press('Escape'); });
    }
    await t.test('settings', async () => {
      await k.call('command', 'open.settings');
      for (const b of await k.ui.locator('.settings nav button').all()) { await b.click(); await audit(`settings: ${await b.innerText()}`); }
    });
  });
}
