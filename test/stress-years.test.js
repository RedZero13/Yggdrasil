// Ten years of use in one profile: history, bookmarks, notes, tabs, collections and downloads by the thousand. Nothing may become slow.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { launch, serve, SLOW, until } from './harness.js';

let k; let net; let opened;
const day = 86_400_000; const now = Date.now();
before(async () => {
  net = await serve({ '/': '<title>Page</title>', ...Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`/x${i}`, `<title>X${i}</title><p>${'word '.repeat(3000)}</p>`])) });
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'ygg-years-')); const dir = path.join(profile, 'yggdrasil'); fs.mkdirSync(dir, { recursive: true });
  const put = (f, d) => fs.writeFileSync(path.join(dir, `${f}.json`), JSON.stringify(d));
  put('history', Object.fromEntries(Array.from({ length: 20_000 }, (_, i) => [`https://site${i % 4000}.example/story/${i}`, { t: `Story number ${i} about boats`, n: 1 + (i % 9), at: now - (i * day) / 14, last: now - (i * day) / 14 }])));
  put('saved', {
    bookmarks: Array.from({ length: 12_000 }, (_, i) => ({ id: `b${i}`, url: `https://b${i}.example/`, title: `Bookmark ${i}`, folder: `Folder ${i % 80}` })), later: Array.from({ length: 2000 }, (_, i) => ({ id: `l${i}`, url: `https://l${i}.example/`, title: `Later ${i}`, at: now })),
    tasks: Array.from({ length: 1500 }, (_, i) => ({ id: `t${i}`, text: `Task ${i}`, done: i % 3 === 0 })), note: 'x'.repeat(200_000), collections: Array.from({ length: 200 }, (_, i) => ({ id: `c${i}`, name: `Collection ${i}`, items: Array.from({ length: 60 }, (_x, n) => ({ id: `c${i}-${n}`, url: `https://c${n}.example/`, title: `Item ${n}`, at: now })) })),
  });
  put('downloads', Array.from({ length: 4000 }, (_, i) => ({ id: `d${i}`, name: `file${i}.pdf`, url: 'https://f.example/', path: `/tmp/none/file${i}.pdf`, state: 'completed', at: now - i * 1000, size: 1000 })));
  put('settings', { 'shields.https': false, 'tabs.marks': true });
  await (await launch({ profile, port: net.port })).close(); // The very first start also prepares the filter lists, which has nothing to do with the years.
  const from = Date.now(); k = await launch({ profile, port: net.port }); opened = Date.now() - from;
});
after(async () => { await k?.close(); await net?.close(); });
const timed = async (what, fn, most) => { const from = Date.now(); await fn(); const took = Date.now() - from; console.log(`${what}: ${took} ms`); assert.ok(took < most * SLOW, `${what} took ${took} ms`); };

