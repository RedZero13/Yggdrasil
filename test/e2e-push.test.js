// Notifications from sites that aren't open. The push service is a stand-in that speaks Mozilla's protocol.
import assert from 'node:assert/strict';
import { createCipheriv, createECDH, hkdfSync, randomBytes } from 'node:crypto';
import { after, before, test } from 'node:test';
import { sockets } from './fake-passkeys.js';
import { launch, serve, until } from './harness.js';
import { open } from '../src/main/push/open.js';

const KEY = 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U';
const PAGE = `<title>Chat</title><script>
  const ready = navigator.serviceWorker.register('/sw.js').then(() => navigator.serviceWorker.ready);
  window.join = async () => { const r = await ready; const s = await r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: '${KEY}' }); return { real: s instanceof PushSubscription, ...s.toJSON(), same: (await r.pushManager.getSubscription()).endpoint === s.endpoint, state: await r.pushManager.permissionState() }; };
</script>`;
const SW = `self.addEventListener('install', () => self.skipWaiting()); self.addEventListener('activate', (e) => e.waitUntil(clients.claim()));
  self.addEventListener('push', (e) => { const d = e.data ? e.data.json() : {}; if (d.quiet) return; e.waitUntil((async () => { await new Promise((r) => setTimeout(r, 100)); await self.registration.showNotification(d.title, { body: d.body, tag: d.tag, data: { url: d.url }, actions: [{ action: 'read', title: 'Mark as read' }] }); })()); });
  self.addEventListener('notificationclick', (e) => { e.notification.close(); if (e.action === 'read') { e.waitUntil(fetch('/read')); return; } e.waitUntil(clients.openWindow(e.notification.data.url)); });`;
function seal(s, message) { // RFC 8291, as a site's server does it
  const me = createECDH('prime256v1'); me.generateKeys();
  const theirs = Buffer.from(s.keys.p256dh, 'base64url');
  const h = (k, salt, info, n) => Buffer.from(hkdfSync('sha256', k, salt, info, n));
  const ikm = h(me.computeSecret(theirs), Buffer.from(s.keys.auth, 'base64url'), Buffer.concat([Buffer.from('WebPush: info\0'), theirs, me.getPublicKey()]), 32);
  const salt = randomBytes(16);
  const c = createCipheriv('aes-128-gcm', h(ikm, salt, 'Content-Encoding: aes128gcm\0', 16), h(ikm, salt, 'Content-Encoding: nonce\0', 12));
  return Buffer.concat([salt, Buffer.from([0, 0, 16, 0, 65]), me.getPublicKey(), c.update(Buffer.concat([Buffer.from(JSON.stringify(message)), Buffer.from([2, 0, 0])])), c.final(), c.getAuthTag()]).toString('base64url');
}
let k; let net; let service; let sub;
const heard = []; const lines = new Set();
before(async () => {
  service = await sockets((s) => { lines.add(s); return (b) => {
    const m = JSON.parse(b);
    heard.push(m);
    if (m.messageType === 'hello') s.send(Buffer.from(JSON.stringify({ messageType: 'hello', status: 200, uaid: 'u1', use_webpush: true })), 1);
    if (m.messageType === 'register') s.send(Buffer.from(JSON.stringify({ messageType: 'register', status: 200, channelID: m.channelID, pushEndpoint: `https://push.test/${m.channelID}` })), 1);
  }; });
  net = await serve({ '/': PAGE, '/room': '<title>Room</title>', '/other': '<title>Other</title>', '/read': 'ok', '/sw.js': { headers: { 'content-type': 'text/javascript' }, body: SW } });
  k = await launch({ port: net.port, settings: { 'shields.https': false, 'push.server': `ws://127.0.0.1:${service.port}/` }, args: ['--unsafely-treat-insecure-origin-as-secure=http://chat.test'] });
});
after(async () => { await k?.close(); await net?.close(); service?.close(); });
const push = (message, id = sub.endpoint.split('/').pop()) => { const m = { messageType: 'notification', channelID: id, version: String(Math.random()), ...(message && { data: seal(sub, message), headers: { encoding: 'aes128gcm' } }) }; for (const s of lines) s.send(Buffer.from(JSON.stringify(m)), 1); return m; };
const notes = () => k.main(() => globalThis.yggBrowser.notified ?? []);

