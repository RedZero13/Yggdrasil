import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launch, serve, until, wait } from './harness.js';

let net; let k;
const article = `<title>Tides</title><article><h1>Tides</h1>${'<p>The tide rises and falls twice a day because the moon pulls on the sea, and the shape of the coast decides how far.</p>'.repeat(12)}<script>window.bad=1</script></article>`;
before(async () => {
  net = await serve({
    'a.test/': '<title>Alpha</title><a id="l" href="/two">two</a><input id="i">needle needle', 'a.test/two': '<title>Two</title>two',
    'b.test/': '<title>Beta</title>beta', 'c.test/': '<title>Gamma</title>', 'read.test/': article,
    'who.test/': { headers: { 'set-cookie': 'me=1; Path=/' }, body: '<title>who</title>' },
    'feed.test/': '<title>feed</title>', 'dl.test/file.txt': { headers: { 'content-disposition': 'attachment; filename="../../report.txt"', 'content-type': 'text/plain' }, body: 'hello' },
  });
  k = await launch({ port: net.port, settings: { 'shields.https': false, 'focus.sites': 'feed.test' } });
});
after(async () => { await k?.close(); await net?.close(); });
const titles = async () => (await k.state()).tabs.map((t) => t.title);

test('Home takes typed input and navigates in place', async () => {
  const input = k.ui.getByRole('combobox', { name: /^Search/ });
  await input.fill('http://a.test/');
  await input.press('Enter');
  await until(async () => (await k.current()).title === 'Alpha');
  assert.equal((await k.state()).tabs.length, 1);
});

test('back returns to Home and forward returns to the page', async () => {
  await k.page(`document.getElementById('l').click()`);
  await until(async () => (await k.current()).title === 'Two');
  if (process.platform === 'darwin') await k.press('[', ['mod'], 'page'); else await k.press('Left', ['alt'], 'page');
  await until(async () => (await k.current()).title === 'Alpha');
  await k.call('command', 'page.back');
  await until(async () => (await k.current()).page === 'home');
  await k.call('command', 'page.forward');
  await until(async () => (await k.current()).title === 'Alpha');
});

test('shortcuts work from a page; the command bar finds and switches tabs', async () => {
  await k.press('T', ['mod'], 'page');
  await until(async () => (await k.current()).page === 'home');
  await k.go('http://b.test/');
  await k.press('K', ['mod'], 'page');
  const box = k.ui.locator('.commandbar input');
  await box.fill('alph');
  await k.ui.locator('.commandbar li[data-kind="tab"]').click();
  await until(async () => (await k.current()).title === 'Alpha');
  assert.equal(await k.ui.locator('#overlay').isHidden(), true);
});

