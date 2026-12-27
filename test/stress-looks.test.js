// How every page looks: contrast, readable sizes, nothing cut off or on top of anything else, in light and dark, wide and
// narrow, with names of one letter, of a whole line, in one piece, and in other scripts. LOOKS=folder keeps a picture of each.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { launch, serve, wait } from './harness.js';
import { phone } from './fake-phone.js';
import { AXE, NAMES, look, rules } from './looks.js';

const now = Date.now(); const HOUR = 3_600_000;
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-');
const each = (make) => NAMES.map((name, i) => make(name, i));
const saved = {
  bookmarks: [...each((t, i) => ({ id: `b${i}`, url: `https://b${i}.example/`, title: t, at: now, home: true })), ...each((t, i) => ({ id: `f${i}`, url: `https://f${i}.example/${t.slice(0, 30)}`, title: t, folder: t, at: now }))],
  later: each((t, i) => ({ id: `l${i}`, url: `https://l${i}.example/`, title: t, at: now })), note: NAMES.join('\n'),
  tasks: each((t, i) => ({ id: `t${i}`, text: t, done: i % 4 === 3, due: i % 2 ? now + i * HOUR : null })),
  collections: each((t, i) => ({ id: `c${i}`, name: t, note: t, changed: now - i, items: each((x, n) => ({ id: `i${n}`, url: `https://i${n}.example/`, title: x, note: x, at: now })) })),
};
const history = Object.fromEntries(each((t, i) => [`https://h${i}.example/${'long-path/'.repeat(i)}`, { t, n: 3, at: now - i * HOUR, last: now - i * HOUR }]));
/** Looks at what is on the screen, and says everything that's wrong with it. */
async function judge(page, where, faults) {
  await wait(120); // Panels begin to fade in a moment after they open.
  await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getTiming().iterations !== Infinity).map((a) => Promise.race([a.finished.catch(() => {}), new Promise((r) => { setTimeout(r, 600); })]))));
  if (!await page.evaluate(() => !!globalThis.axe)) await page.evaluate(AXE);
  for (const f of [...await page.evaluate(look), ...await page.evaluate(rules)]) faults.push(`${where}: ${f}`);
  if (process.env.LOOKS) { fs.mkdirSync(process.env.LOOKS, { recursive: true }); await page.screenshot({ path: path.join(process.env.LOOKS, `${slug(where)}.png`) }).catch(() => {}); }
}
const none = (faults) => assert.equal(faults.length, 0, `${faults.length} things to put right:\n${faults.slice(0, 80).join('\n')}`);

