// The phone's interface, with damaged storage, years of use, a flood of messages from the system, and random touches everywhere.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { phone as start } from './fake-phone.js';

let seed = Number(process.env.SEED ?? 4);
const random = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const pick = (list) => list[Math.floor(random() * list.length)];
let open = [];
const phone = async (o) => { const k = await start(o); open.push(k); return k; };
afterEach(async () => { for (const k of open) await k.close(); open = []; });
const own = '{"welcomed":true}';
const NAMES = ['saved', 'settings', 'history', 'tabs', 'sites', 'own', 'notes', 'sync'];

test('damaged, wrong and missing files never keep the app from opening', async () => {
  const bad = ['', '{"a', 'null', '[]', '7', '"x"', '{"bookmarks":7,"later":{"a":1},"tasks":[null],"tabs":[null,{}],"current":4,"off":null,"icons":[1],"note":5,"look.theme":9,"locked":7,"pages":null,"visits":3}', `{"tabs":[{"id":"a","url":"javascript:alert(1)"},{"id":"a","url":5},{}],"current":"zz","bookmarks":[{}, {"url":4}],"later":[{}],"tasks":[{}],"off":[null]}`];
  for (const text of bad) {
    const k = await phone({ kept: Object.fromEntries(NAMES.map((n) => [n, n === 'own' && !text.includes('tabs') ? own : text])) }).catch((err) => { throw new Error(`${text}: ${err.message}`); });
    await k.page.waitForTimeout(150); assert.deepEqual(k.problems, [], text); await k.close();
  }
});

test('what was kept comes back after a restart: the tab in front, bookmarks, a note', async () => {
  const kept = { own, saved: JSON.stringify({ bookmarks: [{ id: 'b', url: 'https://b.example/', title: 'Kept page', at: 1 }], tasks: [{ id: 't', text: 'Kept task', done: false }], note: 'Kept note' }),
    tabs: JSON.stringify({ tabs: [{ id: 'a', url: 'https://a.example/', title: 'A', at: 1 }, { id: 'z', url: 'https://z.example/', title: 'Z', at: 2 }], current: 'z' }) };
  for (let i = 0; i < 3; i++) { // Each start is given what the one before it wrote down.
    const k = await phone({ kept }); await k.page.waitForTimeout(800); assert.equal(k.last('show')?.url, 'https://z.example/', `start ${i + 1}: the tab before is in front`); assert.deepEqual(k.problems, []); Object.assign(kept, k.kept); await k.close();
    const { bookmarks, tasks, note } = JSON.parse(kept.saved); assert.deepEqual([bookmarks[0]?.title, tasks[0]?.text, note, JSON.parse(kept.tabs).tabs.length], ['Kept page', 'Kept task', 'Kept note', 2], `start ${i + 1}`);
  }
});

test('years of use, and hundreds of tabs', async () => {
  const at = Date.now(); const many = (n, f) => Array.from({ length: n }, (_, i) => f(i)); const item = (i) => ({ id: `i${i}`, url: `https://s${i}.example/a`, title: `Page ${i}`, at: at - i * 60_000, home: false });
  const kept = { own, saved: JSON.stringify({ bookmarks: many(4000, item), later: many(1500, item), tasks: many(500, (i) => ({ id: `t${i}`, text: `Task ${i}`, done: !!(i % 2) })), note: 'x'.repeat(50_000) }), tabs: JSON.stringify({ tabs: many(500, (i) => ({ id: `t${i}`, url: `https://t${i}.example/`, title: `Tab ${i}` })), current: 't250' }), history: JSON.stringify(Object.fromEntries(many(20_000, (i) => [`https://h${i}.example/`, { t: `Story ${i}`, n: 2, at: at - i * 60_000 }]))) };
  let from = Date.now(); const k = await phone({ kept }); console.log(`opens in ${Date.now() - from} ms`); assert.ok(Date.now() - from < 6000);
  for (const [name, role] of [[/^Tabs/, 'button'], ['Menu', 'button']]) { from = Date.now(); await k.press(name, role); await k.page.locator('dialog[open]').waitFor(); await k.page.evaluate(() => new Promise((r) => { requestAnimationFrame(() => setTimeout(r)); })); const took = Date.now() - from; console.log(`${name}: ${took} ms`); assert.ok(took < 1500, `${name}: ${took} ms`); await k.say('back'); await k.page.waitForTimeout(300); }
  await k.press('Menu'); await k.press(/^Bookmarks/); await k.page.waitForTimeout(500); const rows = () => k.page.locator('dialog[open] .items > :not(h2, .empty)').count();
  for (const name of ['History', 'Later', 'Bookmarks']) { from = Date.now(); await k.press(name); await k.page.evaluate(() => new Promise((r) => { requestAnimationFrame(() => setTimeout(r)); })); const took = Date.now() - from; console.log(`${name}: ${took} ms, ${await rows()} rows`); assert.ok(took < 900, `${name}: ${took} ms`); }
  const before = await rows(); for (let i = 0; i < 5; i++) { await k.page.locator('dialog[open] .items > :last-child').scrollIntoViewIfNeeded(); await k.page.waitForTimeout(120); }
  assert.ok(await rows() > before + 400, 'more come while scrolling'); await k.say('back'); await k.page.waitForTimeout(200);
  assert.deepEqual(k.problems, []); await k.close();
});

