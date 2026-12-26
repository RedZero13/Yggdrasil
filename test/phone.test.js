// The phone app's interface, with a stand-in for the Android code. The Android code has its own tests in android/.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { phone } from './fake-phone.js';
import { keeper } from '../src/main/sync-server.js';
import { qr } from '../src/shared/qr.js';
import { newCode, pairing } from '../src/shared/sync.js';
import { DANGERS_URL, LISTS } from '../src/shared/filter-lists.js';

const AXE = fs.readFileSync(new URL('../node_modules/axe-core/axe.min.js', import.meta.url), 'utf8');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ygg-phone-'));
const known = { own: '{"welcomed":true}' };
const until = async (what, why) => { for (let i = 0; i < 150; i++) { if (await what()) return; await new Promise((r) => { setTimeout(r, 40); }); } throw new Error(`Timed out: ${why}`); };
let k; let server; let url;
before(async () => {
  const answer = keeper(path.join(dir, 'kept'), {});
  server = http.createServer((q, s) => { answer(q, s).catch(() => s.destroy()); });
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  url = `http://127.0.0.1:${server.address().port}`;
  k = await phone({ kept: { ...known } });
});
after(async () => { await k?.close(); server?.close(); fs.rmSync(dir, { recursive: true, force: true }); });

const type = async (who, text) => { await who.page.locator('.field, .pill .address').locator('visible=true').first().click(); await who.page.locator('form.address input').fill(text); await who.page.keyboard.press('Enter'); };
const visit = async (who, at, title, more) => { await type(who, at); await who.arrive(at, title, more); };
const shown = (who, text) => who.page.getByText(text).last().waitFor({ timeout: 3000 });

/** Every rule for WCAG 2.2 A and AA that a machine can check. */
async function audit(who, where) {
  await who.page.waitForTimeout(300); // Panels fade in.
  await who.page.evaluate(AXE);
  const { violations } = await who.page.evaluate(() => globalThis.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] }));
  assert.deepEqual(violations.map((v) => `${where}: ${v.id} ${v.nodes.slice(0, 3).map((n) => `${n.target} ${n.any[0]?.message ?? ''}`)}`), []);
}

test('typing an address or a search opens it, and history remembers', async () => {
  await visit(k, 'https://tide.example/tables', 'Tide tables', { blocked: 3 });
  assert.equal(k.last('open').url, 'https://tide.example/tables');
  assert.match(await k.page.locator('.shield').getAttribute('aria-label'), /3 blocked/);
  await type(k, 'how tides work');
  await until(() => k.last('open').url.startsWith('https://duckduckgo.com/?q=how%20tides'), 'a search');
  await k.page.locator('.pill .address').click();
  await k.page.locator('form.address input').fill('tide tab');
  await k.press(/^Tide tables/);
  await until(() => k.last('open').url === 'https://tide.example/tables', 'history suggests it');
});

test('tabs open, switch, close and come back', async () => {
  await k.arrive('https://tide.example/tables', 'Tide tables');
  await k.press(/^Tabs/); await k.press('New tab');
  await visit(k, 'https://second.example/', 'Second');
  await k.press('Tabs, 2 open');
  await k.press('Close Second');
  await shown(k, 'Second was closed.');
  await k.press('Undo');
  assert.equal(await k.page.locator('.count').getAttribute('aria-label'), 'Tabs, 2 open');
  await until(() => JSON.parse(k.kept.tabs ?? '{"tabs":[]}').tabs.length === 2, 'tabs are written down');
});

test('private tabs are never written down', async () => {
  while (await k.page.locator('dialog[open]').count()) await k.say('back');
  await k.press('Menu'); await k.press('New private tab');
  await visit(k, 'https://secret.example/gift', 'Secret');
  assert.equal(k.last('open').private, true);
  await k.say('away');
  await k.page.waitForTimeout(900);
  assert.ok(!Object.entries(k.kept).some(([, v]) => v.includes('secret.example')), 'nothing kept mentions it');
  await k.press(/^Tabs/); await k.press('Close all'); await k.page.getByRole('button', { name: 'Close all' }).last().click();
  await until(() => k.last('clearPrivate'), 'its cookies are cleared');
});

