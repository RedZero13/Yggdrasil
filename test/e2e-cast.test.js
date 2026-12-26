// Playing on a television. The televisions are stand-ins on this computer: see fake-tv.js.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { launch, serve, until } from './harness.js';
import { announce, tvs } from './fake-tv.js';
import { answers, chromecast, renderer } from '../src/main/cast/find.js';
import { pack, unpack } from '../src/main/cast/google.js';
import { serve as hand, source } from '../src/main/cast/serve.js';

const PAGE = `<title>A film</title><canvas id="c" width="320" height="180"></canvas><video id="v" muted></video><script>
  const g = c.getContext('2d'); setInterval(() => { g.fillStyle = '#' + Math.random().toString(16).slice(2, 8); g.fillRect(0, 0, 320, 180); }, 50);
  window.make = () => new Promise((done) => { const r = new MediaRecorder(c.captureStream(20), { mimeType: 'video/webm' }); const p = []; let size = 0; const from = Date.now(); r.ondataavailable = (e) => { p.push(e.data); size += e.data.size; if (r.state === 'recording' && size > 6000 && Date.now() - from > 1200) r.stop(); }; r.onstop = async () => done(btoa([...new Uint8Array(await new Blob(p).arrayBuffer())].map((x) => String.fromCharCode(x)).join(''))); r.start(200); }); // Until there's something in it: a busy computer takes its time.
</script>`;
let k; let net; let tv;
const routes = { '/': PAGE, '/plain': '<title>Words</title>' };
before(async () => {
  tv = await tvs();
  net = await serve(routes);
  k = await launch({ port: net.port, settings: { 'shields.https': false } });
  await k.main((_e, where) => { globalThis.yggBrowser.cast.where = where; }, tv.where);
  await k.go('http://a.test/');
  routes['/film.webm'] = { headers: { 'content-type': 'video/webm' }, body: Buffer.from(await k.page('make()'), 'base64') };
});
after(async () => { await k?.close(); await net?.close(); tv?.close(); });
const dialog = () => k.ui.getByRole('dialog', { name: 'Play on a TV' });
const row = () => k.ui.getByRole('group', { name: 'Playing on a TV' });
const video = async () => { await k.page('v.src = "/film.webm"; new Promise((r, no) => { v.oncanplay = () => r(1); v.onerror = () => no(Error(v.error.message)); })'); };

test('what televisions say is read with care', async () => {
  assert.deepEqual(unpack(pack({ from: 'a', to: 'b', ns: 'n', data: 'é'.repeat(200) }).subarray(4)), { from: 'a', to: 'b', ns: 'n', data: 'é'.repeat(200) });
  assert.deepEqual(chromecast(announce({ port: 8009 }), '10.0.0.5'), { id: 'cast:abc', kind: 'cast', name: 'Living Room', about: 'Chromecast Ultra', address: '10.0.0.5', port: 8009 });
  assert.equal(chromecast(announce({ port: 8009, ca: '4' }), '10.0.0.5'), null);
  assert.throws(() => answers(Buffer.from([0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0xC0, 12, 0, 12]))); // A name that points at itself
  assert.equal(renderer('<service><serviceType>x:AVTransport:1</serviceType><controlURL>http://10.9.9.9/x</controlURL></service>', 'http://10.0.0.5/d.xml'), null); // It may not send us elsewhere
  assert.equal(source('https://x.test/a/live.m3u8?x=1').direct, 'https://x.test/a/live.m3u8?x=1');
});

test('only the television, and only with the whole address, gets the file', async () => {
  const file = path.join(os.tmpdir(), `cast-${process.pid}.mp4`);
  fs.writeFileSync(file, '0123456789');
  const s = await hand({ file, type: 'video/mp4', ext: '.mp4' }, '127.0.0.1');
  const at = s.at('127.0.0.1');
  const part = await fetch(at, { headers: { range: 'bytes=2-4' } });
  assert.deepEqual([part.status, await part.text(), part.headers.get('content-range')], [206, '234', 'bytes 2-4/10']);
  assert.equal(await (await fetch(at, { headers: { range: 'bytes=-3' } })).text(), '789');
  assert.equal((await fetch(at, { headers: { range: 'bytes=50-' } })).status, 416);
  assert.equal((await fetch(new URL('/', at))).status, 404);
  s.close();
  const other = await hand({ file, type: 'video/mp4', ext: '.mp4' }, '10.0.0.5');
  assert.equal((await fetch(other.at('127.0.0.1'))).status, 404);
  other.close();
  fs.rmSync(file);
});

