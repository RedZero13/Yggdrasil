// Several tabs chosen at once, and what can be done with them.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { launch, serve, until } from './harness.js';

let k; let net;
before(async () => {
  net = await serve(Object.fromEntries(['/1', '/2', '/3', '/4', '/5', '/6'].map((p) => [p, `<title>Page ${p.slice(1)}</title><p>${p}</p>`])));
  k = await launch({ port: net.port, settings: { 'shields.https': false } });
  await k.main(({ Menu }) => { const real = Menu.buildFromTemplate; Menu.buildFromTemplate = (t) => { globalThis.menu = t; const m = real.call(Menu, t); m.popup = () => {}; return m; }; });
  await k.go('http://a.test/1');
  await k.main(() => { const w = globalThis.yggBrowser.lastWindow; for (let i = 2; i < 7; i++) w.open({ url: `http://a.test/${i}`, background: true, after: w.tabs.at(-1).id }); });
  await until(async () => (await k.state()).tabs.every((t) => /^Page \d$/.test(t.title)), 'the pages');
});
after(async () => { await k?.close(); await net?.close(); });
const tab = (n) => k.ui.locator('#side .tab .body', { hasText: `Page ${n}` });
const names = async (ids) => { const s = await k.state(); return (ids ?? s.picked).map((id) => s.tabs.find((t) => t.id === id)?.title.slice(5)).join(''); };
const order = () => k.main(() => globalThis.yggBrowser.lastWindow.tabs.map((t) => t.title.slice(5)).join(''));
const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
const pickAll = async (...n) => { await tab(1).click(); for (const x of n) await tab(x).click({ modifiers: [mod] }); };

test('clicks with Control and Shift choose tabs, and a plain click lets go', async () => {
  await tab(1).click();
  await tab(3).click({ modifiers: [mod] });
  await until(async () => (await names()) === '13', 'two chosen');
  assert.equal((await k.current()).title, 'Page 1'); // The page in view stays.
  await k.ui.getByText('2 tabs selected').waitFor();
  assert.equal(await tab(3).getAttribute('aria-pressed'), 'true');
  await tab(3).click({ modifiers: [mod] });
  await until(async () => (await names()) === '', 'one is no selection');
  await tab(4).click({ modifiers: ['Shift'] });
  await until(async () => (await names()) === '1234', 'a range');
  await tab(2).click();
  await until(async () => (await names()) === '' && (await k.current()).title === 'Page 2');
  await until(async () => (await tab(2).getAttribute('aria-pressed')) === null);
});

test('the keyboard does the same, and Escape lets go', async () => {
  await tab(2).click();
  await k.ui.locator('#side .tab.active', { hasText: 'Page 2' }).waitFor();
  await tab(5).focus();
  await k.ui.keyboard.press(`${mod}+Enter`);
  await until(async () => (await names()) === '25');
  await tab(6).focus();
  await k.ui.keyboard.press('Shift+Enter');
  await until(async () => (await names()) === '56', 'counted from the last one');
  await k.ui.locator('#side .tab .body[aria-pressed="true"]', { hasText: 'Page 6' }).waitFor(); // Until the window shows it, Escape has nothing to let go.
  await k.ui.keyboard.press('Escape');
  await until(async () => (await names()) === '');
  await k.call('command', 'tab.all');
  await until(async () => (await names()) === '123456');
  await k.call('pick', []);
});

test('the menu works on all of them, and only when opened on one of them', async () => {
  await pickAll(3, 5);
  await until(async () => (await names()) === '135');
  await tab(3).click({ button: 'right' });
  await until(() => k.main(() => globalThis.menu?.[0]?.label === '3 tabs'), 'their menu');
  await k.main(() => globalThis.menu.find((i) => i.label === 'Mute').click());
  assert.deepEqual((await k.state()).tabs.map((t) => t.muted), [true, false, true, false, true, false]);
  await k.main(() => globalThis.menu.find((i) => i.label === 'Copy addresses').click());
  assert.equal(await k.main(({ clipboard }) => clipboard.readText()), 'http://a.test/1\nhttp://a.test/3\nhttp://a.test/5');
  await pickAll(3);
  await tab(6).click({ button: 'right' });
  await until(() => k.main(() => globalThis.menu[0].label === 'Pin'), 'the menu of one');
  assert.equal(await names(), '');
});

test('dragging one brings the rest along', async () => {
  await pickAll(2);
  await until(async () => (await names()) === '12');
  await tab(1).dragTo(tab(5));
  await until(async () => (await order()) === '341256', 'the new order');
});

test('they group, move to a window and close together', async () => {
  await pickAll(3, 4);
  await k.ui.getByRole('button', { name: 'Group the selected tabs' }).click();
  await until(async () => (await k.state()).tabs.filter((t) => t.group).length === 3, 'the group');
  await k.ui.keyboard.press('Escape');
  await tab(2).click(); await tab(5).click({ modifiers: [mod] });
  await until(async () => (await names()) === '25');
  await tab(5).click({ button: 'right' });
  await until(() => k.main(() => globalThis.menu[0].label === '2 tabs'));
  await k.main(() => { globalThis.first = globalThis.yggBrowser.lastWindow; globalThis.menu.find((i) => i.label === 'Move to new window').click(); });
  await until(() => k.main(() => [...globalThis.yggBrowser.windows].map((w) => w.tabs.map((t) => t.title.slice(5)).sort().join('')).sort().join() === '1346,25'), 'two windows');
  await k.main(() => { const w = globalThis.first; globalThis.yggBrowser.lastWindow = w; w.pick(w.tabs.filter((t) => /[34]/.test(t.title)).map((t) => t.id)); globalThis.yggBrowser.commands.run('tab.close', w); });
  await until(() => k.main(() => globalThis.first.tabs.map((t) => t.title.slice(5)).sort().join('') === '16'), 'closed');
  assert.deepEqual(k.problems, []);
});