test('the back gesture closes a panel, goes back, then leaves', async () => {
  await visit(k, 'https://back.example/', 'Back', { back: true });
  await k.press('Menu'); await k.say('back');
  await until(async () => !(await k.page.locator('dialog[open]').count()), 'the menu closed');
  k.told.length = 0;
  await k.say('back');
  await until(() => k.last('back'), 'the page went back');
  await k.page.evaluate(() => {});
});

test('a page that fails says why, and http is a choice', async () => {
  await type(k, 'https://old.example/');
  const id = await k.opened('https://old.example/');
  await k.say('failed', { id, url: 'https://old.example/', why: 'connect', http: 'http://old.example/' });
  await shown(k, 'The site didn’t answer');
  await audit(k, 'a failed page');
  await k.press('Open without encryption');
  await until(() => k.last('http-ok')?.url === 'http://old.example/', 'opened without');
  await k.arrive('https://old.example/', 'Old');
});

test('questions from a page wait for an answer, and closing one means no', async () => {
  const id = await k.opened('https://old.example/');
  await k.say('ask', { what: 'camera', id, key: 'q1', host: 'old.example' });
  await shown(k, 'Let old.example use your camera?');
  await audit(k, 'a question');
  await k.say('back');
  await until(() => k.told.some((m) => m.do === 'answer' && m.key === 'q1' && m.say.yes === false), 'no');
  await k.say('ask', { what: 'location', id, key: 'q2', host: 'old.example' });
  await k.press('Allow');
  await until(() => k.told.some((m) => m.key === 'q2' && m.say.yes === true), 'yes');
  await k.say('ask', { what: 'camera', id: 'some-other-tab', key: 'q3', host: 'x.example' });
  await until(() => k.told.some((m) => m.key === 'q3' && m.say === null), 'only the page in view may ask');
});

test('Shields can be turned off for one site', async () => {
  await visit(k, 'https://www.shop.example.co.uk/', 'Shop');
  await k.press(/^This site/); await k.page.getByRole('switch').click();
  await until(() => k.last('wishes').off.includes('example.co.uk'), 'told the blocker');
  await audit(k, 'this site');
  await k.page.getByRole('switch').click(); await k.say('back');
});

test('every screen passes the accessibility rules, light and dark', async () => {
  const saved = JSON.stringify({ collections: [{ id: 'k', name: 'Trip', note: 'June', changed: 1, items: [{ id: '1', url: 'https://a.example/', title: 'A', note: 'First', at: 1 }] }], bookmarks: [{ id: 'a', url: 'https://a.example/', title: 'A', at: 1, home: true }, { id: 'b', url: 'https://b.example/', title: 'B', at: 1, folder: 'Trips' }], later: [{ id: 'c', url: 'https://c.example/', title: 'C', at: 1 }], tasks: [{ id: 't', text: 'Late', due: 1000, done: false }, { id: 'u', text: 'Done', due: null, done: true }], note: 'x' });
  await Promise.all([false, true].map(async (dark) => {
    const p = await phone({ kept: { saved, history: JSON.stringify({ 'https://h.example/': { t: 'H', n: 1, at: Date.now() } }) }, dark });
    try {
      const at = (s) => `${dark ? 'dark' : 'light'} ${s}`;
      await audit(p, at('welcome')); await p.press('Start browsing');
      await audit(p, at('home')); await p.press('Remove sites'); await audit(p, at('home, removing')); await p.press('Done');
      await p.press('Search or enter address'); await p.page.keyboard.type('a.ex'); await audit(p, at('address')); await p.say('back');
      await p.press('Menu'); await audit(p, at('menu')); await p.press('Bookmarks, later and history');
      for (const v of ['Bookmarks', 'Collections', 'Later', 'History']) { await p.page.locator('dialog').getByRole('button', { name: v, exact: true }).click(); await audit(p, at(v)); }
      await p.say('back');
      await p.press(/^Tabs/); await audit(p, at('tabs')); await p.press('Private'); await audit(p, at('private tabs')); await p.press('Other devices'); await audit(p, at('other devices')); await p.say('back');
      await p.press('Menu'); await p.press('Settings'); await audit(p, at('settings'));
      for (const s of ['Appearance', 'Search', 'Shields', 'Privacy', 'Reading mode', 'About']) { await p.press(s); await audit(p, at(s)); await p.say('back'); await p.page.waitForTimeout(60); }
      await p.press(/^Sync/); await p.page.getByText('Type the code').click(); await audit(p, at('sync'));
      assert.deepEqual(p.problems, []);
    } finally { await p.close(); }
  }));
});

