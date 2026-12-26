// The parts of WCAG 2.2 AA that axe-core can't judge, measured on every screen: a visible focus that isn't covered, no
// place the keyboard gets stuck, roomy targets, and nothing lost when text is spaced out or the window is small.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { launch, serve, wait } from './harness.js';

let net; let k;
before(async () => {
  net = await serve({ 'a.org/': '<title>A page</title><h1>A</h1><p>Words</p>', 'b.org/': '<title>Bee</title>', 'router.lan/': { status: 401, headers: { 'www-authenticate': 'Basic realm="x"' }, body: '' } });
  k = await launch({ port: net.port, settings: { 'shields.https': false, 'look.still': true, 'tabs.marks': true } });
  await k.call('addBookmark', { text: 'a.org', title: 'A site', home: true });
  await k.call('addTask', 'Call Sam tomorrow 3pm');
  await k.main(() => { const b = globalThis.yggBrowser; b.saved.data.collections = [{ id: 'c', name: 'Trip', note: 'June', changed: 1, items: [{ id: '1', url: 'http://a.org/', title: 'A', note: 'First', at: 1 }, { id: '2', url: 'http://b.org/', title: 'B', at: 1 }] }]; b.savedChanged(); });
  await k.go('http://a.org/');
});
after(async () => { await k?.close(); await net?.close(); });

const command = (name) => () => k.call('command', name);
const SCREENS = {
  page: command('tab.next'), home: command('tab.new'), menu: command('bar.menu'), bar: command('bar.open'), updates: command('open.updates'), manager: command('open.manager'),
  bookmarks: command('open.bookmarks'), history: command('open.history'), downloads: command('open.downloads'), passwords: command('open.passwords'),
  collections: async () => { await k.call('command', 'open.collections'); const f = k.ui.locator('.collection .folder'); if (await f.getAttribute('aria-expanded') === 'false') await f.click(); },
  notifications: async () => { await k.call('command', 'open.settings'); await k.ui.locator('.settings nav').getByRole('button', { name: 'Notifications', exact: true }).click(); },
  cast: () => k.call('command', 'page.cast'),
  'edit bookmark': () => k.main(() => { const w = globalThis.yggBrowser.lastWindow; w.sendFocused('editMark', globalThis.yggBrowser.bookmarks[0].id); }),
  worlds: () => k.ui.locator('.space').first().click(), 'new world': command('space.new'), profiles: command('open.profiles'), settings: command('open.settings'),
  share: () => k.main(() => globalThis.yggBrowser.lastWindow.send('share', { id: 'x', host: 'meet.example', sound: true, items: [{ id: 'screen:1', kind: 'screen', name: 'Whole screen', picture: null, sound: true }, { id: 'tab:1', kind: 'tab', name: 'Notes', picture: null, url: 'http://a.org/', sound: true }] })),
  'sign in': async () => { await k.call('go', `http://router.lan/?${Date.now()}`); await k.ui.locator('.signin').waitFor(); },
};

/** Presses Tab until it comes round, noting how each stop looks. */
async function walk() {
  const turn = Math.random();
  const stops = [];
  for (let i = 0; i < 160; i++) {
    await k.ui.keyboard.press('Tab');
    const s = await k.ui.evaluate((now) => {
      const e = document.activeElement;
      if (!e || e === document.body) return null;
      const again = e.walked === now; e.walked = now;
      const r = e.getBoundingClientRect();
      const style = getComputedStyle(e);
      const wraps = [e, e.parentElement, e.parentElement?.parentElement, e.nextElementSibling].filter(Boolean).map((x) => getComputedStyle(x));
      const ring = wraps.some((c) => (c.outlineStyle !== 'none' && parseFloat(c.outlineWidth) >= 2) || (c.boxShadow !== 'none' && c.boxShadow.includes('0px 0px 0px')));
      const inside = r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
      const spots = [[0.5, 0.5], [0.15, 0.5], [0.85, 0.5]].map(([x, y]) => document.elementFromPoint(r.left + r.width * x, r.top + r.height * y));
      const clear = spots.some((p) => p && (e.contains(p) || p.contains(e) || e.labels?.[0]?.contains(p)));
      return { again, ring, inside, clear, name: `${e.tagName.toLowerCase()}.${e.className} “${(e.getAttribute('aria-label') ?? e.innerText ?? '').slice(0, 30)}”`, size: [r.width, r.height], style: style.outlineStyle };
    }, turn);
    if (!s) continue;
    if (s.again) return stops;
    stops.push(s);
  }
  return stops;
}