test('a flood of messages from the system, some of them senseless', async () => {
  const k = await phone({ kept: { own } }); const id = await k.page.evaluate(async () => (await import('/phone/tabs.js')).tabs.current);
  const says = ['page', 'arrived', 'failed', 'lost', 'opened', 'closed', 'icon', 'found', 'download', 'long', 'ask', 'insets', 'away', 'back', 'dark', 'share', 'open', 'scroll', 'shot', 'full', 'key', 'http'];
  for (let i = 0; i < 1500; i++) await k.say(pick(says), { id: pick([id, 'nobody', `n${i}`]), from: pick([id, 'x']), url: pick(['https://a.example/', 'about:blank', 'not an address', 'https://\u202e.example/%00']), title: pick(['', 'x'.repeat(5000), '<b>hi</b>']), progress: pick([0, 50, 100, -4]), why: pick(['', 'offline', 'odd']), top: 10, bottom: 10, left: 0, right: 0, keys: random() < 0.5, text: '', what: 'location' });
  await k.page.waitForTimeout(300); assert.deepEqual([...new Set(k.problems)], []); assert.equal(await k.page.evaluate(() => document.querySelectorAll('b').length), 0);
  await k.close();
});

for (const [n, size] of [[412, 892], [320, 480], [892, 412], [1180, 820]].entries()) {
  test(`random touches, ${size.join(' by ')}`, async () => {
    const k = await phone({ kept: { own }, width: size[0], height: size[1], boot: n === 3 ? { system: 'ipados' } : {} });
    for (let i = 0; i < 350; i++) {
      const r = random();
      if (r < 0.55) await k.page.evaluate((x) => { const top = [...document.querySelectorAll('dialog[open]')].at(-1) ?? document; const all = [...top.querySelectorAll('button, [role=button], input, select, a, summary, textarea')].filter((e) => e.checkVisibility() && !e.disabled); const e = all[Math.floor(x.r * all.length)]; if (!e || e.type === 'file') return; e.focus(); if (e.matches('select')) { e.selectedIndex = Math.floor(x.q * e.options.length); e.dispatchEvent(new Event('change', { bubbles: true })); } else if (e.matches('textarea, input:not([type=checkbox], [type=radio], [type=range])')) { e.value = x.text; e.dispatchEvent(new Event('input', { bubbles: true })); if (x.q < 0.4) e.form?.requestSubmit(); else e.dispatchEvent(new Event('change', { bubbles: true })); } else e.click(); }, { r: random(), q: random(), text: pick(['harbour', 'https://a.example/', '', '<img src=x onerror=globalThis.hacked=1>', 'x'.repeat(2000), '12*7', 'ygg-sync:nonsense', '💥\u0000']) });
      else if (r < 0.7) await k.page.touchscreen.tap(random() * size[0], random() * size[1]);
      else if (r < 0.8) await k.say('back');
      else if (r < 0.85) await k.page.setViewportSize(random() < 0.5 ? { width: size[0], height: size[1] } : { width: size[1], height: size[0] });
      else if (r < 0.88) await k.say('away');
      else { const m = k.last('open'); if (m) await k.say(pick(['page', 'arrived', 'failed', 'lost']), { id: m.id, url: m.url, title: pick(['A page', '']), progress: 100, why: 'offline', http: 0 }); }
      if (k.problems.length) break;
    }
    assert.deepEqual([...new Set(k.problems)], [], `after ${JSON.stringify(k.told.slice(-4)).slice(0, 600)}`);
    assert.equal(await k.page.evaluate(() => globalThis.hacked ?? null), null);
    const panels = k.page.locator('dialog[open]'); let presses = 0; await k.page.waitForTimeout(400); // What was asked for last may still be opening.
    for (let quiet = 0; quiet < 3 && presses < 60; presses++) { if (await panels.count()) { quiet = 0; await k.say('back'); } else quiet++; await k.page.waitForTimeout(80); }
    assert.equal(await panels.count(), 0, `every panel closes: ${await panels.last().innerText().catch(() => '')}`);
    await k.page.waitForTimeout(200); if (await k.page.locator('.count').isHidden()) await k.say('back'); // Find in page hides the bar's other buttons.
    await k.page.locator('.count').click(); /* It may be in another language by now. */ await k.page.locator('dialog[open]').waitFor();
    for (const f of Object.values(k.kept)) JSON.parse(f);
    await k.close();
  });
}