test('nothing overflows on a small phone with large text', async () => {
  const p = await phone({ kept: known, width: 320, height: 568 });
  try {
    await p.page.addStyleTag({ content: 'html{font-size:32px}' }).catch(() => p.page.evaluate(() => { document.documentElement.style.fontSize = '32px'; }));
    const wide = () => p.page.evaluate(() => [...document.querySelectorAll('#home, #bar, dialog[open], dialog[open] .body')].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.className || e.id));
    assert.deepEqual(await wide(), []);
    await p.press('Menu'); assert.deepEqual(await wide(), []);
    await p.press('Settings'); assert.deepEqual(await wide(), []);
    for (const s of ['Appearance', 'Shields', 'Privacy']) { await p.press(s); assert.deepEqual(await wide(), [], s); await p.say('back'); await p.page.waitForTimeout(60); }
    await p.press(/^Sync/); assert.deepEqual(await wide(), []);
  } finally { await p.close(); }
});

test('the bar fits every phone, at any text size, in every language', async () => {
  await Promise.all(['en-US', 'es-ES', 'hi-IN'].map(async (locale) => {
    const p = await phone({ kept: known, locale, boot: { scale: 1.3 } });
    try {
      assert.equal(await p.page.evaluate(() => getComputedStyle(document.documentElement).fontSize), '20.8px', 'the phone’s text size is followed');
      const wrong = [];
      for (const width of [320, 360, 376, 384, 393, 412, 430]) {
        await p.page.setViewportSize({ width, height: 850 });
        for (const scale of [0.85, 1, 1.15, 1.3, 2]) {
          await p.say('dark', { dark: true, scale });
          const got = await p.page.evaluate(() => ({ over: [...document.querySelectorAll('html, body, #home, #bar, #bar .buttons')].filter((e) => e.scrollWidth > e.clientWidth).map((e) => e.id || e.className || e.tagName), out: [...document.querySelectorAll('#bar button')].filter((b) => b.checkVisibility() && b.getBoundingClientRect().right > innerWidth).length, cut: [...document.querySelectorAll('.shelf span')].filter((e) => getComputedStyle(e).position !== 'absolute' && e.scrollWidth > e.clientWidth).map((e) => e.textContent) }));
          if (got.over.length || got.out || got.cut.length) wrong.push([width, scale, got]);
        }
      }
      assert.deepEqual(wrong, [], locale);
    } finally { await p.close(); }
  }));
});

test('a page the phone couldn’t open says so, and never leaves an empty screen', async () => {
  const p = await phone({ kept: known });
  try {
    await p.say('asked', { text: 'https://a.example/' }); const id = await p.opened('https://a.example/');
    await p.say('failed', { id, url: 'https://a.example/', why: 'other', http: '' });
    await shown(p, 'The page couldn’t be opened');
    assert.ok(p.last('none'));
  } finally { await p.close(); }
});