test('it opens', () => { console.log(`opens in ${opened} ms`); assert.ok(opened < 4000 * SLOW, `${opened} ms`); assert.deepEqual(k.problems, []); });
test('Home doesn’t draw years of tasks at once, and the rest are a press away', async () => {
  const rows = k.ui.locator('.home .tasks li'); assert.equal(await rows.count(), 50);
  assert.ok(await k.ui.evaluate(() => document.querySelectorAll('*').length) < 3000);
  await k.ui.locator('.home').getByRole('button', { name: 'Show more' }).click(); assert.equal(await rows.count(), 250);
  assert.ok(await k.ui.evaluate(() => document.activeElement.closest('li') === document.querySelectorAll('.home .tasks li')[50]), 'the cursor goes on to the next one');
});
test('pages of the library open quickly', async () => {
  for (const [id, find] of [['open.history', 'Story number'], ['open.bookmarks', 'Bookmark'], ['open.downloads', 'file'], ['open.later', 'Later']]) await timed(id, async () => { await k.call('command', id); await k.ui.locator('.pane.current, .pane').getByText(find).first().waitFor(); }, 2500);
  assert.deepEqual(k.problems, []);
});
test('the rest of a long list follows, by wheel and by keyboard', async () => {
  const rows = k.ui.locator('.library .rows .row'); await k.ui.evaluate(() => { document.querySelector('.library .rows .row').dataset.before = '1'; });
  await k.call('command', 'open.later'); await until(async () => await k.ui.locator('[data-before]').count() === 0, 'the list to open anew'); await until(async () => await rows.count() >= 200 && await rows.count() < 1000, 'the first rows');
  const before = await rows.count(); await k.ui.locator('.library .content').evaluate((e) => { e.scrollTop = e.scrollHeight; }); await until(async () => await rows.count() > before, 'more rows');
  // At once, or coming near to it opens it first.
  const n = await rows.count(); await k.ui.locator('.library .more').evaluate((e) => { e.focus(); e.click(); }); await until(async () => await rows.count() > n, 'more by keyboard');
  assert.ok(await k.ui.evaluate(() => !!document.activeElement.closest('.row')), 'the cursor goes on to the next one');
  await k.ui.getByRole('searchbox').fill('Later 1999'); await until(async () => await rows.count() === 1, 'search finds what wasn’t drawn'); await k.ui.getByRole('searchbox').fill('');
});
test('typing an address answers at once', async () => {
  for (const q of ['story number 199', 'bookm', 'zzzzqq', 's']) await timed(`suggest ${q}`, () => k.call('suggest', q), 250);
  await timed('the bar', async () => { await k.call('command', 'bar.open'); await k.ui.keyboard.type('story number 41', { delay: 10 }); await k.ui.getByRole('option').first().waitFor(); }, 1500);
  await k.ui.keyboard.press('Escape');
});
test('keeping one more thing doesn’t hold the window up', async () => {
  const pause = async (round) => {
    await k.main(() => { globalThis.worst = 0; let at = performance.now(); globalThis.beat = setInterval(() => { const n = performance.now(); globalThis.worst = Math.max(globalThis.worst, n - at - 10); at = n; }, 10); });
    for (let i = 0; i < 25; i++) { await k.go(`http://a.test/x${round}${i}`); await k.call('addTask', `More ${round} ${i}`); }
    await k.call('command', 'page.bookmark'); await new Promise((r) => { setTimeout(r, 1500); });
    return k.main(() => { clearInterval(globalThis.beat); return Math.round(globalThis.worst); });
  };
  const pauses = [await pause(1), await pause(2)]; // The computer can be busy with something else once; a pause of ours comes every time.
  console.log(`longest pauses: ${pauses.join(' and ')} ms`); assert.ok(Math.min(...pauses) < (process.env.CI ? 900 : 300), `${pauses.join(' and ')} ms`);
});
test('an hour of browsing leaves no pile of memory behind', async () => {
  const heap = () => k.main(async ({ webContents }) => { const ui = globalThis.yggBrowser.lastWindow.ui.webContents; try { ui.debugger.attach('1.3'); } catch { /* Already. */ } await ui.debugger.sendCommand('HeapProfiler.collectGarbage'); const { usedSize } = await ui.debugger.sendCommand('Runtime.getHeapUsage'); process.getBuiltinModule('v8').setFlagsFromString('--expose-gc'); process.getBuiltinModule('vm').runInNewContext('gc')(); return { ui: Math.round(usedSize / 1e6), main: Math.round(process.memoryUsage().heapUsed / 1e6), views: webContents.getAllWebContents().length }; });
  const round = async () => { for (let i = 0; i < 60; i++) { await k.main((_e, n) => { const w = globalThis.yggBrowser.lastWindow; const t = w.open({ url: `http://a.test/x${n}` }); setTimeout(() => w.close(t.id), 250); }, i); await new Promise((r) => { setTimeout(r, 60); }); } await new Promise((r) => { setTimeout(r, 1500); }); };
  await round(); const first = await heap(); await round(); await round(); const last = await heap();
  console.log(JSON.stringify({ first, last })); assert.ok(last.ui - first.ui < 12 && last.main - first.main < 40, JSON.stringify({ first, last })); assert.ok(last.views <= first.views + 2);
  await until(async () => (await k.state()).tabs.length < 10, 'tabs closed');
});
