import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { launch, serve, until, wait } from './harness.js';

let net; let k;
const PAGE = `<title>News</title><script>window.early = { gpc: navigator.globalPrivacyControl, cores: navigator.hardwareConcurrency }</script>
<div class="own-ad">ad</div><div class="later-target">x</div><p>story</p>
<script src="http://www.googletagmanager.com/gtm.js"></script><script src="http://doubleclick.net/x.js"></script>
<img src="http://widgets.partner.test/pixel.png"><script src="http://static.news.test/app.js"></script>`;

before(async () => {
  net = await serve({
    'news.test/': PAGE,
    'static.news.test/app.js': { headers: { 'content-type': 'text/javascript', 'set-cookie': 'first=1; Path=/' }, body: 'window.appRan = true' },
    'widgets.partner.test/pixel.png': { headers: { 'content-type': 'image/png', 'set-cookie': 'spy=1; Path=/' } },
    'widgets.partner.test/': { headers: { 'set-cookie': 'direct=1; Path=/' }, body: 'partner' },
    'plain.com/': '<title>plain</title>plain page',
    'clean.test/': '<title>clean</title>',
    'popper.test/': `<script>window.open('/spam')</script><button style="position:fixed;inset:0;width:100%" onclick="window.child = window.open('/login', 'x', 'width=300,height=300')">sign in</button>`,
    'popper.test/login': '<title>login</title>',
    'popper.test/spam': '<title>spam</title>',
    'geo.test/': '<title>geo</title>',
  });
  k = await launch({ port: net.port, settings: { 'shields.custom': 'news.test##.own-ad\n##.later-target\n##.dynamic-junk' } });
});
after(async () => { await k?.close(); await net?.close(); });
const hits = (host) => net.seen.filter((r) => r.host === host).length;

test('blocks trackers and ads on the very first load, and keeps first-party code', async () => {
  await k.go('http://news.test/');
  assert.equal(await k.page('window.appRan'), true);
  assert.equal(hits('doubleclick.net'), 0);
  assert.equal(hits('www.googletagmanager.com'), 0);
  assert.ok((await k.current()).blocked >= 1);
  assert.match(await k.ui.getAttribute('.shield', 'aria-label'), /Shields on, [1-9]/);
});

test('hides elements by site rule, generic rule and after DOM changes', async () => {
  const shown = (s) => k.page(`getComputedStyle(document.querySelector('${s}')).display`);
  await until(async () => await shown('.own-ad') === 'none');
  await until(async () => await shown('.later-target') === 'none');
  await k.page(`document.body.insertAdjacentHTML('beforeend', '<div class="dynamic-junk">x</div>')`);
  await until(async () => await shown('.dynamic-junk') === 'none');
  assert.equal(await shown('p'), 'block');
});

test('sends GPC, and hardening is in place before page scripts run', async () => {
  assert.equal(net.seen.find((r) => r.host === 'news.test').headers['sec-gpc'], '1');
  assert.deepEqual(await k.page('window.early'), { gpc: true, cores: 8 });
});

test('user agent carries no app or Electron token', async () => {
  const ua = net.seen.find((r) => r.host === 'news.test').headers['user-agent'];
  assert.match(ua, /Chrome\/\d+\.0\.0\.0/);
  assert.doesNotMatch(ua, /electron|ygg/i);
});

test('third-party cookies are neither stored nor sent; first-party ones are', async () => {
  await k.go('http://widgets.partner.test/');
  net.seen.length = 0;
  await k.go('http://news.test/');
  await until(() => hits('widgets.partner.test'));
  assert.equal(net.seen.find((r) => r.host === 'widgets.partner.test').headers.cookie, undefined);
  assert.equal(net.seen.find((r) => r.host === 'static.news.test').headers.cookie, 'first=1');
  const names = await k.main(async () => (await globalThis.yggBrowser.sessions.get('').cookies.get({})).map((c) => c.name).sort());
  assert.deepEqual(names, ['direct', 'first']);
});

test('a page’s first requests belong to it, even while its frame still gives the old address', async () => {
  const tops = await k.main(() => {
    const top = { url: 'http://before.test/', parent: null };
    const of = (d) => globalThis.yggBrowser.sessions.topUrl({ url: 'http://cdn.test/a.js', resourceType: 'script', ...d });
    return [of({ frame: { ...top, top }, initiatorOrigin: 'http://news.test' }), of({ frame: { parent: top, top }, initiatorOrigin: 'http://ad.test' }), of({ frame: { ...top, top }, initiatorOrigin: 'http://before.test' })];
  });
  assert.deepEqual(tops, ['http://news.test/', 'http://before.test/', 'http://before.test/']);
});

test('canvas reads are noisy but stable, and blank canvases stay blank', async () => {
  const read = `(() => { const c = document.createElement('canvas'); c.width = c.height = 40; const x = c.getContext('2d');
    const blank = x.getImageData(0, 0, 40, 40).data.every((v) => v === 0);
    x.fillStyle = 'rgb(100,100,100)'; x.fillRect(0, 0, 40, 40);
    const a = [...x.getImageData(0, 0, 40, 40).data], b = [...x.getImageData(0, 0, 40, 40).data];
    return { blank, changed: a.filter((v, i) => i % 4 < 3 && v !== 100).length, far: a.some((v, i) => i % 4 < 3 && Math.abs(v - 100) > 1), stable: a.join() === b.join(), url: c.toDataURL() === c.toDataURL() }; })()`;
  const r = await k.page(read);
  assert.ok(r.changed > 0 && !r.far, JSON.stringify(r));
  assert.ok(r.blank && r.stable && r.url);
});