test('notes are locked, covered and put away', async () => {
  let yes = false; let asked = 0;
  const p = await phone({ kept: { ...known }, answers: { confirm: () => { asked++; return yes; } } });
  const open = async () => { await p.press('Menu'); await p.press('Notes, memos and journal'); };
  try {
    await open(); await p.page.waitForTimeout(200);
    assert.equal(await p.page.locator('dialog.notes').count(), 0, 'not without the screen lock');
    await p.say('back'); yes = true;
    await open(); await audit(p, 'notes, empty');
    await p.press('New note'); await p.page.getByLabel('Title').fill('Harbour'); await p.page.locator('textarea.long').fill('Ask Ines about the wall'); await audit(p, 'a note'); await p.say('back');
    await shown(p, 'Harbour');
    await p.press('Memos'); await p.press('New memo'); await p.page.getByLabel('What it is').fill('Front door'); await p.page.getByLabel('What to remember').fill('4471#'); await audit(p, 'a memo'); await p.press('Save');
    await shown(p, 'Front door');
    assert.ok(!(await p.page.content()).includes('4471'));
    await p.press('Show Front door'); await shown(p, '4471#'); await audit(p, 'memos');
    await p.press('Journal'); await p.press('Write today'); await p.page.locator('textarea.long').fill('Fog until ten.');
    assert.equal(p.told.findLast((m) => m.do === 'secret').on, true, 'hidden from recent apps');
    await p.say('away');
    await until(async () => await p.page.locator('dialog.notes').count() === 0, 'put away');
    const before = asked;
    await open(); await until(() => asked === before + 1, 'asked again');
    await p.press('Journal'); await shown(p, 'Fog until ten.'); await audit(p, 'journal');
    await p.press('Notes'); await p.press(/Harbour/); await p.press('Delete'); await p.press('Deleted'); await p.press(/Harbour/); await audit(p, 'a deleted note'); await p.press('Bring it back');
    await p.press('Notes'); await shown(p, 'Harbour');
    await until(() => JSON.parse(p.kept.notes ?? '{}').locked, 'written');
    assert.doesNotMatch(JSON.stringify(p.kept), /Harbour|Ines|4471|Fog/);
    assert.deepEqual(p.problems, []);
  } finally { await p.close(); }
});

test('notes the phone can’t unlock are left as they are', async () => {
  const kept = { ...known, notes: JSON.stringify({ locked: 'locked:%%%' }) };
  const p = await phone({ kept, answers: {} });
  try {
    await p.press('Menu'); await p.press('Notes, memos and journal'); await p.page.waitForTimeout(300);
    assert.equal(JSON.parse(p.kept.notes).locked, 'locked:%%%');
  } finally { await p.close(); }
});

