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
  k = await launch({ port: net.port, settings: { 'shields.https': false, 'home.name': 'Ada', 'tabs.marks': true } });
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
    b.saved.data.collections = [{ id: 'c', name: 'Trip', note: 'June', changed: 1, items: [{ id: '1', url: 'http://a.org/', title: 'A', note: 'First', at: 1 }, { id: '2', url: 'http://c.org/', title: 'Sea', at: 1 }] }];
    b.savedChanged();
    b.watch.changed();
  });
  await k.go('http://a.org/');
  await k.main(() => { const w = globalThis.yggBrowser.lastWindow; w.group(['http://b.org/', 'http://c.org/'].map((url) => w.open({ url, background: true }).id), null, { name: 'Group' }); });
});
after(async () => { await k?.close(); await net?.close(); });

async function audit(where) {
  await wait(350);
  await k.ui.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getTiming().iterations !== Infinity).map((a) => Promise.race([a.finished.catch(() => {}), new Promise((r) => { setTimeout(r, 3000); })])))); // Colours are only right once it has faded in.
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
  'notes, locked': async () => { await k.call('lockNotes'); await k.call('command', 'open.notes'); },
  notes: async () => { if ((await k.call('notes', '')).state === 'locked') await k.call('unlockNotes', 'tide and time'); else await k.call('setNotesPassword', 'tide and time'); await k.call('saveNote', { kind: 'note', title: 'Harbour', text: 'North wall' }); await k.call('saveNote', { kind: 'memo', title: 'Front door', text: '4471#' }); await k.call('command', 'open.notes'); await wait(200); await k.ui.locator('.notes .list button').first().click(); },
  memos: async () => { await k.call('command', 'open.memos'); await wait(200); await k.ui.getByRole('button', { name: 'Show Front door' }).first().click(); },
  journal: () => k.call('command', 'open.journal'),
  'device picker': async () => {
    await k.call('command', 'tab.next');
    await k.main(() => { const w = globalThis.yggBrowser.lastWindow; const t = w.tabs.find((x) => x.view && x.url.startsWith('http')); w.activate(t.id); const wc = t.view.webContents; wc.session.emit('select-usb-device', { preventDefault() {} }, { deviceList: [{ deviceId: 'a', productName: 'Printer' }, { deviceId: 'b', productName: 'Meter' }], frame: wc.mainFrame }, () => {}); });
    await k.ui.locator('.devices').getByText('Meter').waitFor();
  },
  library: () => k.call('command', 'open.bookmarks'),
  collections: async () => { await k.call('command', 'open.collections'); const f = k.ui.locator('.collection .folder'); await f.waitFor(); if (await f.getAttribute('aria-expanded') === 'false') await f.click(); await k.ui.getByRole('button', { name: 'Write a note for Sea' }).click(); },
  'several tabs': () => k.call('command', 'tab.all'),
  ...Object.fromEntries([['scan', { phase: 'scan', code: { size: 21, path: 'M0 0h7v7h-7z' } }], ['failed', { phase: 'failed', why: 'No Bluetooth.' }]].map(([id, x]) => [`passkey, ${id}`, () => k.main((_e, m) => globalThis.yggBrowser.lastWindow.send('passkey', { kind: 'get', host: 'a.org', code: null, why: null, ...m }), x)])),
  'passkey accounts': () => k.main(() => globalThis.yggBrowser.lastWindow.send('passkeyAccounts', { host: 'a.org', items: [{ id: 'x', name: 'Ada' }, { id: 'y', name: 'Grace' }] })),
  cast: async () => { await k.call('command', 'tab.next'); await k.call('command', 'page.cast'); },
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