test('sound and off-screen canvases are noisy but stable, and battery and connection stay private', async () => {
  const r = await k.page(`(async () => {
    const sound = async () => { const c = new OfflineAudioContext(1, 5000, 44100); const o = c.createOscillator(); const p = c.createDynamicsCompressor(); o.type = 'triangle'; o.frequency.value = 10000; o.connect(p); p.connect(c.destination); o.start(0); const ended = new Promise((r) => { c.oncomplete = (e) => r(e.renderedBuffer); }); const a = (await c.startRendering()).getChannelData(0); return [a, (await ended).getChannelData(0)]; };
    const [a, b] = await sound(); const [c] = await sound();
    const o = new OffscreenCanvas(40, 40); const x = o.getContext('2d'); x.fillStyle = 'rgb(100,100,100)'; x.fillRect(0, 0, 40, 40);
    const read = [...x.getImageData(0, 0, 40, 40).data]; const blob = async () => (await (await o.convertToBlob()).text());
    return { same: a.join() === b.join() && a.join() === c.join(), sum: a.slice(4500).reduce((n, v) => n + Math.abs(v), 0), seen: a[4501], canvas: read.filter((v, i) => i % 4 < 3 && v !== 100).length > 0, blob: (await blob()) === (await blob()), battery: 'getBattery' in navigator, connection: 'connection' in navigator };
  })()`);
  assert.ok(r.same && r.sum > 1, JSON.stringify(r));
  assert.ok(r.canvas && r.blob && !r.battery && !r.connection, JSON.stringify(r));
  await k.main(() => globalThis.yggBrowser.settings.set('shields.fingerprint', false));
  await k.call('command', 'page.reload');
  await until(async () => !(await k.current()).loading && await k.page('"connection" in navigator'), 'the plain page');
  const plain = await k.page(`(async () => { const c = new OfflineAudioContext(1, 5000, 44100); const o = c.createOscillator(); const p = c.createDynamicsCompressor(); o.type = 'triangle'; o.frequency.value = 10000; o.connect(p); p.connect(c.destination); o.start(0); const a = (await c.startRendering()).getChannelData(0); return a.slice(4500).reduce((n, v) => n + Math.abs(v), 0); })()`);
  assert.ok(plain !== r.sum && Math.abs(plain - r.sum) < 0.01, `${plain} ${r.sum}`);
  await k.main(() => globalThis.yggBrowser.settings.set('shields.fingerprint', true));
  await k.call('command', 'page.reload');
  await until(async () => !(await k.current()).loading && !(await k.page('"connection" in navigator')), 'the guarded page');
});

test('shields can be turned off for one site', async () => {
  await k.call('setSite', { on: false });
  await until(() => hits('doubleclick.net') > 0, 'ad request once shields are off');
  await until(async () => !(await k.current()).loading);
  assert.notEqual(await k.page(`getComputedStyle(document.querySelector('.own-ad')).display`), 'none');
  await k.call('setSite', { on: true });
  await until(async () => !(await k.current()).loading && (await k.current()).shields);
});

test('strips tracking parameters from navigations', async () => {
  await k.go('http://clean.test/?utm_source=mail&id=7&fbclid=z');
  assert.equal((await k.current()).url, 'http://clean.test/?id=7');
  assert.ok(!net.seen.some((r) => r.path.includes('utm_source')));
});

test('upgrades to HTTPS and asks before falling back', async () => {
  await k.go('http://plain.com/');
  await until(async () => (await k.current()).error?.kind === 'insecure');
  assert.equal(hits('plain.com'), 0, 'nothing may be sent in the clear before consent');
  await k.ui.getByRole('button', { name: 'Continue without encryption' }).click();
  await until(async () => (await k.current()).title === 'plain');
  assert.match(await k.ui.textContent('.address'), /Not secure/);
});

test('blocks unprompted pop-ups, allows clicked ones and keeps their opener', async () => {
  await k.go('http://popper.test/');
  await wait(300);
  assert.ok(!(await k.state()).tabs.some((t) => t.url.endsWith('/spam')));
  assert.match(await k.ui.textContent('.address'), /Blocked a pop-up from popper\.test/);
  await k.main(() => {
    const wc = globalThis.yggBrowser.lastWindow.current.view.webContents;
    for (const type of ['mouseDown', 'mouseUp']) wc.sendInputEvent({ type, x: 60, y: 60, button: 'left', clickCount: 1 });
  });
  await until(async () => (await k.current()).title === 'login');
  assert.equal(await k.page('!!window.opener'), true);
});

test('permission requests wait for an answer and are remembered', async () => {
  await k.go('http://localhost:' + net.port + '/');
  await k.go('http://geo.test/');
  await k.main(() => { globalThis.answers = []; globalThis.yggBrowser.lastWindow.ask({ tab: globalThis.yggBrowser.lastWindow.current, what: 'geolocation', host: 'geo.test', text: 'know your location', reply: (...a) => globalThis.answers.push(a) }); });
  await k.ui.getByText('wants to know your location').waitFor();
  await k.ui.getByRole('button', { name: 'Don’t allow' }).click();
  await until(() => k.main(() => globalThis.answers.length));
  assert.deepEqual(await k.main(() => globalThis.answers), [[false, true]]);
});

test('pages get no bridge, no Node and no way into the interface', async () => {
  await k.go('http://news.test/');
  assert.deepEqual(await k.page('[typeof window.ygg, typeof require, typeof process]'), ['undefined', 'undefined', 'undefined']);
  await k.page(`location.href = 'ygg://ui/index.html'; 1`);
  await wait(300);
  assert.equal((await k.current()).url, 'http://news.test/');
  assert.equal(await k.page(`fetch('ygg://ui/app.js').then(() => 'read', () => 'refused')`), 'refused');
});

test('interface ran without errors', () => assert.deepEqual(k.problems, []));
