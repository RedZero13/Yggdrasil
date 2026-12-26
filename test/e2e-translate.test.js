import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { launch, serve, until, wait } from './harness.js';

const FR = 'Le gouvernement a annoncé jeudi de nouvelles mesures pour soutenir les agriculteurs, après des semaines de manifestations dans tout le pays.';
let net; let k;
const page = (body) => `<!doctype html><html lang="en"><title>Le journal du matin</title>${body}</html>`;
before(async () => {
  net = await serve({
    'paper.test/': page(`<p id="a">${FR}</p><p id="b">Voir <a id="link" href="/two">la suite</a> du <em id="em">journal</em> et <button id="btn">x</button> <code id="code">le code</code></p>
      <ul><li id="li">Un élément <ul><li id="sub">Un autre élément</li></ul></li></ul><input id="in" placeholder="Rechercher"><p translate="no" id="keep">Ne pas toucher</p><p id="far" style="margin-top:9000px">Très loin en bas</p>
      <script>link.onclick = () => { window.clicked = 1; return false; };</script>`),
    'paper.test/two': page(`<p id="a">${FR}</p>`),
    'english.test/': page('<p id="a">The government announced new measures on Thursday to support farmers after weeks of protests that spread across the country.</p>'),
  });
  k = await launch({ port: net.port, settings: { 'shields.https': false, 'translate.to': 'en' } });
  // The engine has its own check in scripts/translate-check.mjs. Here a stand-in shouts, and turns the order of tags around as another grammar would.
  await k.main(() => {
    const t = globalThis.yggBrowser.translate;
    t.asked = [];
    t.download = () => { throw new Error('nothing should be fetched'); };
    t.fetch = async () => {};
    t.translate = async (_route, texts) => { t.asked.push(...texts); return texts.map((x) => x.split(/(<b .*?<\/b>)/).map((p) => p.replace(/(^|>)([^<]+)/g, (_m, a, s) => a + s.toUpperCase())).join('').replace(/(<b id="?1"?>.*?<\/b>)(.*?)(<b id="?2"?>.*?<\/b>)/, '$3$2$1')); };
  });
});
after(async () => { await k?.close(); await net?.close(); });
const text = (id) => k.page(`document.getElementById('${id}').textContent`);
const offer = () => k.ui.getByRole('button', { name: 'Translate this page' });

test('a page in another language gets an offer, and nothing happens until it’s taken', async () => {
  await k.go('http://english.test/');
  await wait(400);
  assert.equal(await offer().count(), 0);
  await k.go('http://paper.test/');
  await offer().waitFor();
  assert.deepEqual(await k.main(() => globalThis.yggBrowser.translate.asked), []);
  await offer().click();
  const box = k.ui.getByRole('dialog', { name: 'Translate this page' });
  await box.getByText(/isn’t sent anywhere.*French is downloaded first, \d+ MB, once/).waitFor();
  assert.equal(await box.getByLabel('From').inputValue(), 'fr');
  await box.getByRole('button', { name: 'Translate', exact: true }).click();
  await until(async () => (await text('a')) === FR.toUpperCase());
});

test('links, buttons and code survive, in the new order', async () => {
  await until(async () => (await text('b')).startsWith('VOIR JOURNAL'));
  assert.equal(await text('b'), 'VOIR JOURNAL DU LA SUITE ET X le code');
  await k.page(`document.getElementById('link').click(); 1`);
  assert.equal(await k.page('window.clicked'), 1, 'the same link, with what the page attached to it');
  assert.equal(await text('sub'), 'UN AUTRE ÉLÉMENT');
  assert.deepEqual([await text('keep'), await k.page(`document.getElementById('in').placeholder`), await k.page('document.title'), await k.page('document.documentElement.lang')], ['Ne pas toucher', 'RECHERCHER', 'LE JOURNAL DU MATIN', 'en']);
});

test('what’s far down waits until it’s near, and new words are translated as they come', async () => {
  assert.equal(await text('far'), 'Très loin en bas');
  await k.page(`document.getElementById('far').scrollIntoView(); 1`);
  await until(async () => (await text('far')) === 'TRÈS LOIN EN BAS');
  await k.page(`{ const p = document.createElement('p'); p.id = 'new'; p.textContent = 'Un nouveau paragraphe'; document.getElementById('far').after(p); document.getElementById('far').textContent = 'Autre chose'; } 1`);
  await until(async () => (await text('new')) === 'UN NOUVEAU PARAGRAPHE' && (await text('far')) === 'AUTRE CHOSE');
  const n = await k.main(() => globalThis.yggBrowser.translate.asked.length);
  await wait(500);
  assert.equal(await k.main(() => globalThis.yggBrowser.translate.asked.length), n, 'it doesn’t translate its own words');
});

test('the original comes back whole', async () => {
  await k.ui.getByRole('button', { name: 'Translated. Show options' }).click();
  await k.ui.getByRole('button', { name: 'Show original' }).click();
  await until(async () => (await text('a')) === FR);
  assert.equal(await text('b'), 'Voir la suite du journal et x le code');
  assert.equal(await text('li'), 'Un élément Un autre élément');
  assert.deepEqual([await k.page(`document.getElementById('in').placeholder`), await k.page('document.title'), await k.page('document.documentElement.lang')], ['Rechercher', 'Le journal du matin', 'en']);
});

test('the next page of the site follows, and always and never are kept', async () => {
  await k.page('scrollTo(0, 0); 1');
  await k.call('translate', 'fr', 'en');
  await until(async () => (await text('a')) === FR.toUpperCase());
  await k.go('http://paper.test/two');
  await until(async () => (await text('a')) === FR.toUpperCase(), 'the next page');
  await k.go('http://english.test/');
  await k.call('rememberLanguage', 'fr', 'always');
  await k.go('http://paper.test/two');
  await until(async () => (await text('a')) === FR.toUpperCase(), 'French, always');
  await k.go('http://english.test/');
  await k.call('rememberLanguage', 'fr', 'never');
  await k.go('http://paper.test/two');
  await until(async () => (await k.current()).translate === null && !(await k.current()).loading);
  await wait(400);
  assert.equal(await offer().count(), 0);
  assert.equal(await text('a'), FR);
});

test('it can be turned off', async () => {
  await k.call('rememberLanguage', 'fr', '');
  await offer().waitFor();
  await k.call('set', 'translate.on', false);
  await offer().waitFor({ state: 'detached' }).catch(() => offer().waitFor({ state: 'hidden' }));
  assert.equal(await k.call('translateOptions'), null);
  assert.deepEqual(k.problems, []);
});
