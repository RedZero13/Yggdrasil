import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { launch, serve, until } from './harness.js';
import { startEntry } from '../src/shared/autostart.js';

// A site gets messages for as long as it runs, and says how many wait in its title.
const CHAT = `<title>Chat</title><script>let n = 0; setInterval(() => { document.title = '(' + (++n) + ') Chat'; fetch('/beat'); }, 300);</script>`;
let net; let k;
const beats = () => net.seen.filter((r) => r.path === '/beat').length;
before(async () => {
  net = await serve({ 'chat.test/': CHAT, 'chat.test/beat': 'ok', 'other.test/': '<title>Other</title>', 'localhost/': '<title>Mail</title>', 'localhost/sw.js': { headers: { 'content-type': 'text/javascript' }, body: '' } });
  k = await launch({ port: net.port, settings: { 'shields.https': false } });
});
after(async () => { await k?.close().catch(() => {}); await net?.close(); });

const kept = () => k.main(() => { const s = globalThis.yggBrowser.stay; return { list: s.list.map((x) => [x.host, x.count ?? 0]), hidden: [...s.hidden.keys()], windows: globalThis.yggBrowser.windows.size, tray: !!s.icon }; });
const check = () => k.main(() => globalThis.yggBrowser.stay.check());
const alive = async () => { const from = beats(); await until(() => beats() > from + 1, 'the site to be alive'); };

test('a site is kept from its own settings, and goes on when its tab closes', async () => {
  await k.go('http://chat.test/');
  await k.call('command', 'page.stay');
  assert.deepEqual((await kept()).hidden, [], 'it runs in its tab while there is one');
  await k.main(() => { globalThis.yggBrowser.lastWindow.open({ url: 'http://other.test/' }); });
  await k.main(() => { const w = globalThis.yggBrowser.lastWindow; w.close(w.tabs.find((t) => t.url.includes('chat')).id); });
  await check();
  assert.deepEqual((await kept()).hidden, ['chat.test']);
  await alive();
  await until(async () => (await kept()).list[0][1] > 0, 'its count');
});

test('a tab that keeps running never sleeps', async () => {
  await k.main(() => { globalThis.yggBrowser.stay.reveal(globalThis.yggBrowser.stay.list[0]); });
  await until(async () => /Chat/.test((await k.current()).title));
  assert.deepEqual((await kept()).hidden, [], 'and it never runs twice');
  await k.main(() => { globalThis.yggBrowser.lastWindow.open({ url: 'http://other.test/' }); });
  assert.ok(!(await k.main(() => globalThis.yggBrowser.sleepy().map(([, t]) => t.url))).some((u) => u.includes('chat')));
});

test('clicking a message brings its page forward', async () => {
  await k.main(({ ipcMain }) => { const w = globalThis.yggBrowser.lastWindow; ipcMain.emit('page:note-clicked', { sender: w.tabs.find((t) => t.url.includes('chat')).view.webContents }); });
  await until(async () => /Chat/.test((await k.current()).title));
});

test('pages that may notify get notifications that lead back, and others aren’t touched', async () => {
  await k.go('http://localhost/');
  const wrapped = () => k.page('/native code/.test(Function.prototype.toString.call(Notification)) && Notification.prototype.constructor !== Notification');
  assert.equal(await wrapped(), false);
  await k.main(() => globalThis.yggBrowser.sites.set('http://localhost/', { permissions: { notifications: true } }));
  await k.go('http://localhost/?2');
  assert.equal(await wrapped(), true);
  assert.deepEqual(await k.page(`(async () => { const n = new Notification('Hello', { body: 'x' }); const r = await navigator.serviceWorker.register('/sw.js'); return [Notification.permission, n instanceof Notification, n.title, await r.showNotification('Later', { actions: [] }) === undefined]; })()`), ['granted', true, 'Hello', true]);
});

test('Settings lists it, and can start with the computer', async () => {
  await k.call('command', 'open.settings');
  await k.ui.getByRole('button', { name: 'Notifications', exact: true }).click();
  await k.ui.getByRole('button', { name: /Stop keeping .*Chat running/ }).waitFor();
  await k.ui.getByRole('switch', { name: 'Start with the computer' }).click();
  await until(() => k.main(() => globalThis.yggBrowser.atLogin === true));
  assert.deepEqual(k.problems, []);
});

test('with every window closed it still runs, and there is a way back', async () => {
  await k.main(() => { for (const w of globalThis.yggBrowser.windows) w.win.close(); });
  await until(async () => (await kept()).windows === 0);
  await until(async () => (await kept()).hidden.length === 1);
  await alive();
  assert.equal((await kept()).tray, process.platform !== 'darwin');
  const menu = await k.main(() => globalThis.yggBrowser.stay.menu().map((i) => i.label ?? '-'));
  assert.match(menu[0], /Chat/);
  assert.deepEqual(menu.slice(1), ['-', 'Open Yggdrasil', 'Quit']);
  await k.main(() => { globalThis.yggBrowser.stay.menu()[2].click(); });
  await until(async () => (await kept()).windows === 1);
  assert.ok((await k.state()).tabs.length > 1, 'the tabs came back');
  assert.equal((await kept()).tray, false);
});

test('started with the computer, no window opens', async () => {
  const { profile } = k;
  await k.main(() => { for (const w of globalThis.yggBrowser.windows) w.win.close(); });
  await k.close().catch(() => {});
  const from = beats();
  k = await launch({ port: net.port, profile, args: ['--quiet'] });
  await until(() => beats() > from + 3, 'the site');
  assert.equal((await kept()).windows, 0);
});

test('the start entry on Linux', () => {
  assert.match(startEntry('/opt/My $Apps/100%/ygg'), /Exec="\/opt\/My \\\$Apps\/100%%\/ygg" --quiet\n/);
});
