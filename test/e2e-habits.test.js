// What someone's hands already know from Chrome, Firefox and Safari.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { launch, serve, until } from './harness.js';
import { folderName, marksTree } from '../src/shared/marks.js';

let k; let net;
before(async () => {
  net = await serve(Object.fromEntries(['/', '/two', '/three'].map((p) => [p, `<title>Page ${p}</title><input id="a"><p style="height:3000px">needle one needle two</p>`])));
  k = await launch({ port: net.port, settings: { 'shields.https': false, 'tabs.marks': true }, env: { YGG_SWIPE: '1' } });
  await k.main(({ Menu }) => { // Menus are the system's own, so look at what they'd hold.
    const real = Menu.buildFromTemplate;
    Menu.buildFromTemplate = (t) => { globalThis.menu = t; const m = real.call(Menu, t); m.popup = () => {}; return m; };
  });
});
after(async () => { await k?.close(); await net?.close(); });
const labels = () => k.main(() => { const f = (l) => l.map((i) => i.submenu ? [i.label, f(i.submenu)] : i.label).filter(Boolean); return f(globalThis.menu ?? []); });
const wins = () => k.main(() => [...globalThis.yggBrowser.windows].map((w) => w.tabs.map((t) => t.title)));

test('bookmarks make a tree, loose ones first', () => {
  const t = marksTree([{ title: 'a' }, { title: 'b', folder: 'Work / Plans' }, { title: 'c', folder: 'Work' }]);
  assert.deepEqual([t.items.map((x) => x.title), t.folders[0].name, t.folders[0].items[0].title, t.folders[0].folders[0].items[0].title], [['a'], 'Work', 'c', 'b']);
  assert.equal(folderName(' Work/ Plans / '), 'Work / Plans');
});

test('the bookmarks bar opens pages and folders, takes one stop, and folds what doesn’t fit', async () => {
  const bar = k.ui.getByRole('toolbar', { name: 'Bookmarks' });
  await bar.getByText('Pages you bookmark appear here').waitFor();
  await k.main(() => { const b = globalThis.yggBrowser; b.saved.data.bookmarks.push({ id: 'one', url: 'http://a.test/', title: 'First & best' }, { id: 'two', url: 'http://b.test/two', title: 'Second' }, { id: 'in', url: 'http://c.test/three', title: 'Inside', folder: 'Work / Plans' }); b.savedChanged(); });
  await bar.getByRole('button', { name: 'First & best' }).click();
  await until(async () => (await k.current()).title === 'Page /');
  await bar.getByRole('button', { name: 'Work' }).click();
  await until(async () => JSON.stringify(await labels()) === JSON.stringify([['Plans', ['Inside']]]), 'the folder');
  assert.equal(await bar.locator('button[tabindex="0"]').count() <= 1, true);
  await bar.getByRole('button', { name: 'First & best' }).focus();
  await k.ui.keyboard.press('ArrowRight');
  assert.equal(await k.ui.evaluate(() => document.activeElement.querySelector('.title').textContent), 'Second');
  await k.call('moveMark', 'two', 'one');
  await until(async () => (await bar.locator('button .title').first().textContent()) === 'Second', 'the new order');
  await k.main(() => { const b = globalThis.yggBrowser; for (let i = 0; i < 40; i++) b.saved.data.bookmarks.push({ id: `x${i}`, url: `http://x${i}.test/`, title: `Bookmark ${i}`, extra: true }); b.savedChanged(); });
  await bar.getByRole('button', { name: 'More bookmarks' }).click();
  await until(async () => (await labels()).includes('Bookmark 39'), 'the rest');
  await k.main(() => { const b = globalThis.yggBrowser; b.saved.data.bookmarks = b.saved.data.bookmarks.filter((x) => !x.extra); b.savedChanged(); });
  await bar.getByRole('button', { name: 'More bookmarks' }).waitFor({ state: 'hidden' });
});

test('a bookmark can be renamed and put in a folder', async () => {
  await k.main(() => globalThis.yggBrowser.lastWindow.sendFocused('editMark', 'two'));
  const d = k.ui.getByRole('dialog', { name: 'Edit bookmark' });
  await d.getByLabel('Name', { exact: true }).fill('Renamed');
  await d.getByLabel('Address', { exact: true }).fill('not an address');
  await d.getByRole('button', { name: 'Save' }).click();
  await k.ui.getByText('That isn’t a web address.').first().waitFor();
  await d.getByLabel('Address', { exact: true }).fill('b.test/three');
  await d.getByLabel('Folder', { exact: true }).fill('Home/Garden');
  await d.getByRole('button', { name: 'Save' }).click();
  await until(() => k.main(() => { const b = globalThis.yggBrowser.bookmarks.find((x) => x.id === 'two'); return b.title === 'Renamed' && b.folder === 'Home / Garden' && /three$/.test(b.url); }), 'the change');
});

test('a tab moves to a window of its own and back with its page still running', async () => {
  await k.go('http://a.test/');
  await k.main(() => { globalThis.first = globalThis.yggBrowser.lastWindow; globalThis.first.open({ url: 'http://b.test/two' }); });
  await until(async () => (await k.current()).title === 'Page /two');
  await k.page('window.kept = 42; document.getElementById("a").value = "typed"');
  await k.main(() => { const b = globalThis.yggBrowser; globalThis.moved = b.lastWindow.current; b.handOver(b.lastWindow.current, b.lastWindow); });
  await until(async () => (await wins()).length === 2, 'a second window');
  const held = () => k.main(() => globalThis.moved.view.webContents.executeJavaScript('[window.kept, document.getElementById("a").value]'));
  assert.deepEqual(await held(), [42, 'typed']);
  assert.deepEqual((await wins())[1], ['Page /two']);
  // Its events belong to the new window now.
  await k.main(() => globalThis.moved.view.webContents.loadURL('http://b.test/three').catch(() => {}));
  await until(async () => (await wins())[1][0] === 'Page /three', 'the title in the new window');
  await k.main(() => { const b = globalThis.yggBrowser; const [a, z] = [...b.windows]; b.handOver(z.current, z, { to: a }); });
  await until(async () => (await wins()).length === 1, 'the empty window to close');
  assert.ok((await wins())[0].includes('Page /three'));
  assert.equal(await k.main(() => globalThis.moved.view.webContents.isDestroyed()), false);
});