test('quick Enter runs what was typed, not a stale row', async () => {
  await k.call('command', 'bar.open');
  const box = k.ui.locator('.commandbar input');
  await box.waitFor();
  await k.ui.evaluate(() => { const i = document.querySelector('.commandbar input'); i.value = 'http://c.test/'; i.dispatchEvent(new Event('input')); i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' })); });
  await until(async () => (await k.current()).title === 'Gamma');
});

test('command bar: sums, tasks and commands', async () => {
  const kinds = async (t) => (await k.call('suggest', t)).map((x) => x.kind);
  assert.equal((await k.call('suggest', '12*12'))[0].title, '144');
  assert.deepEqual(await kinds('+buy rope'), ['task']);
  assert.ok((await k.call('suggest', '>split')).some((x) => x.run.command === 'tab.split'));
  assert.equal((await kinds('knots and splices'))[0], 'search');
});

test('split view shows two pages side by side', async () => {
  const other = (await k.state()).tabs.find((t) => t.title === 'Alpha').id;
  await k.call('split', other);
  await until(async () => (await k.state()).visible.length === 2);
  await wait(200);
  const rects = await k.main(() => globalThis.yggBrowser.lastWindow.visibleIds().map((id) => { const v = globalThis.yggBrowser.lastWindow.get(id).view; return { ...v.getBounds(), shown: v.getVisible() }; }));
  assert.ok(rects.every((r) => r.shown && r.width > 300), JSON.stringify(rects));
  assert.ok(rects[0].x + rects[0].width <= rects[1].x);
  await k.call('command', 'tab.split');
  await until(async () => (await k.state()).visible.length === 1);
});

test('sleeping frees the renderer; waking restores the page and its history', async () => {
  const id = (await k.state()).tabs.find((t) => t.title === 'Alpha').id;
  await k.call('activate', id);
  await k.go('http://a.test/two');
  await k.call('activate', (await k.state()).tabs.find((t) => t.title === 'Beta').id);
  assert.equal(await k.call('sleep', id), true);
  assert.equal(await k.main((_e, i) => globalThis.yggBrowser.lastWindow.get(i).view, id), null);
  await k.call('activate', id);
  await until(async () => (await k.current()).title === 'Two' && !(await k.current()).asleep && (await k.current()).back);
  await k.call('command', 'page.back');
  await until(async () => (await k.current()).title === 'Alpha');
});

test('idle tabs sleep, but not ones with typing in them', async () => {
  await k.main(() => { const wc = globalThis.yggBrowser.lastWindow.current.view.webContents; wc.focus(); return wc.executeJavaScript(`document.getElementById('i').focus()`); });
  await until(() => k.main(() => { // Typing is dropped until focus reaches the page.
    const t = globalThis.yggBrowser.lastWindow.current;
    if (!t.dirty) t.view.webContents.sendInputEvent({ type: 'char', keyCode: 'x' });
    return t.dirty;
  }));
  await k.call('command', 'tab.new');
  await k.main(() => globalThis.yggBrowser.sleepIdle(Date.now() + 3_600_000));
  const s = await k.state();
  assert.equal(s.tabs.find((t) => t.title === 'Alpha').asleep, false);
  assert.equal(s.tabs.find((t) => t.title === 'Beta').asleep, true);
});

test('find in page counts matches', async () => {
  await k.call('activate', (await k.state()).tabs.find((t) => t.title === 'Alpha').id);
  await k.press('F', ['mod'], 'page');
  await k.ui.getByPlaceholder('Find in page').fill('needle');
  await k.ui.getByText('1 of 2').waitFor();
  await k.ui.getByRole('button', { name: 'Close find' }).click();
});

test('closed tabs reopen', async () => {
  const beta = (await k.state()).tabs.find((t) => t.title === 'Beta').id;
  await k.call('close', beta);
  assert.ok(!(await titles()).includes('Beta'));
  await k.call('command', 'tab.reopen');
  await until(async () => (await k.current()).title === 'Beta');
});

test('pages opened from a page branch off it, fold away, and hang in the tree', async () => {
  await k.call('command', 'tab.new');
  await k.go('http://a.test/');
  const root = (await k.current()).id;
  const open = (url, after) => k.main((_e, a) => globalThis.yggBrowser.lastWindow.open({ url: a.url, background: true, after: a.after }).id, { url, after });
  const child = await open('http://b.test/', root);
  const grandchild = await open('http://c.test/', child);
  const second = await open('http://a.test/two', root);
  const tab = (id) => k.ui.locator(`.tabs [data-key="${id}"]`);
  const depth = async (id) => (await tab(id).locator('.limbs i').count());
  await until(async () => (await tab(second).count()) === 1);
  assert.deepEqual([await depth(root), await depth(child), await depth(grandchild), await depth(second)], [0, 1, 2, 1]);
  await tab(root).hover();
  await tab(root).locator('.fold').click();
  await until(async () => (await tab(child).count()) === 0);
  assert.equal(await tab(root).locator('.fold').textContent(), '3');
  await k.call('activate', grandchild); // The tab in use is never hidden.
  await until(async () => (await tab(grandchild).count()) === 1);
  await k.call('close', child);
  await until(async () => (await depth(grandchild)) === 1);
  await k.call('command', 'tab.new');
  await until(async () => (await k.ui.locator('.fruit button').count()) > 2);
  await k.ui.waitForFunction(() => !document.querySelector('.fruit').classList.contains('waiting'));
  await k.ui.locator('.fruit button[title="Gamma"]').first().click();
  await until(async () => (await k.current()).title === 'Gamma');
  for (const id of [grandchild, second, root]) await k.call('close', id);
});

test('reader view renders inert text and goes back', async () => {
  await k.go('http://read.test/');
  await k.call('command', 'page.reader');
  await until(async () => (await k.current()).reader);
  await until(async () => /min read/.test(await k.page('document.body.innerText')));
  assert.equal(await k.page('typeof window.bad'), 'undefined');
  assert.equal((await k.current()).url, 'http://read.test/');
  await k.call('command', 'page.reader');
  await until(async () => !(await k.current()).reader);
});

test('worlds with separate sign-ins don’t share cookies', async () => {
  await k.go('http://who.test/');
  await k.call('addSpace', { name: 'Work', hue: 145, isolated: true });
  await until(async () => (await k.state()).spaces.length === 2 && (await k.current()).page === 'home');
  net.seen.length = 0;
  await k.go('http://who.test/');
  assert.equal(net.seen.find((r) => r.host === 'who.test').headers.cookie, undefined);
  await k.call('go', 'http://who.test/');
  await until(() => net.seen.filter((r) => r.host === 'who.test').at(-1).headers.cookie === 'me=1');
});

test('focus sessions hold back listed sites and release them afterwards', async () => {
  await k.call('focusSession', 10);
  net.seen.length = 0;
  await k.call('go', 'http://feed.test/');
  await k.ui.getByText('feed.test can wait').waitFor();
  assert.equal(net.seen.filter((r) => r.host === 'feed.test').length, 0);
  await k.ui.getByRole('main').getByRole('button', { name: 'End session' }).click();
  await until(async () => (await k.current()).title === 'feed');
  // Following a link to a held site keeps the page you were on one step back.
  await k.go('http://b.test/');
  await k.call('focusSession', 10);
  await k.page(`location.href = 'http://feed.test/'; 1`);
  await k.ui.getByText('feed.test can wait').waitFor();
  await k.call('command', 'page.back');
  await until(async () => { const t = await k.current(); return t.title === 'Beta' && !t.page; });
  await k.call('focusSession');
});

test('downloads are saved inside the downloads folder', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ygg-dl-'));
  await k.main(({ app }, d) => app.setPath('downloads', d), dir);
  await k.main(() => globalThis.yggBrowser.lastWindow.current.view.webContents.downloadURL('http://dl.test/file.txt'));
  const done = await until(() => k.main(() => globalThis.yggBrowser.downloads.list().find((d) => d.state === 'completed')));
  assert.equal(path.dirname(done.path), dir);
  assert.equal(fs.readFileSync(done.path, 'utf8'), 'hello');
});

test('private windows leave no history and forget cookies', async () => {
  await k.main(() => { globalThis.yggBrowser.history.clear(); globalThis.normal = globalThis.yggBrowser.lastWindow; globalThis.yggBrowser.newWindow({ isPrivate: true, url: 'http://c.test/?secret' }); });
  await until(async () => { const s = await k.state(); return s.isPrivate && s.tabs[0].title === 'Gamma'; });
  assert.ok(!(await k.main(() => JSON.stringify(globalThis.yggBrowser.history.entries))).includes('secret')); // The other window may still be going back to its own page.
  assert.ok(!(await k.main(() => JSON.stringify(globalThis.normal.serialize()))).includes('secret'));
  await k.main(() => { globalThis.yggBrowser.lastWindow.win.close(); });
  await until(() => k.main(() => globalThis.yggBrowser.windows.size === 1));
});

test('settings are validated and shortcuts can be changed', async () => {
  assert.equal(await k.call('set', 'look.theme', 'neon'), false);
  await k.call('set', 'keys.map', { 'open.settings': 'Mod+Shift+Y' });
  await k.press('Y', ['mod', 'shift'], 'ui');
  await until(async () => (await k.current()).page === 'settings');
  await k.call('set', 'keys.map', {});
});

test('tabs come back asleep after a restart', async () => {
  await k.call('addTask', 'persist me');
  const before = (await k.state()).tabs.filter((t) => !t.page || t.page === 'settings').length;
  await k.close();
  k = await launch({ port: net.port, profile: k.profile });
  const s = await k.state();
  assert.equal(s.tabs.filter((t) => t.page !== 'home').length, before);
  assert.ok(s.tabs.filter((t) => !t.page && !s.visible.includes(t.id)).every((t) => t.asleep));
  assert.equal(s.spaces.length, 2);
  assert.equal(await k.main(() => globalThis.yggBrowser.saved.data.tasks[0].text), 'persist me');
});

test('several links given at launch, or by another app later, all open with the first in front', async () => {
  const b = await launch({ port: net.port, settings: { 'shields.https': false, 'tabs.sleep': 0 }, args: ['http://a.test/', 'http://b.test/'] });
  try {
    const web = async () => (await b.state()).tabs.filter((t) => !t.page).map((t) => t.title);
    await until(async () => (await web()).join() === 'Alpha,Beta', 'both pages');
    assert.equal((await b.current()).title, 'Alpha');
    await b.main(({ app }) => { app.emit('second-instance', {}, ['yggdrasil', 'http://c.test/']); app.emit('open-url', { preventDefault() {} }, 'http://read.test/'); app.emit('open-url', { preventDefault() {} }, 'file:///etc/passwd'); });
    await until(async () => (await web()).toSorted().join() === 'Alpha,Beta,Gamma,Tides', 'links from other apps');
  } finally { await b.close(); }
});

test('interface ran without errors', () => assert.deepEqual(k.problems, []));

test('a page whose title or name is “undefined” is a page like any other', async () => {
  await k.call('go', 'http://undefined/named-undefined');
  await until(async () => (await k.current()).url === 'http://undefined/named-undefined', 'it opened');
  await k.page('document.title = "undefined - a shop"');
  await until(async () => (await k.current()).title === 'undefined - a shop', 'its title');
});