describe('on a computer', () => {
  let k; let net;
  before(async () => {
    const pages = Object.fromEntries(each((t, i) => [`/p${i}`, `<meta charset=utf-8><title>${t}</title><h1>${t}</h1>`]));
    net = await serve({ '/': '<title>Page</title><h1>Page</h1>', ...Object.fromEntries(Object.entries(pages).map(([p, body]) => [p, { headers: { 'content-type': 'text/html; charset=utf-8' }, body }])) });
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'ygg-looks-')); const dir = path.join(profile, 'yggdrasil'); fs.mkdirSync(dir, { recursive: true });
    const put = (f, d) => fs.writeFileSync(path.join(dir, `${f}.json`), JSON.stringify(d));
    put('saved', saved); put('history', history);
    put('downloads', each((t, i) => ({ id: `d${i}`, name: t.slice(0, 200), url: 'https://f.example/', path: `/tmp/none/${i}`, state: ['completed', 'interrupted', 'cancelled'][i % 3], at: now, size: 1000 * 10 ** i, got: 10 })));
    put('session', { spaces: [{ id: 'main', name: 'Personal', hue: null, isolated: false }, ...each((name, i) => ({ id: `s${i}`, name, hue: i * 30, isolated: false }))], windows: [] });
    put('watch', { items: each((t, i) => ({ id: `u${i}`, kind: 'page', url: `https://w${i}.example/`, title: t, site: t, text: t, summary: t, lines: [t, t], at: now, read: i % 2 === 0 })), pages: each((t, i) => ({ id: `w${i}`, url: `https://w${i}.example/`, title: t, every: 60, next: now + 1e9, lines: [] })), feeds: each((t, i) => ({ id: `r${i}`, url: `https://r${i}.example/feed`, site: `https://r${i}.example/`, title: t, seen: [], next: now + 1e9 })) });
    put('settings', { 'shields.https': false, 'tabs.marks': true, 'home.modules': ['launch', 'updates', 'tasks', 'later', 'note', 'focus', 'clocks', 'shields', 'open', 'recent', 'calendar', 'collections'].map((id, i) => ({ id, wide: i === 2 })) });
    k = await launch({ profile, port: net.port });
    await k.main(async (_e, names) => {
      const b = globalThis.yggBrowser; const w = b.lastWindow; w.groups.push(...names.map((name, i) => ({ id: `g${i}`, name, hue: i * 30, folded: i > 3, spaceId: w.spaceId })));
      names.forEach((_, i) => { w.open({ url: `http://a.test/p${i}`, background: true, group: i < 4 ? `g${i}` : undefined }); });
    }, NAMES);
    await k.call('command', 'open.notes');
    if (await k.ui.getByLabel('New password').isVisible().catch(() => false) || await k.main(() => !globalThis.yggBrowser.notes.vault.isOpen)) { await k.ui.getByLabel('New password').fill('tide and time'); await k.ui.getByLabel('Repeat it').fill('tide and time'); await k.ui.getByRole('button', { name: 'Set password' }).click(); await wait(1500); }
    await k.main(async (_e, names) => { const { notes } = globalThis.yggBrowser; for (const kind of ['note', 'memo', 'journal']) for (const [i, n] of names.entries()) await notes.save({ kind, title: n, text: n, ...(kind === 'journal' && { day: `2026-12-${10 + i}` }) }); }, NAMES);
    await wait(1500);
  });
  after(async () => { await k?.close(); await net?.close(); });
  const command = (id) => () => k.call('command', id);
  const SCREENS = {
    page: async () => { await k.main(() => { const w = globalThis.yggBrowser.lastWindow; w.activate(w.tabs.find((t) => t.url?.endsWith('/p2')).id); }); },
    home: command('tab.new'), menu: command('bar.menu'), bar: async () => { await k.call('command', 'bar.open'); await k.ui.keyboard.type('exam'); await wait(400); }, updates: command('open.updates'), manager: command('open.manager'),
    bookmarks: command('open.bookmarks'), history: command('open.history'), later: command('open.later'), downloads: command('open.downloads'), passwords: command('open.passwords'), forms: command('open.forms'), webapps: command('open.webapps'), devices: command('open.devices'),
    collections: async () => { await k.call('command', 'open.collections'); const f = k.ui.locator('.collection .folder').nth(2); if (await f.getAttribute('aria-expanded') === 'false') await f.evaluate((e) => e.click()); },
    notes: command('open.notes'), memos: command('open.memos'), journal: command('open.journal'), worlds: () => k.ui.locator('.space').first().evaluate((e) => e.click()), 'new world': command('space.new'), 'every tab': command('tab.all'), import: command('open.import'),
  };
  for (const [theme, width] of [['light', 1360], ['dark', 1360], ['light', 760]]) test(`every page, ${theme}, ${width} wide`, async () => {
    const faults = [];
    await k.main((_e, w) => { globalThis.yggBrowser.lastWindow.win.setContentSize(w, 860); }, width); await k.call('set', 'look.theme', theme); await wait(500);
    for (const [name, go] of Object.entries(SCREENS)) { await go(); await wait(350); await judge(k.ui, `${theme} ${width} ${name}`, faults); await k.ui.keyboard.press('Escape'); }
    await k.call('command', 'open.settings'); await wait(300);
    const parts = await k.ui.locator('.settings nav button').count();
    for (let i = 0; i < parts; i++) { const b = k.ui.locator('.settings nav button').nth(i); const name = (await b.innerText()).trim(); await b.evaluate((e) => e.click()); await wait(200); await judge(k.ui, `${theme} ${width} settings ${name}`, faults); }
    none(faults);
  });
  test('the names that stand alone: a world, with tabs along the side and along the top', async () => {
    const faults = [];
    await k.main(() => { globalThis.yggBrowser.lastWindow.win.setContentSize(1100, 760); });
    for (const where of ['left', 'top']) {
      await k.call('set', 'tabs.position', where).catch(() => {});
      for (let i = 0; i < NAMES.length; i++) { await k.main((_e, id) => { const w = globalThis.yggBrowser.lastWindow; w.setSpace(id); }, `s${i}`); await wait(150); await judge(k.ui, `world ${i}, tabs at the ${where}`, faults); }
    }
    none(faults); assert.deepEqual(k.problems, []);
  });
});

describe('on a phone and a tablet', () => {
  for (const [name, how] of Object.entries({ 'light phone': { width: 360, height: 740 }, 'dark phone': { width: 412, height: 892, dark: true }, 'large text on a small phone': { width: 320, height: 640, big: true }, 'light tablet': { width: 1032, height: 1376, boot: { system: 'ipados', device: 'iPad' } }, 'dark tablet': { width: 1376, height: 1032, dark: true, boot: { system: 'ipados', device: 'iPad' } } })) {
    test(name, async () => {
      const tabs = each((t, i) => ({ id: `t${i}`, url: `https://t${i}.example/`, title: t, at: now - i }));
      const k = await phone({ ...how, kept: { own: '{"welcomed":true}', saved: JSON.stringify(saved), history: JSON.stringify(history), tabs: JSON.stringify({ tabs, current: 't2' }), settings: JSON.stringify({ 'home.widgets': ['tasks', 'calendar', 'later', 'note', 'waiting'] }) } });
      const faults = []; const at = (s) => judge(k.page, `${name} ${s}`, faults); const back = async () => { await k.say('back'); await wait(80); };
      try {
        if (how.big) await k.page.evaluate(() => { document.documentElement.style.fontSize = '26px'; });
        await at('page'); await k.press(/^Home/).catch(() => {}); await wait(200); await at('home');
        await k.press('Widgets'); await at('widgets'); await back();
        await k.press('Search or enter address'); await k.page.keyboard.type('exam'); await wait(200); await at('address'); await back();
        await k.press('Menu'); await at('menu'); await k.press('Bookmarks, later and history');
        for (const v of ['Bookmarks', 'Collections', 'Later', 'History']) { await k.page.locator('dialog').getByRole('button', { name: v, exact: true }).click(); await at(v); }
        await back(); await k.press(/^Tabs/); await at('tabs'); await back();
        await k.press('Menu'); await k.press('Settings'); await at('settings');
        for (const s of ['Appearance', 'Search', 'Shields', 'Privacy', 'Reading mode', 'About']) { await k.press(s); await at(s); await back(); }
        await k.press(/^Sync/); await at('sync'); assert.deepEqual(k.problems, []);
      } finally { await k.close(); }
      none(faults);
    });
  }
});
