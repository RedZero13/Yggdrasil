import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { launch, serve, until, wait } from './harness.js';
import { hostsIn, listed, pack } from '../src/shared/dangers.js';

let net; let k;
const hits = (host) => net.seen.filter((r) => r.host === host).length;
const stopped = () => until(async () => (await k.current()).error?.kind === 'danger', 'the warning');
before(async () => {
  net = await serve({
    'fine.test/': '<title>fine</title><a id="link" href="http://login.bank-phish.test/x">bank</a><script src="http://cdn.bank-phish.test/a.js"></script>',
    'login.bank-phish.test/x': '<title>phish</title>gotcha',
    'cdn.bank-phish.test/a.js': 'window.bad = true',
    'hop.test/': { status: 302, headers: { location: 'http://login.bank-phish.test/x' } },
  });
  k = await launch({ port: net.port });
  await k.main((_e, words) => { globalThis.yggBrowser.dangers.packed = Uint32Array.from(words); globalThis.yggBrowser.dangers.known.clear(); }, [...pack(['bank-phish.test', 'other.test'])]);
});
after(async () => { await k?.close(); await net?.close(); });

test('the list finds what is on it, and nothing else', () => {
  const hosts = hostsIn('! Title\n||a.example^\n||evil.co.uk^\r\n||bad.example^$popup\nexample.org##.ad\n');
  assert.deepEqual(hosts, ['a.example', 'evil.co.uk']);
  const many = Array.from({ length: 50_000 }, (_, i) => `h${i}.example`);
  const packed = pack([...hosts, ...many]);
  assert.equal(listed(packed, 'www.evil.co.uk'), 'evil.co.uk');
  assert.equal(listed(packed, 'EVIL.co.uk.'), 'evil.co.uk');
  for (const h of ['co.uk', 'notevil.co.uk', 'example', 'example.org', 'localhost', '']) assert.equal(listed(packed, h), null, h);
  assert.ok(many.every((h) => listed(packed, h) === h));
  assert.equal(many.filter((h) => listed(packed, `x${h}`)).length, 0);
  assert.equal(listed(new Uint32Array(), 'a.example'), null);
});

test('what comes with Yggdrasil can be read', async () => {
  const size = await k.main(() => { const { dangers } = globalThis.yggBrowser; const mine = dangers.packed; dangers.load(); const n = dangers.packed.length / 2; dangers.packed = mine; dangers.known.clear(); return n; });
  assert.ok(size > 100_000, String(size));
});

test('a dangerous site is stopped before anything is sent, with a way back', async () => {
  await k.go('http://fine.test/');
  assert.equal(await k.page('typeof window.bad'), 'undefined');
  assert.equal(hits('cdn.bank-phish.test'), 0);
  await k.page(`document.querySelector('#link').click(); 1`);
  await stopped();
  await k.ui.getByRole('heading', { name: 'login.bank-phish.test is dangerous' }).waitFor();
  assert.equal(hits('login.bank-phish.test'), 0);
  assert.equal(await k.ui.getByRole('button', { name: 'Open it anyway' }).isVisible(), false, 'going on takes a second step');
  await k.ui.getByRole('button', { name: 'Go back' }).click();
  await until(async () => { const t = await k.current(); return !t.error && t.url === 'http://fine.test/'; }, 'the page before');
  await until(async () => (await k.page('document.title')) === 'fine', 'the page to be drawn again');
});

test('going back at once doesn’t leave an empty page', async () => {
  for (let i = 0; i < 6; i++) {
    await k.main(() => new Promise((done) => { // Back the moment the warning is there, before the stopped page has landed.
      const w = globalThis.yggBrowser.lastWindow; const { warn } = w;
      w.warn = (...a) => { delete w.warn; warn.apply(w, a); w.back().then(() => done(true)); };
      w.current.view.webContents.executeJavaScript('document.querySelector("#link").click(); 1').catch(() => {});
    }));
    await wait(300);
    await until(async () => { const t = await k.current(); return !t.error && !t.loading && t.url === 'http://fine.test/' && (await k.page('document.title')) === 'fine'; }, `the page before, ${i}`);
  }
});

test('a redirect to one is stopped too, and it can be opened on purpose', async () => {
  await k.call('go', 'http://hop.test/');
  await stopped();
  assert.equal(hits('login.bank-phish.test'), 0);
  await k.ui.getByText('Why am I seeing this?').click();
  await k.ui.getByRole('button', { name: 'Open it anyway' }).click();
  await until(async () => (await k.current()).title === 'phish');
});

test('downloads from one don’t start, and the warning can be turned off', async () => {
  await k.main(() => globalThis.yggBrowser.dangers.trusted.clear());
  await k.main(() => globalThis.yggBrowser.lastWindow.current.view.webContents.downloadURL('http://cdn.bank-phish.test/a.js'));
  await wait(400);
  assert.equal((await k.main(() => globalThis.yggBrowser.downloads.list().length)), 0);
  await k.call('set', 'shields.danger', false);
  await k.go('http://login.bank-phish.test/x');
  assert.equal((await k.current()).title, 'phish');
  await k.call('set', 'shields.danger', true);
});

test('a fresh list replaces the old one, and a broken one doesn’t', async () => {
  const run = (body) => k.main(async (_e, text) => { try { await globalThis.yggBrowser.dangers.refresh(async () => new Response(text), { force: true }); return 'ok'; } catch (err) { return err.message; } }, body);
  assert.match(await run('||one.example^'), /short/);
  assert.equal(await run(Array.from({ length: 60_000 }, (_, i) => `||n${i}.example^`).join('\n')), 'ok');
  assert.equal(await k.main(() => globalThis.yggBrowser.dangers.check('https://www.n59999.example/')), 'n59999.example');
  assert.ok(fs.statSync(path.join(k.profile, 'yggdrasil/filters/dangers.bin')).size > 100_000);
});

test('the interface had no errors', () => assert.deepEqual(k.problems, []));