test('two phones sync through a server, and a code can be scanned', async () => {
  const [a, code] = [await phone({ kept: { ...known, saved: JSON.stringify({ bookmarks: [{ id: 'm', url: 'https://mine.example/', title: 'Mine', at: 5 }] }) } }), newCode()];
  // A picture of the code, held in front of the second phone's camera.
  const grid = qr(pairing(code, { url })); const cell = 8; const n = (grid.length + 8) * cell;
  const [w, t] = [Math.max(640, n), Math.max(480, n)].map((x) => x + (x % 2));
  const y = Buffer.alloc(w * t, 200);
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) y[r * w + c] = grid[Math.floor(r / cell) - 4]?.[Math.floor(c / cell) - 4] ? 16 : 235;
  const film = path.join(dir, 'code.y4m');
  fs.writeFileSync(film, Buffer.concat([Buffer.from(`YUV4MPEG2 W${w} H${t} F10:1 Ip A1:1 C420jpeg\nFRAME\n`), y, Buffer.alloc((w * t) / 2, 128)]));
  const b = await phone({ kept: { ...known }, args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${film}`] });
  try {
    // The first starts by itself with only a server. The second would need its code, so both use one made here.
    const { keysFrom, seal } = await import('../src/shared/sync.js');
    const keys = await keysFrom(code);
    await fetch(`${url}/${keys.id}`, { method: 'PUT', headers: { authorization: `Bearer ${keys.token}`, 'if-none-match': '*' }, body: await seal(keys.lock, { items: {} }) });
    await a.press('Menu'); await a.press('Settings'); await a.press(/^Sync/); await a.page.getByText('Type the code').click();
    await a.page.getByLabel('Code from your computer').fill('nonsense'); await a.press('Connect');
    await shown(a, 'That code isn’t complete');
    await a.page.getByLabel('Code from your computer').fill(code); await a.page.getByLabel('Server address').fill(url); await a.press('Connect');
    await shown(a, 'This phone is now in sync.');
    await audit(a, 'sync, running');
    assert.ok(!JSON.stringify(a.kept).includes(code), 'the code is only kept locked');
    await b.press('Menu'); await b.press('Settings'); await b.press(/^Sync/); await b.press('Scan code');
    await shown(b, 'This phone is now in sync.');
    await until(() => JSON.parse(b.kept.saved ?? '{"bookmarks":[]}').bookmarks.some((x) => x.url === 'https://mine.example/'), 'the bookmark arrived');
    assert.deepEqual([...a.problems, ...b.problems], []);
  } finally { await a.close(); await b.close(); }
});

test('a sync link from elsewhere is asked about first', async () => {
  while (await k.page.locator('dialog[open]').count()) { await k.say('back'); await k.page.waitForTimeout(50); }
  await k.say('asked', { text: pairing(newCode(), { url }) });
  await shown(k, 'Join these devices?');
  await k.press('Cancel');
});

test('a dangerous site is stopped, and can still be opened on purpose', async () => {
  while (await k.page.locator('dialog[open]').count()) { await k.say('back'); await k.page.waitForTimeout(50); }
  const id = k.told.filter((m) => m.do === 'open' || m.do === 'show').at(-1)?.id ?? 1;
  await k.say('failed', { id, url: 'https://login.evil.example/', why: 'danger', http: '', listed: 'evil.example' });
  await shown(k, 'This site is dangerous');
  await audit(k, 'danger');
  await k.page.getByText('Why am I seeing this?').click();
  await k.press('Open it anyway');
  await until(() => k.told.some((m) => m.do === 'danger-ok' && m.url === 'https://login.evil.example/'), 'the app was told');
});

test('the Android code uses the same filter lists as the desktop', () => {
  const source = fs.readFileSync(new URL('../android/app/src/main/kotlin/world/terratalesmedia/yggdrasil/Shields.kt', import.meta.url), 'utf8');
  const base = /val P = "([^"]+)"/.exec(source)[1];
  for (const [group, { urls }] of Object.entries(LISTS)) {
    const line = source.split('\n').find((l) => l.trim().startsWith(`"${group}" to`));
    const named = [...[...line.matchAll(/"(https:[^"]+)"/g)].map((m) => m[1]), ...[...line.matchAll(/"\$P\/([^"]+)"/g)].map((m) => `${base}/${m[1]}`), ...[...(/ublock\(([^)]*)\)/.exec(line)?.[1] ?? '').matchAll(/"([^"]+)"/g)].map((m) => `${base}/ublock-origin/${m[1]}.txt`)];
    assert.deepEqual(named.sort(), [...urls].sort(), group);
  }
});

test('the Android code uses the same list of dangerous sites', () => {
  const source = fs.readFileSync(new URL('../android/app/src/main/kotlin/world/terratalesmedia/yggdrasil/Dangers.kt', import.meta.url), 'utf8');
  assert.ok(source.includes(`"${DANGERS_URL}"`));
});

test('nothing went wrong along the way', () => assert.deepEqual(k.problems, []));

for (const [locale, lang, w] of [['es-MX', 'es', { menu: 'Menú', settings: 'Ajustes', look: 'Apariencia', memos: 'Apuntes', soon: /^Mañana / }], ['hi-IN', 'hi', { menu: 'मेन्यू', settings: 'सेटिंग', look: 'रूप-रंग', memos: 'मेमो', soon: /^कल / }]]) {
  test(`in ${lang}, every screen speaks it, and what people and sites wrote stays as it was`, async () => {
    const p = await phone({ locale, answers: { confirm: () => true }, kept: { ...known, saved: JSON.stringify({ bookmarks: [{ id: 'b', url: 'https://a.example/', title: 'Settings', at: 1, home: true }], later: [{ id: 'l', url: 'https://b.example/', title: 'Close all', at: 1 }], tasks: [{ id: 't', text: 'Share', due: Date.now() + 86_400_000, done: false }, { id: 'u', text: 'Menu', due: null, done: true }], note: '' }) } });
    /** Whatever still has English in it, apart from names. */
    const left = new Set();
    const look = async (where) => {
      await audit(p, `${lang}, ${where}`);
      for (const x of await p.page.evaluate(() => {
        const out = [];
        const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        while (walk.nextNode()) if (!walk.currentNode.parentElement.closest('[translate="no"], textarea, script, style, option')) out.push(walk.currentNode.data);
        for (const e of document.querySelectorAll('[aria-label], [title], [placeholder]')) if (!e.closest('[translate="no"]')) for (const k of ['aria-label', 'title', 'placeholder']) out.push(e.getAttribute(k) ?? '');
        return out;
      })) if (/\b(the|this|you|your|and|with|from|open|close|save|page|site|settings|delete|sync|phone|add|search|clear|show|on|off|not|new|turn)\b/i.test(x)) left.add(`${where}: ${x}`);
      const wide = await p.page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      assert.ok(wide <= 1, `${lang}, ${where}: ${wide}px too wide`);
    };
    try {
      assert.equal(await p.page.locator('html').getAttribute('lang'), lang);
      await look('Home');
      assert.equal(await p.page.locator('#home .date').innerText(), new Date().toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' }));
      assert.match(await p.page.locator('.tasks time').first().innerText(), w.soon);
      for (const own of ['Settings', 'Close all', 'Share', 'Menu']) await p.page.locator('#home').getByText(own, { exact: true }).waitFor();
      const words = JSON.parse(fs.readFileSync(new URL(`../src/shared/lang/${lang}.json`, import.meta.url)));
      const say = (x) => words[x] ?? x;
      const shut = async () => { for (let i = 0; i < 4 && await p.page.locator('dialog[open]').count(); i++) { await p.say('back'); await p.page.waitForTimeout(60); } };
      await p.press(w.menu); await look('the menu'); await p.press(w.settings); await look('Settings');
      for (const s of ['Appearance', 'Search', 'Shields', 'Privacy', 'Reading mode', 'Sync', 'About']) { await p.page.locator('dialog').last().getByRole('button', { name: say(s) }).first().click(); await look(s); await p.say('back'); await p.page.waitForTimeout(80); }
      await shut();
      await p.press(w.menu); await p.press(say('Notes, memos and journal')); await look('notes');
      assert.equal(p.last('confirm').title, say('Notes'));
      for (const v of ['Memos', 'Journal', 'Deleted']) { await p.press(say(v)); await look(v); }
      await p.press(say('Memos')); await p.press(say('New memo')); await look('a memo'); await shut();
      await p.press(w.menu); await p.press(say('Bookmarks, later and history')); await look('the library'); await p.press(say('Later')); await p.page.getByText('Close all', { exact: true }).last().waitFor(); await look('later'); await p.press(say('History')); await look('history'); await shut();
      await p.press(say('Search or enter address')); await p.page.locator('form.address input').fill('tides'); await look('an address'); await p.page.keyboard.press('Enter');
      await p.arrive('https://duckduckgo.com/?q=tides', 'Settings', { blocked: 3 }); await p.page.locator('.shield').click(); await look('a site'); await shut();
      await p.press(w.menu); await look('the menu on a page'); await shut();
      await p.page.locator('.count').click(); await p.page.locator('dialog .title', { hasText: /^Settings$/ }).waitFor(); await look('tabs'); await p.press(say('Other devices')); await look('other devices'); await shut();
      await p.say('held', { link: 'https://c.example/x', image: 'https://c.example/y.png', text: 'Share' }); await look('a link'); await shut();
      const { id } = p.last('open');
      for (const why of ['name', 'connect', 'slow', 'certificate', 'loop', 'unsafe', 'danger']) { await p.say('failed', { id, url: 'https://x.example/', why, http: why === 'connect' ? 'http://x.example/' : '', listed: 'x.example' }); await look(`trouble: ${why}`); }
      await p.say('page', { id, url: 'https://x.example/', title: 'X', progress: 100 });
      for (const what of ['camera', 'microphone', 'location', 'video', 'outside', 'download']) { p.say('ask', { key: what, id, what, host: 'x.example', app: 'Mail', name: 'tide.pdf', size: 2e6 }); await p.page.locator('dialog[open]').waitFor(); await look(`asked: ${what}`); await shut(); }
      await p.say('notice', { text: 'tide.pdf was saved to Downloads.' }); await look('a notice');
      assert.deepEqual([...left], []);
      assert.deepEqual(p.problems, []);
    } finally { await p.close(); }
  });
}

test('the language changes at once, back and forth, and is this phone’s own', async () => {
  const p = await phone({ kept: { ...known } });
  try {
    await p.press('Menu'); await p.press('Settings'); await p.press('Appearance');
    const pick = p.page.locator('#s-look-language');
    for (const [name, title, sheet] of [['Español', 'Apariencia', 'Ajustes'], ['हिन्दी', 'रूप-रंग', 'सेटिंग'], ['English', 'Appearance', 'Settings'], ['Español', 'Apariencia', 'Ajustes']]) {
      await pick.selectOption({ label: name });
      await p.page.getByRole('heading', { name: title, exact: true }).waitFor();
      assert.equal(await p.page.locator('dialog h1').first().textContent(), sheet);
    }
    assert.match(await p.page.locator('#home .date').textContent(), / de /);
    assert.deepEqual(p.problems, []);
  } finally { await p.close(); }
});

// ── On an iPad, and other wide screens ──

const ipad = { width: 1180, height: 820, boot: { system: 'ipados', device: 'iPad', engine: '26.1', isDefault: true } };
const strip = (p) => p.page.locator('.strip');

test('with room for them, tabs go along the top', async () => {
  const p = await phone({ ...ipad, kept: { ...known } });
  try {
    await p.say('insets', { top: 24, bottom: 20, left: 0, right: 0, keys: false });
    await until(() => p.last('layout').top > 90 && p.last('layout').bottom === -20, 'the page starts under the bar and ends at the edge of the glass');
    const open = async (url, title, more) => { await p.say('asked', { text: url }); await p.arrive(url, title, more); };
    await open('https://a.example/', 'First'); await open('https://b.example/', 'Second', { blocked: null, back: true });
    assert.deepEqual(await strip(p).locator('.go > :last-child').allInnerTexts(), ['First', 'Second']);
    assert.equal(await strip(p).locator('[aria-current="true"] > :last-child').innerText(), 'Second');
    await p.page.getByRole('button', { name: 'This site: Shields on' }).waitFor();
    await p.press('Back'); assert.equal(p.last('back').id, p.last('open').id);
    await p.press('First'); assert.equal(await strip(p).locator('[aria-current="true"] > :last-child').innerText(), 'First');
    await p.press('Close Second'); await until(async () => (await strip(p).locator('li').count()) === 1);
    await p.press('Undo'); await until(async () => (await strip(p).locator('li').count()) === 2);
    // Many tabs stay in one row, wide enough to press, and the one in use is in view.
    for (let i = 0; i < 14; i++) await p.press('New tab');
    await until(() => strip(p).evaluate((el) => { const li = el.querySelector('[aria-current]').parentElement.getBoundingClientRect(); const box = el.getBoundingClientRect(); return el.scrollWidth > el.clientWidth && li.width >= 130 && li.left >= box.left && li.right <= box.right + 1; }), 'the tab in use to be in view');
    assert.deepEqual(p.problems, []);
  } finally { await p.close(); }
});

test('a keyboard works the tabs', async () => {
  const p = await phone({ ...ipad, kept: { ...known } });
  try {
    await p.say('asked', { text: 'https://a.example/' }); await p.arrive('https://a.example/', 'First', { forward: true });
    await p.say('key', { what: 'new' });
    const field = p.page.locator('form.address input');
    await field.waitFor(); await p.page.keyboard.type('b.example'); await p.page.keyboard.press('Enter'); await p.arrive('https://b.example/', 'Second');
    const now = () => strip(p).locator('[aria-current="true"] > :last-child').innerText();
    assert.equal(await now(), 'Second');
    for (const [what, title] of [['next', 'First'], ['previous', 'Second'], ['tab1', 'First'], ['tab9', 'Second']]) { await p.say('key', { what }); assert.equal(await now(), title, what); }
    await p.say('key', { what: 'find' }); await until(() => p.last('finder')?.id === p.last('open').id, 'the system’s own find bar');
    await p.say('key', { what: 'bookmark' }); await until(() => /b\.example/.test(p.kept.saved ?? ''), 'the bookmark');
    await p.say('key', { what: 'close' }); assert.equal(await now(), 'First');
    await p.say('key', { what: 'forward' }); await until(() => p.last('forward'));
    await p.say('key', { what: 'history' }); await p.page.getByRole('heading', { name: 'Library' }).waitFor();
    await p.say('key', { what: 'address' }); await field.waitFor(); await until(async () => (await p.page.locator('dialog[open]').count()) === 1, 'one panel at a time');
    assert.deepEqual(p.problems, []);
  } finally { await p.close(); }
});

test('on an iPad every screen passes the accessibility rules, and says iPad', async () => {
  await Promise.all([[false, 'en-US'], [true, 'en-US'], [false, 'es-MX'], [false, 'hi-IN']].map(async ([dark, locale]) => {
    const p = await phone({ ...ipad, dark, locale, answers: { confirm: () => true }, kept: { ...known } });
    const words = locale === 'en-US' ? {} : JSON.parse(fs.readFileSync(new URL(`../src/shared/lang/${locale.slice(0, 2)}.json`, import.meta.url)));
    const say = (x) => words[x] ?? x;
    const wrong = new Set();
    const look = async (where) => {
      await audit(p, `iPad ${locale} ${dark ? 'dark' : 'light'}, ${where}`);
      const text = await p.page.evaluate(() => document.body.innerText);
      for (const x of text.split('\n')) if (/\bphone\b|\bteléfono\b|(?<![\u0900-\u097F])फ़ोन(?![\u0900-\u097F])|Android|Chromium/.test(x)) wrong.add(`${where}: ${x}`);
    };
    try {
      await look('Home');
      await p.say('asked', { text: 'https://a.example/' }); await p.arrive('https://a.example/', 'First', { blocked: null });
      await p.page.locator('.shield').click(); await look('a site'); await p.say('back'); await p.page.waitForTimeout(60);
      await p.press(say('Menu')); await look('the menu'); await p.press(say('Settings')); await look('Settings');
      for (const s of ['Appearance', 'Shields', 'Privacy', 'About', 'Sync']) { await p.page.locator('dialog').last().getByRole('button', { name: say(s) }).first().click(); await look(s); await p.say('back'); await p.page.waitForTimeout(80); }
      await p.say('back');
      p.say('ask', { key: 'd', id: p.last('open').id, what: 'download', host: 'x.example', name: 'tide.pdf', size: 2e6 }); await p.page.locator('dialog[open]').waitFor(); await look('a download'); await p.say('back');
      await p.say('lost', { id: p.last('open').id, crashed: false }); await look('no memory');
      assert.deepEqual([...wrong], []);
      assert.deepEqual(p.problems, []);
    } finally { await p.close(); }
  }));
});

test('newer block lists are made ready for Apple’s page engine', async () => {
  const list = '||ads.test^\nexample.com##.promo\nexample.com##+js(set, a, 1)\n';
  const got = {};
  const p = await phone({ ...ipad, kept: { ...known }, answers: { rules: (m) => { got[m.name] = JSON.parse(m.text); return null; }, rulesDone: () => null } });
  try {
    const real = globalThis.fetch;
    globalThis.fetch = async (url, o) => (String(url).startsWith('https://raw.githubusercontent.com/') ? new Response(list) : real(url, o));
    try { await p.say('lists'); await until(() => p.last('rulesDone'), 'the lists'); } finally { globalThis.fetch = real; }
    assert.ok(p.last('rulesDone').lists.includes('ads-block') && got['ads-block'].some((r) => /ads/.test(r.trigger['url-filter'])));
    assert.deepEqual([...new Set(got.scripts.on['example.com'])], ['set, a, 1']);
  } finally { await p.close(); }
});

test('the iPhone and iPad code serves the interface under the same rules as Android', () => {
  const rules = (file) => /(?:FACE_RULES|faceRules) = "([^"]+)"/.exec(fs.readFileSync(new URL(file, import.meta.url), 'utf8'))[1];
  assert.equal(rules('../ios/Yggdrasil/Files.swift'), rules('../android/app/src/main/kotlin/world/terratalesmedia/yggdrasil/Files.kt'));
  assert.ok(fs.readFileSync(new URL('../ios/Yggdrasil/Dangers.swift', import.meta.url), 'utf8').includes(`"${DANGERS_URL}"`));
});
