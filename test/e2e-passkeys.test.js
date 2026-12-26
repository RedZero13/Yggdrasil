// Passkeys on a phone. The phone and the relay are stand-ins: see fake-passkeys.js. The bytes are checked against Chrome's own.
import assert from 'node:assert/strict';
import { createVerify, createHash } from 'node:crypto';
import { after, before, test } from 'node:test';
import { phone } from './fake-passkeys.js';
import { launch, serve, until } from './harness.js';
import { decode, encode } from '../src/main/passkeys/cbor.js';
import { advert, derive, digits, relay, undigits } from '../src/main/passkeys/hybrid.js';

const PAGE = `<title>Shop</title><script>
  const te = new TextEncoder(); window.log = [];
  const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
  window.make = (more) => navigator.credentials.create({ publicKey: { challenge: te.encode('new'), rp: { name: 'Shop' }, user: { id: te.encode('u1'), name: 'sam', displayName: 'Sam' }, pubKeyCredParams: [{ type: 'public-key', alg: -7 }], ...more } })
    .then((c) => log.push({ made: c instanceof PublicKeyCredential && c.response instanceof AuthenticatorAttestationResponse, id: hex(c.rawId), alg: c.response.getPublicKeyAlgorithm(), key: hex(c.response.getPublicKey()), object: hex(c.response.attestationObject), json: c.toJSON().id === c.id }), (e) => log.push(e.name));
  window.sign = (more) => navigator.credentials.get({ publicKey: { challenge: te.encode('hi'), ...more } })
    .then((c) => log.push({ signed: c instanceof PublicKeyCredential && c.response instanceof AuthenticatorAssertionResponse, client: hex(c.response.clientDataJSON), auth: hex(c.response.authenticatorData), sig: hex(c.response.signature), user: hex(c.response.userHandle) }), (e) => log.push(e.name));
</script>`;
let k; let net; let ph;
before(async () => {
  ph = await phone();
  net = await serve({ '/': PAGE });
  k = await launch({ port: net.port, settings: { 'shields.https': false }, args: ['--unsafely-treat-insecure-origin-as-secure=http://a.test'] });
  await k.main((_e, port) => {
    const { passkeys } = globalThis.yggBrowser;
    passkeys.hears = true;
    passkeys.open = (url) => new WebSocket(`ws://127.0.0.1:${port}${new URL(url).pathname}`, { protocols: ['fido.cable'] });
    passkeys.near = (found, fail) => { globalThis.call = (hex) => found(Buffer.from(hex, 'hex')); globalThis.fail = fail; return () => { globalThis.call = null; }; };
  }, ph.port);
  await k.go(`http://localhost:${net.port}/`);
});
after(async () => { await k?.close(); await net?.close(); ph?.close(); });
const dialog = (name) => k.ui.getByRole('dialog', { name });
async function scan() {
  await k.ui.getByRole('img', { name: 'QR code for the phone’s camera' }).waitFor();
  const link = await k.main(() => globalThis.yggBrowser.passkeys.now.code);
  await k.main(() => globalThis.call('00'.repeat(20))); // Someone else's phone
  await k.main((_e, data) => globalThis.call(data), ph.scan(link).toString('hex'));
}
const last = async (n) => { await until(async () => (await k.page('log.length')) === n, 'an answer'); return k.page('log.at(-1)'); };

test('codes, calls and relays are the ones Chrome uses', () => {
  const chrome = '162870791865632382552704231438327900152302540348097243854039966655366469794954476199158014113179232779520163209900691930075274801398564434658077048963842109321447142660';
  assert.equal(digits(encode(decode(undigits(chrome))[0])), chrome);
  const secret = Buffer.from([1, 254, 166, 247, 196, 128, 116, 147, 220, 37, 111, 158, 172, 247, 86, 201]);
  assert.equal(derive.tunnel(secret).toString('hex').toUpperCase(), '367CBBF5F5085DF4098476AFE4B9B1D2');
  const heard = Buffer.from([2, 125, 132, 237, 96, 118, 181, 94, 36, 124, 131, 15, 130, 149, 94, 77, 18, 110, 127, 67]);
  assert.deepEqual([advert(heard, secret).host, advert(heard, secret).route], ['cable.ua5v.com', '026555']);
  assert.equal(advert(heard, Buffer.alloc(16)), null);
  assert.equal(relay(0xF980), 'cable.my4kstlhndi4c.net');
  assert.throws(() => decode(Buffer.from([0x5B, 255, 255, 255, 255, 255, 255, 255, 255])));
  assert.throws(() => decode(Buffer.alloc(40, 0x81)));
});