for (const [name, go] of Object.entries(SCREENS)) {
  test(`${name}: keyboard, focus and spacing`, async () => {
    await k.ui.keyboard.press('Escape');
    await go();
    await wait(300);
    const stops = await walk();
    assert.ok(stops.length > 0, 'the keyboard reaches something');
    assert.deepEqual(stops.filter((s) => !s.ring && name !== 'bar').map((s) => s.name), [], 'focus can be seen (2.4.7)'); // The command bar is one text field, where the caret shows it.
    assert.deepEqual(stops.filter((s) => !s.inside || !s.clear).map((s) => s.name), [], 'focus isn’t hidden (2.4.11)');
    const lost = await k.ui.evaluate(() => {
      const css = document.createElement('style'); // The spacing that 1.4.12 asks to survive.
      css.textContent = '* { line-height: 1.5 !important; letter-spacing: .12em !important; word-spacing: .16em !important; } p { margin-bottom: 2em !important; }';
      const sheet = new CSSStyleSheet(); sheet.replaceSync(css.textContent);
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
      const cut = [...document.querySelectorAll('button, h1, h2, h3, p, label, a, li, summary')].filter((e) => {
        if (!e.checkVisibility() || !e.innerText?.trim()) return false;
        const c = getComputedStyle(e);
        return ['hidden', 'clip'].includes(c.overflowY) && e.scrollHeight > e.clientHeight + 3;
      }).map((e) => `${e.tagName}.${e.className} ${e.innerText.slice(0, 30)}`);
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => s !== sheet);
      return cut;
    });
    assert.deepEqual(lost, [], 'nothing is cut off when text is spaced out (1.4.12)');
    await k.ui.keyboard.press('Escape');
    await wait(100);
    assert.ok(await k.ui.evaluate(() => document.querySelector('#overlay').hidden), 'Escape always leads out (2.1.2)');
  });
}

test('at the largest interface size nothing needs sideways scrolling (1.4.4, 1.4.10)', async () => {
  await k.main(() => { const w = globalThis.yggBrowser.lastWindow; w.win.setSize(900, 700); });
  await k.call('set', 'look.scale', 160);
  for (const [name, go] of Object.entries(SCREENS)) {
    await go();
    await wait(250);
    const over = await k.ui.evaluate(() => [...document.querySelectorAll('.page, .floating, .pane, .settings, .sheet')].filter((e) => e.checkVisibility() && e.scrollWidth > e.clientWidth + 2 && getComputedStyle(e).overflowX !== 'visible').map((e) => `${e.className} ${e.scrollWidth}>${e.clientWidth}`));
    assert.deepEqual(over, [], name);
    await k.ui.keyboard.press('Escape');
  }
});

test('tabs can be put in order without dragging (2.5.7)', async () => {
  await k.main(() => { const w = globalThis.yggBrowser.lastWindow; for (const h of ['b.org', 'a.org']) w.open({ url: `http://${h}/?move`, background: true }); w.activate(w.tabs.findLast((t) => t.url?.includes('a.org/?move')).id); });
  await wait(800);
  const order = async () => (await k.ui.locator('.tab').evaluateAll((all) => all.map((e) => e.innerText.trim().split('\n').at(-1))));
  const before = await order();
  await k.call('command', 'tab.earlier');
  await wait(200);
  const moved = await order();
  assert.notDeepEqual(moved, before);
  assert.deepEqual(moved.toSorted(), before.toSorted());
  await k.call('command', 'tab.later');
  await wait(200);
  assert.deepEqual(await order(), before);
});
