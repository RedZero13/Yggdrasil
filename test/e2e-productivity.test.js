import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { launch, serve, until, wait } from './harness.js';

const html = (title, body = '') => `<!doctype html><title>${title}</title><h1>${title}</h1>${body}`;
const feed = (...posts) => ({ headers: { 'content-type': 'application/rss+xml' }, body: `<rss version="2.0"><channel><title>Kelp Diary</title><link>http://kelp.org/</link>${posts.map((p) => `<item><title>${p}</title><link>http://kelp.org/${p.length}</link><guid>${p}</guid><description>About ${p}</description></item>`).join('')}</channel></rss>` });
const routes = {
  'shop.org/lamp': html('Lamp', '<h2>Price</h2><p id="price">£80.00</p><h2>Notes</h2><p>In stock</p>'),
  'news.org/': html('News', '<p>First story</p>'),
  'kelp.org/': html('Kelp', '<link rel="alternate" type="application/rss+xml" href="/feed" title="Kelp Diary">'),
  'kelp.org/feed': feed('Winter'),
  'a.org/one': html('One'), 'a.org/two': html('Two'), 'b.org/': html('Bee'), 'c.org/': html('Sea'), 'nap.org/': html('Nap'), 'idle.org/': html('Idle'),
  'tall.org/': html('Tall', '<div style="height:3000px;background:linear-gradient(red,blue)"></div>'),
};
let net;
let k;
before(async () => {
  net = await serve(routes);
  k = await launch({ port: net.port, settings: { 'shields.https': false } });
});
after(async () => { await k?.close(); await net?.close(); });

const watch = () => k.main(() => globalThis.yggBrowser.watch.forUi());
const check = (id) => k.main((_e, x) => globalThis.yggBrowser.watch.check(x).then(() => null), id);
const notified = () => k.main(() => globalThis.yggBrowser.notified ?? []);

test('a watched page tells you when its price drops, and nothing before', async () => {
  await k.go('http://shop.org/lamp');
  await k.call('command', 'page.watch');
  const form = k.ui.getByRole('dialog', { name: 'Watch this page' });
  await form.getByLabel('Tell me when').selectOption({ label: 'A price goes down' });
  await form.getByRole('button', { name: 'Watch', exact: true }).click();
  const page = await until(async () => (await watch()).pages.find((p) => p.at && !p.checking), 'first look');
  assert.equal(page.error, '');
  assert.equal((await k.current()).watched, true);

  routes['shop.org/lamp'] = html('Lamp', '<h2>Price</h2><p id="price">£80.00</p><h2>Notes</h2><p>Only two left</p>');
  await check(page.id);
  assert.equal((await watch()).items.length, 0, 'a change that isn’t a lower price is ignored');

  routes['shop.org/lamp'] = html('Lamp', '<h2>Price</h2><p id="price">£64.50</p><h2>Notes</h2><p>Only two left</p>');
  await check(page.id);
  const { items, unread } = await watch();
  assert.equal(unread, 1);
  assert.match(items[0].headline, /£80\.00.*£64\.50/);
  assert.match((await notified()).at(-1).body, /£64\.50/);
});

test('the update shows what changed, and opening it marks it read', async () => {
  await k.call('command', 'open.updates');
  await k.ui.locator('.update .toggle').first().click();
  assert.match(await k.ui.locator('.diff .now').first().innerText(), /£64\.50/);
  assert.equal((await watch()).unread, 0);
});

test('one part of a page can be watched, ignoring the rest', async () => {
  await k.go('http://shop.org/lamp');
  await k.main(async () => {
    const w = globalThis.yggBrowser.lastWindow;
    const [x, y] = await w.current.view.webContents.executeJavaScript('(() => { const r = document.querySelector("#price").getBoundingClientRect(); return [r.x + 5, r.y + 5]; })()');
    await w.watchPart(w.current, { x, y });
  });
  const form = k.ui.getByRole('dialog', { name: 'Watch this page' });
  assert.equal(await form.locator('blockquote').innerText(), '£64.50');
  await form.getByRole('button', { name: 'Watch', exact: true }).click();
  const { id } = await until(async () => (await watch()).pages.find((p) => p.selector && p.at), 'first look');
  const before = (await watch()).items.length;
  routes['shop.org/lamp'] = routes['shop.org/lamp'].replace('Only two left', 'Last one');
  await check(id);
  assert.equal((await watch()).items.length, before);
  routes['shop.org/lamp'] = routes['shop.org/lamp'].replace('£64.50', '£70.00');
  await check(id);
  assert.equal((await watch()).items.length, before + 1);
});

test('a page that breaks says so instead of reporting a change', async () => {
  await k.go('http://news.org/');
  const id = await k.call('watchPage', { every: 60, when: 'any' });
  await until(async () => (await watch()).pages.find((p) => p.id === id)?.at, 'first look');
  const before = (await watch()).items.length;
  routes['news.org/'] = { status: 503, body: 'Down' };
  await check(id);
  const page = (await watch()).pages.find((p) => p.id === id);
  assert.match(page.error, /503/);
  assert.equal((await watch()).items.length, before);
});

test('background reading runs no ads and leaves no windows behind', async () => {
  assert.equal(await k.main((e) => e.BrowserWindow.getAllWindows().length), 0);
  assert.equal(await k.main(() => globalThis.yggBrowser.watch.readers.size), 0);
});

test('following a site brings only posts made afterwards, without cookies', async () => {
  await k.go('http://kelp.org/');
  await k.page('document.cookie = "me=1"');
  await k.call('command', 'page.follow');
  const f = await until(async () => (await watch()).feeds[0], 'feed');
  assert.equal(f.title, 'Kelp Diary');
  const before = (await watch()).items.length;
  routes['kelp.org/feed'] = feed('Spring tides', 'Winter');
  await check(f.id);
  const { items } = await watch();
  assert.equal(items.length, before + 1);
  assert.equal(items[0].headline, 'Spring tides');
  assert.ok(net.seen.filter((r) => r.path === '/feed').every((r) => !r.headers.cookie));
});

test('tabs group, fold, take new tabs and come back after a restart', async () => {
  const ids = await k.main(() => ['http://a.org/one', 'http://a.org/two', 'http://b.org/'].map((url) => globalThis.yggBrowser.lastWindow.open({ url, background: true }).id));
  const g = await k.main((_e, x) => globalThis.yggBrowser.lastWindow.group(x.slice(0, 2), null, { name: 'Research' }), ids);
  const head = k.ui.locator('.grouphead', { hasText: 'Research' });
  await head.waitFor();
  assert.equal(await k.ui.locator('.tab.grouped').count(), 2);
  await head.locator('.body').click();
  await until(async () => await k.ui.locator('.tab.grouped').count() === 0, 'folded');
  assert.equal(await head.locator('.body').getAttribute('aria-expanded'), 'false');
  await head.locator('.body').click();
  const child = await k.main((_e, x) => globalThis.yggBrowser.lastWindow.open({ url: 'http://c.org/', background: true, after: x }).id, ids[0]);
  assert.equal((await k.state()).tabs.find((t) => t.id === child).group, g, 'a tab opened from a grouped tab joins the group');
  const kept = await k.main(() => globalThis.yggBrowser.lastWindow.serialize());
  assert.equal(kept.groups.find((x) => x.id === g).name, 'Research');
  assert.equal(kept.tabs.filter((t) => t.group === g).length, 3);
  await k.call('ungroup', g);
  assert.equal((await k.state()).groups.length, 0);
});

test('loose tabs group by site', async () => {
  await k.call('command', 'tab.groupSites');
  const { groups, tabs } = await k.state();
  const a = groups.find((x) => /^A/i.test(x.name));
  assert.ok(a);
  assert.ok(tabs.filter((t) => t.group === a.id).every((t) => new URL(t.url).hostname === 'a.org'));
  for (const g of groups) await k.call('closeGroup', g.id);
});

test('a snoozed tab closes, waits and comes back with a notification', async () => {
  await k.go('http://nap.org/');
  await k.call('command', 'tab.snooze');
  await k.ui.getByRole('dialog', { name: 'Snooze tab' }).getByRole('button', { name: /Tomorrow morning/ }).click();
  await until(async () => !(await k.state()).tabs.some((t) => t.url === 'http://nap.org/'), 'tab to leave');
  await k.main(() => globalThis.yggBrowser.remind(Date.now() + 3 * 86_400_000));
  await until(async () => (await k.state()).tabs.some((t) => t.url === 'http://nap.org/'), 'tab to return');
  assert.equal((await notified()).at(-1).title, 'Nap');
});

test('a task with a time reminds once', async () => {
  await k.call('addTask', 'Call Sam tomorrow 3pm');
  const t = (await k.main(() => globalThis.yggBrowser.saved.data.tasks)).at(-1);
  assert.equal(t.text, 'Call Sam');
  assert.equal(new Date(t.due).getHours(), 15);
  const before = (await notified()).length;
  await k.main((_e, at) => { globalThis.yggBrowser.remind(at); globalThis.yggBrowser.remind(at); }, t.due + 1000);
  assert.equal((await notified()).length, before + 1);
});

test('a focus session holds notifications until it ends', async () => {
  const before = (await notified()).length;
  await k.call('focusSession', 25);
  await k.main(() => globalThis.yggBrowser.notify({ title: 'Later', body: 'x' }));
  assert.equal((await notified()).length, before);
  await k.call('command', 'focus.toggle');
  assert.equal((await notified()).at(-1).title, 'Later');
});

test('the main menu works from the keyboard', async () => {
  await k.call('command', 'tab.new');
  if (process.platform === 'darwin') await k.call('command', 'bar.menu'); else await k.press('E', ['alt']); // Option types letters on a Mac.
  const menu = k.ui.getByRole('menu', { name: 'Main menu' });
  await menu.waitFor();
  await k.ui.keyboard.press('t'); // First letters jump: Tabs and groups.
  assert.match(await k.ui.evaluate(() => document.activeElement.textContent), /Tabs and groups/);
  await k.ui.keyboard.press('ArrowRight');
  await until(() => k.ui.evaluate(() => /Search tabs/.test(document.activeElement.textContent)), 'submenu');
  await k.ui.keyboard.press('ArrowLeft');
  assert.match(await k.ui.evaluate(() => document.activeElement.textContent), /Tabs and groups/);
  await k.ui.keyboard.press('Escape');
  await menu.waitFor({ state: 'detached' });
});

test('every menu entry and toolbar button names a real command', async () => {
  const known = await k.main(() => globalThis.yggBrowser.commands.list().map((c) => c.id));
  const used = fs.readFileSync(new URL('../src/ui/menu.js', import.meta.url), 'utf8').matchAll(/\['((?:\w+)\.(?:\w+))'/g);
  const { BAR_BUTTONS } = await import('../src/shared/settings.js');
  assert.deepEqual([...[...used].map((m) => m[1]), ...BAR_BUTTONS.map((b) => b[1])].filter((id) => !known.includes(id)), []);
});

test('the toolbar shows the buttons you choose', async () => {
  await k.call('set', 'bar.items', ['speak', 'later']);
  await k.ui.locator('#bar').getByRole('button', { name: 'Save page for later' }).waitFor();
  assert.equal(await k.ui.locator('#bar').getByRole('button', { name: 'Split view' }).count(), 0);
});

test('capturing a page saves all of it', async () => {
  await k.go('http://tall.org/');
  await k.call('command', 'page.shot');
  const file = await until(() => k.main(() => globalThis.yggBrowser.downloads.list().find((d) => d.name.endsWith('.png'))?.file ?? globalThis.yggBrowser.downloads.list().find((d) => /\.png$/.test(d.path ?? ''))?.path), 'capture');
  const png = fs.readFileSync(file);
  assert.ok(png.readUInt32BE(20) >= 3000, `height ${png.readUInt32BE(20)}`);
  fs.rmSync(file);
});

test('the task manager lists tabs and can put one to sleep', async () => {
  const id = await k.main(() => globalThis.yggBrowser.lastWindow.open({ url: 'http://idle.org/', background: true }).id);
  await until(async () => !(await k.state()).tabs.find((t) => t.id === id).loading, 'load');
  await k.call('command', 'open.manager');
  await k.ui.getByRole('button', { name: 'Put Idle to sleep' }).click();
  await until(async () => (await k.state()).tabs.find((t) => t.id === id).asleep, 'sleep');
});

test('a memory limit puts the tabs used longest ago to sleep first', async () => {
  const [old, recent] = await k.main(() => ['http://a.org/one', 'http://a.org/two'].map((url) => globalThis.yggBrowser.lastWindow.open({ url, background: true }).id));
  await until(async () => (await k.state()).tabs.filter((t) => [old, recent].includes(t.id)).every((t) => !t.loading), 'load');
  const asleep = await k.main((_e, x) => {
    const b = globalThis.yggBrowser;
    const w = b.lastWindow;
    for (const [, t] of b.sleepy()) t.at = Date.now();
    w.get(x[0]).at = Date.now() - 60_000;
    const { get } = b.settings;
    const { usage } = b;
    b.settings.get = function (key) { return key === 'efficiency.limit' ? 1 : get.call(this, key); };
    b.usage = function () { return { ...usage.call(this), total: 1e9 + 1000 }; }; // Just over a limit of 1 GB.
    b.sleepIdle();
    b.settings.get = get;
    b.usage = usage;
    return x.map((id) => !!w.get(id).asleep);
  }, [old, recent]);
  assert.deepEqual(asleep, [true, false]);
});

test('interface size scales the frame and keeps the page in place', async () => {
  await k.go('http://b.org/');
  await k.call('set', 'look.scale', 130);
  await until(async () => Math.abs(await k.main(() => globalThis.yggBrowser.lastWindow.ui.webContents.getZoomFactor()) - 1.3) < 0.01, 'zoom');
  await wait(300);
  const pane = await k.ui.locator('.pane').first().boundingBox();
  const view = await k.main(() => globalThis.yggBrowser.lastWindow.current.view.getBounds());
  const zoomed = await k.ui.evaluate(() => { const r = document.querySelector('.pane').getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; });
  for (const [i, key] of ['x', 'y', 'width', 'height'].entries()) assert.ok(Math.abs(view[key] - zoomed[i] * 1.3) <= 2, `${key}: ${view[key]} against ${zoomed[i] * 1.3}`);
  assert.ok(pane);
  await k.call('set', 'look.scale', 100);
});

test('F6 moves between the toolbar, the tabs and the page', async () => {
  await k.call('command', 'bar.address');
  await k.ui.keyboard.press('Escape');
  await k.call('command', 'tab.new');
  await k.ui.locator('#address, .address').first().focus();
  await k.main(() => globalThis.yggBrowser.lastWindow.nextPane());
  await until(() => k.ui.evaluate(() => !!document.activeElement.closest('#side')), 'tabs to have focus');
});

test('the interface logged no errors', () => assert.deepEqual(k.problems, []));