test('a passkey is made on the phone', async () => {
  await k.page('make(), 1');
  await dialog('Create a passkey for localhost').getByRole('button', { name: /iPhone, iPad or Android phone/ }).click();
  await scan();
  const made = await last(1);
  assert.equal(ph.kind, 'mc');
  assert.deepEqual([made.made, made.alg, made.json, made.id], [true, -7, true, ph.passkeys[0].id.toString('hex')]);
  assert.equal(made.key, ph.passkeys[0].publicKey.export({ type: 'spki', format: 'der' }).toString('hex'));
  assert.deepEqual([...decode(Buffer.from(made.object, 'hex'))[0].keys()], ['fmt', 'attStmt', 'authData']);
  assert.match(ph.path, /^\/cable\/connect\/010203\/[0-9A-F]{32}$/);
  await dialog('Create a passkey for localhost').waitFor({ state: 'hidden' });
});

test('signing in with it gives the site a signature that holds', async () => {
  await k.page('sign(), 1');
  await dialog('Sign in to localhost with a passkey').getByRole('button', { name: /Android phone/ }).click();
  await scan();
  const s = await last(2);
  const client = Buffer.from(s.client, 'hex');
  assert.equal(String(client), `{"type":"webauthn.get","challenge":"aGk","origin":"http://localhost:${net.port}","crossOrigin":false}`);
  assert.ok(createVerify('sha256').update(Buffer.from(s.auth, 'hex')).update(createHash('sha256').update(client).digest()).verify(ph.passkeys[0].publicKey, Buffer.from(s.sig, 'hex')));
  assert.equal(Buffer.from(s.user, 'hex').toString(), 'u1');
});

test('a phone that says no, no Bluetooth, and giving up', async () => {
  ph.refuse = 0x2E;
  await k.page('sign(), 1');
  await dialog(/Sign in/).getByRole('button', { name: /Android phone/ }).click();
  await scan();
  await dialog(/Sign in/).getByText('That phone has no passkey for this site.').waitFor();
  await dialog(/Sign in/).getByRole('button', { name: 'Try again' }).click();
  await k.ui.getByRole('img', { name: /QR code/ }).waitFor();
  await k.main(() => globalThis.fail(new Error('bluetooth')));
  await dialog(/Sign in/).getByText('Bluetooth is off').waitFor();
  await k.ui.keyboard.press('Escape');
  assert.equal(await last(3), 'NotAllowedError');
  assert.equal(await k.main(() => globalThis.yggBrowser.passkeys.now), null);
  await k.page('{ const a = new AbortController(); navigator.credentials.get({ signal: a.signal, publicKey: { challenge: te.encode("x") } }).catch((e) => log.push(e.name)); setTimeout(() => a.abort(), 300); 1 }');
  assert.equal(await last(4), 'AbortError');
  await until(() => k.main(() => globalThis.yggBrowser.passkeys.now === null));
});

test('a site can’t ask for another’s passkeys, and off is off', async () => {
  const belongs = await k.main(() => { const b = globalThis.yggBrowser.passkeys.constructor.belongs; return [['login.example.co.uk', 'example.co.uk'], ['example.co.uk', 'co.uk'], ['evil.test', 'bank.test'], ['notbank.test', 'bank.test'], ['a.github.io', 'github.io']].map(([h, id]) => b(h, id)); });
  assert.deepEqual(belongs, [true, false, false, false, false]);
  assert.equal(await k.page('PublicKeyCredential.getClientCapabilities().then((c) => c.hybridTransport)'), true);
  await k.call('set', 'passwords.phone', false);
  await k.go(`http://localhost:${net.port}/`);
  assert.equal(await k.page('navigator.credentials.get.toString().includes("native")'), true);
  assert.deepEqual(k.problems, []);
});
