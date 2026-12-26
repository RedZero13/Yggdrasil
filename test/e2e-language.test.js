import assert from 'node:assert/strict';
import fs from 'node:fs';
import { after, before, test } from 'node:test';
import { INTERFACE, datesIn, pickLanguage, translator } from '../src/shared/language.js';
import { sayWhen } from '../src/shared/when.js';
import { launch, serve, until } from './harness.js';

const words = (l) => JSON.parse(fs.readFileSync(new URL(`../src/shared/lang/${l}.json`, import.meta.url)));
const holes = (s) => [...new Set(s.match(/\{\d\}/g) ?? [])].sort().join();

test('every language says everything the others do, and leaves nothing out', () => {
  const all = INTERFACE.slice(1).map(([id]) => words(id));
  const keys = new Set(all.flatMap((w) => Object.keys(w)));
  assert.ok(keys.size > 1100);
  for (const w of all) {
    for (const [k, v] of Object.entries(w)) { assert.ok(v.trim(), k); assert.equal(holes(v), holes(k), k); }
    assert.ok([...keys].filter((k) => !Object.hasOwn(w, k)).length < 30, 'only words that are the same in both');
  }
});

test('what goes in is put in its place, and what isn’t known is left alone', () => {
  const say = translator({ Settings: 'Ajustes', 'Close {0}': 'Cerrar {0}', '{0} tabs': '{0} pestañas', '{0} of {1}': '{1}: {0}', 'Add {0}': 'Añadir {0}' });
  assert.equal(say('Add Chess'), 'Añadir Chess');
  assert.deepEqual([say('Settings'), say(' Settings '), say('Close Settings'), say('3 tabs'), say('1 of 5'), say('My page'), say('42'), say('Close $& (x)')], ['Ajustes', ' Ajustes ', 'Cerrar Ajustes', '3 pestañas', '5: 1', 'My page', '42', 'Cerrar $& (x)']);
  assert.equal(pickLanguage('system', ['fr-FR', 'es-MX', 'en']), 'es');
  assert.equal(pickLanguage('system', ['de']), 'en');
  assert.equal(pickLanguage('hi', ['es']), 'hi');
  assert.deepEqual([say('A tale of two cities'), say('Part 1 of 2')], ['A tale of two cities', 'Part 1 of 2'], 'half a sentence is never translated');
  const soon = (setting, system) => { datesIn(setting, system); return sayWhen(new Date(2026, 0, 8, 15), new Date(2026, 0, 5)); };
  assert.deepEqual([soon('es', ['en-GB']), soon('system', ['es-MX']), soon('system', ['en-US']), soon('en', ['es'])], ['jueves 15:00', 'jueves 15:00', 'Thursday 15:00', 'Thursday 15:00']);
});

let k; let net;
before(async () => { net = await serve({ '/': '<title>Settings</title>A site' }); k = await launch({ port: net.port, settings: { 'look.language': 'es', 'shields.https': false } }); });
after(async () => { await k?.close(); await net?.close(); });

test('the interface speaks it, menus too, and sites keep their own names', async () => {
  await k.go('http://a.test/');
  await k.ui.getByRole('button', { name: 'Nueva pestaña' }).first().waitFor();
  assert.equal(await k.ui.locator('html').getAttribute('lang'), 'es');
  await k.ui.locator('.tab .title', { hasText: 'Settings' }).waitFor(); // The site's title happens to be a word we know.
  const menu = await k.main(({ Menu }) => { const real = Menu.buildFromTemplate; let said; Menu.buildFromTemplate = (x) => { said = x.map((i) => i.label); return { popup() {} }; }; const w = globalThis.yggBrowser.lastWindow; w.tabMenu(w.active); Menu.buildFromTemplate = real; return said; });
  assert.ok(menu.includes('Cerrar') && menu.includes('Duplicar'), menu.join());
  await k.call('command', 'bar.open');
  await k.ui.locator('.commandbar input').fill('ajustes');
  await k.ui.locator('.commandbar li', { hasText: 'Ajustes' }).first().waitFor();
  await k.ui.keyboard.press('Escape');
});

test('it changes at once, there and back', async () => {
  await k.call('command', 'open.settings');
  await k.ui.getByRole('heading', { name: 'Ajustes', exact: true }).waitFor();
  await k.call('set', 'look.language', 'hi');
  await until(async () => (await k.ui.locator('html').getAttribute('lang')) === 'hi', 'Hindi');
  await k.ui.getByRole('heading', { name: 'सेटिंग', exact: true }).waitFor();
  await k.call('set', 'look.language', 'en').catch(() => { /* English is what's written, so the interface opens afresh, perhaps before it's answered. */ });
  await k.ui.getByRole('heading', { name: 'Settings', exact: true }).waitFor({ timeout: 15_000 });
  assert.deepEqual(k.problems, []);
});