test('messages open the way the standard says', () => {
  // The example in RFC 8291, section 5
  const key = { secret: 'q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94', auth: 'BTBZMqHH6r4Tts7J_aSIgg' };
  const message = 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN';
  assert.equal(String(open(message, { encoding: 'aes128gcm' }, key)), 'When I grow up, I want to be a watermelon');
  assert.throws(() => open(`${message.slice(0, -2)}AA`, { encoding: 'aes128gcm' }, key));
  assert.throws(() => open(message, { encoding: 'rot13' }, key));
  assert.equal(open(undefined, undefined, key), null);
});

test('nothing connects until a site is allowed to send', async () => {
  await k.go('http://chat.test/');
  assert.equal(heard.length, 0);
  await k.page('join().then((s) => { window.sub = s; }, (e) => { window.sub = String(e); }), 1');
  await k.ui.getByRole('alertdialog').getByText('wants to show notifications').waitFor();
  assert.equal(heard.length, 0);
  await k.ui.getByRole('alertdialog').getByRole('button', { name: 'Allow', exact: true }).click();
  sub = await until(() => k.page('window.sub'), 'the address');
  if (typeof sub === 'string') assert.fail(sub + k.log().slice(-1500));
  assert.deepEqual([sub.real, sub.same, sub.state, Buffer.from(sub.keys.p256dh, 'base64url').length], [true, true, 'granted', 65]);
  assert.equal(heard.find((m) => m.messageType === 'register').key, KEY);
});

test('a message shows with the site closed, and a click opens the right page', async () => {
  await k.go('http://b.test/other');
  await k.main(() => { const b = globalThis.yggBrowser; return b.sessions.get('').serviceWorkers; }).catch(() => {});
  const m = push({ title: 'Asha', body: 'Are you coming? 🌳', tag: 't', url: '/room' });
  await until(async () => (await notes()).length === 1, 'the notification', 15000);
  const [n] = await notes();
  assert.deepEqual([n.title, n.body, n.host], ['Asha', 'Are you coming? 🌳', 'chat.test']);
  assert.ok(heard.some((x) => x.messageType === 'ack' && x.updates[0].version === m.version));
  await k.main((_e, id) => globalThis.yggBrowser.push.click(id, ''), n.id);
  await until(async () => (await k.current()).url === 'http://chat.test/room', 'the page');
  push({ title: 'Asha', body: 'Second', tag: 't', url: '/room' });
  await until(async () => (await notes()).length === 2);
  await k.main((_e, id) => globalThis.yggBrowser.push.click(id, 'read'), (await notes())[1].id);
  await until(() => net.seen.some((r) => r.path === '/read'), 'the button');
});

test('a site that hears without telling you is shown, and a page can’t open windows by itself', async () => {
  const had = (await notes()).length;
  for (let i = 0; i < 4; i++) { push({ quiet: true }); await until(() => k.main((_e, n) => { const { push: p } = globalThis.yggBrowser; return !p.running?.size && ([...p.quiet.values()][0] ?? 0) === n; }, (i + 1) % 4)); }
  assert.equal((await notes()).at(-1).body, 'This site was updated in the background.');
  assert.equal((await notes()).length, had + 1);
  assert.equal(await k.main(() => globalThis.yggBrowser.push.bring({ scope: 'http://chat.test/', partition: '' }, '/other', true)), false);
});

test('taking the permission back ends it, and private windows and other sites get nothing', async () => {
  await k.go('http://chat.test/');
  await k.call('page', 'settings').catch(() => {});
  assert.deepEqual((await k.call('push')).map((s) => s.host), ['chat.test']);
  await k.main(() => { const { sites } = globalThis.yggBrowser; sites.set('http://chat.test/', { permissions: { notifications: false } }); });
  const had = (await notes()).length;
  push({ title: 'No', url: '/' });
  await until(() => heard.some((m) => m.messageType === 'unregister'), 'the end');
  assert.equal((await notes()).length, had);
  assert.deepEqual(await k.call('push'), []);
  assert.deepEqual(k.problems, []);
});