test('a page’s video plays on a Chromecast, with buttons to pause, move, set the volume and stop', async () => {
  await video();
  await k.call('command', 'page.cast');
  await dialog().getByRole('radio', { name: 'Living Room' }).waitFor();
  await dialog().getByRole('radio', { name: 'Bedroom & bath' }).waitFor();
  assert.equal(await dialog().getByText('Only sound').count(), 0);
  await dialog().getByText('This tab').click();
  await dialog().getByRole('radio', { name: 'Bedroom & bath' }).waitFor({ state: 'hidden' }); // It can't show a live picture
  await dialog().getByText('This video').click();
  await dialog().getByRole('radio', { name: 'Living Room' }).check();
  await dialog().getByRole('button', { name: 'Play', exact: true }).click();
  await row().getByText('Playing on Living Room').waitFor();
  await until(() => tv.cast.played.length, 'the film', 6000);
  assert.deepEqual([tv.cast.played[0].status, tv.cast.played[0].type, tv.cast.played[0].body.equals(routes['/film.webm'].body)], [200, 'video/webm', true]);
  assert.equal(tv.cast.load.media.metadata.title, 'A film');
  await row().getByRole('button', { name: 'Pause' }).click();
  await row().getByRole('button', { name: 'Play' }).waitFor();
  await row().getByRole('slider', { name: 'Position in the video' }).fill('45');
  await until(() => tv.cast.said.includes('SEEK'));
  await row().getByRole('slider', { name: 'Volume' }).fill('20');
  await until(() => tv.cast.volume === 0.2);
  const { contentId } = tv.cast.load.media;
  await row().getByRole('button', { name: 'Stop casting' }).click();
  await row().waitFor({ state: 'hidden' });
  await until(() => tv.cast.said.includes('STOP'));
  await assert.rejects(fetch(contentId)); // Nothing is left open.
});

test('a tab plays live, and stops when it’s closed', async () => {
  await k.call('command', 'page.cast');
  await dialog().getByText('This tab').click();
  await dialog().getByRole('radio', { name: 'Living Room' }).check();
  const before = tv.cast.played.length;
  await dialog().getByRole('button', { name: 'Play', exact: true }).click();
  await row().getByText('Playing on Living Room').waitFor();
  await until(() => tv.cast.played.length > before, 'the picture', 8000);
  const { body, type } = tv.cast.played.at(-1);
  assert.equal(type, 'video/webm');
  assert.equal(body.readUInt32BE(0), 0x1A45DFA3); // It starts like a film…
  assert.ok(body.length > 20_000 && body.includes('V_VP8') && body.includes('A_OPUS')); // …with picture and sound.
  await k.call('command', 'tab.new');
  await k.main(() => { const w = globalThis.yggBrowser.lastWindow; w.close(w.tabs.find((t) => /a\.test/.test(t.url)).id); });
  await row().waitFor({ state: 'hidden' });
  assert.equal(await k.main(() => globalThis.yggBrowser.studio.takers.size), 0);
});

test('a television without a Chromecast plays videos, and a closed list stops looking', async () => {
  await k.go('http://a.test/');
  await video();
  await k.call('command', 'page.cast');
  await dialog().getByRole('radio', { name: 'Bedroom & bath' }).check();
  await dialog().getByRole('button', { name: 'Play', exact: true }).click();
  await row().getByText('Playing on Bedroom & bath').waitFor();
  await until(() => tv.upnp.played.length);
  assert.ok(tv.upnp.played[0].body.equals(routes['/film.webm'].body));
  await row().getByRole('button', { name: 'Stop casting' }).click();
  await until(() => tv.upnp.said.includes('Stop'));
  await k.go('http://a.test/plain');
  await k.call('command', 'page.cast');
  await dialog().getByRole('radio', { name: 'Living Room' }).waitFor();
  assert.equal(await dialog().getByText('This video').count(), 0);
  await k.ui.keyboard.press('Escape');
  await until(() => k.main(() => globalThis.yggBrowser.cast.list === null));
  await k.call('command', 'page.cast');
  await dialog().getByText('The whole screen').click();
  await dialog().getByRole('radio', { name: 'Living Room' }).check();
  const before = tv.cast.played.length;
  await dialog().getByRole('button', { name: 'Play', exact: true }).click();
  // A Mac may not let the app record its screen, or ask someone who isn't here. That has to be said in words.
  const refused = () => process.platform === 'darwin' && k.ui.getByText('isn’t allowed to record the screen').isVisible();
  const said = await until(async () => (await refused() ? 'refused' : tv.cast.played.length > before && 'played'), 'the screen', 15_000);
  if (said === 'played') {
    const { body } = tv.cast.played.at(-1);
    assert.ok(body.length > 5000 && body.includes('V_VP8') && body.includes('A_OPUS'), `${body.length} bytes: ${body.subarray(0, 400).toString('latin1')}`);
    await row().getByRole('button', { name: 'Stop casting' }).click();
  }
  await k.call('set', 'cast.on', false);
  await k.call('command', 'page.cast');
  await k.ui.getByText('Casting is turned off in Settings.').first().waitFor();
  assert.deepEqual(k.problems, []);
});