test('a closed window comes back with its tabs', async () => {
  await k.main(() => { const w = globalThis.yggBrowser.newWindow({ url: 'http://c.test/two' }); globalThis.second = w; });
  await until(async () => (await wins())[1]?.[0] === 'Page /two');
  await k.main(() => globalThis.second.win.close());
  await until(async () => (await wins()).length === 1);
  await k.main(() => globalThis.yggBrowser.lastWindow.reopen());
  await until(async () => (await wins())[1]?.[0] === 'Page /two', 'the window again');
  await k.main(() => [...globalThis.yggBrowser.windows][1].win.close());
  await until(async () => (await wins()).length === 1);
});

test('Back shows where the tab has been', async () => {
  await k.main(() => { globalThis.yggBrowser.lastWindow.open({ url: 'http://a.test/' }); });
  await until(async () => (await k.current()).title === 'Page /');
  await k.go('http://a.test/two');
  await k.go('http://a.test/three');
  await k.ui.getByRole('button', { name: 'Back', exact: true }).click({ button: 'right' });
  await until(async () => (await labels()).slice(0, 2).join() === 'Page /two,Page /', 'the trail');
  await k.main(() => globalThis.menu[1].click());
  await until(async () => (await k.current()).title === 'Page /', 'two pages back at once');
});

test('two fingers sideways go back, but a sideways wheel, leftover momentum and pages that scroll that way don’t', async () => {
  const swipe = (steps, x = 300) => k.main(async (_e, [list, at]) => { const wc = globalThis.yggBrowser.lastWindow.current.view.webContents; for (const deltaX of list) { wc.sendInputEvent({ type: 'mouseWheel', x: at, y: 300, deltaX, deltaY: 0, hasPreciseScrollingDeltas: true, canScroll: true }); await new Promise((r) => { setTimeout(r, 12); }); } await new Promise((r) => { setTimeout(r, 400); }); }, [steps, x]);
  const hand = [2, 6, 14, 30, 45, 60, 60, 50, 40, 20];
  await k.go('http://a.test/two');
  await k.go('http://a.test/three');
  const at = async () => (await k.current()).title;
  await swipe([120, 120, 120, 120]);
  await swipe(hand.toReversed().map((n) => n * 2));
  assert.equal(await at(), 'Page /three');
  await k.page("document.body.insertAdjacentHTML('afterbegin', '<div id=wide style=\"position:fixed;inset:0;overflow:auto\"><p style=\"width:5000px;height:9px\"></p></div>'); document.getElementById('wide').scrollLeft = 900");
  await swipe(hand);
  assert.equal(await at(), 'Page /three');
  await k.page("document.getElementById('wide').remove()");
  await swipe(hand);
  await until(async () => (await at()) === 'Page /two', 'going back');
  await swipe(hand.map((n) => -n));
  await until(async () => (await at()) === 'Page /three', 'going forward');
});

test('find steps on and back from the keyboard, and the wheel zooms', async () => {
  await k.press('F', ['mod'], 'page');
  await k.ui.getByLabel('Find in page').fill('needle');
  await k.ui.getByText('1 of 2').waitFor();
  await k.press('G', ['mod'], 'page');
  await k.ui.getByText('2 of 2').waitFor();
  await k.press('G', ['mod', 'shift'], 'page');
  await k.ui.getByText('1 of 2').waitFor();
  await k.ui.keyboard.press('Escape');
  const { zoom } = await k.current();
  await k.main(() => globalThis.yggBrowser.lastWindow.current.view.webContents.emit('zoom-changed', {}, 'in'));
  await until(async () => (await k.current()).zoom > zoom);
  await k.call('command', 'page.zoomReset');
});

test('a page that stops answering can be stopped, or waited for', async () => {
  await k.main(() => globalThis.yggBrowser.lastWindow.current.view.webContents.emit('unresponsive'));
  await k.ui.getByRole('button', { name: 'Stop the page' }).waitFor();
  await k.main(() => globalThis.yggBrowser.lastWindow.current.view.webContents.emit('responsive'));
  await k.ui.getByRole('button', { name: 'Stop the page' }).waitFor({ state: 'detached' });
  await k.main(() => globalThis.yggBrowser.lastWindow.current.view.webContents.emit('unresponsive'));
  await k.ui.getByRole('button', { name: 'Stop the page' }).click();
  await k.ui.getByText('This page stopped working').waitFor();
});

test('nothing went wrong along the way', () => assert.deepEqual(k.problems, []));

test('a window appears only once it has something in it', async () => {
  const seen = await k.main(async () => {
    const b = globalThis.yggBrowser;
    const w = b.newWindow();
    const { show } = w.win;
    const at = new Promise((r) => { w.win.show = () => { show.call(w.win); r(w.ui.webContents.executeJavaScript(`({ pane: !!document.querySelector('.pane *'), dressed: !!document.documentElement.dataset.theme })`)); }; });
    const before = w.win.isVisible();
    const drawn = await at;
    const out = { before, ...drawn, after: w.win.isVisible(), late: !w.drawn };
    w.win.close();
    return out;
  });
  assert.deepEqual(seen, { before: false, pane: true, dressed: true, after: true, late: false });
});
