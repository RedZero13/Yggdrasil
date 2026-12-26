// Signing in with a phone: what FIDO calls hybrid transport and used to call caBLE 2. The code on the screen carries a key.
// The phone proves over Bluetooth that it is near, and the two then talk through a relay that can't read a word.
import { createCipheriv, createDecipheriv, createECDH, createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';
import { decode, encode } from './cbor.js';

const sha = (...parts) => createHash('sha256').update(Buffer.concat(parts)).digest();
const hkdf = (key, salt, info, n) => Buffer.from(hkdfSync('sha256', key, salt, info, n));
const DOMAINS = ['cable.ua5v.com', 'cable.auth.com']; // Google's relay and Apple's
const use = (n) => Buffer.from([n, 0, 0, 0]);
export const derive = { eid: (secret) => hkdf(secret, '', use(1), 64), tunnel: (secret) => hkdf(secret, '', use(2), 16), psk: (secret, eid) => hkdf(secret, eid, use(3), 32) };

const WIDTH = { 7: 17, 6: 15, 5: 13, 4: 10, 3: 8, 2: 5, 1: 3 };
export function digits(b) {
  let out = '';
  for (let i = 0; i < b.length; i += 7) { const part = b.subarray(i, i + 7); out += Buffer.concat([part, Buffer.alloc(8 - part.length)]).readBigUInt64LE().toString().padStart(WIDTH[part.length], '0'); }
  return out;
}
export function undigits(s) {
  const size = Object.fromEntries(Object.entries(WIDTH).map(([n, w]) => [w, Number(n)]));
  const out = [];
  for (let i = 0; i < s.length; i += 17) { const part = s.slice(i, i + 17); const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(part)); out.push(b.subarray(0, size[part.length])); }
  return Buffer.concat(out);
}

/** A fresh code. @param kind 'get' to sign in, 'create' to make a passkey */
export function code(kind, now = Date.now()) {
  const me = createECDH('prime256v1');
  me.generateKeys();
  const secret = randomBytes(16);
  const link = `FIDO:/${digits(encode(new Map([[0, me.getPublicKey(null, 'compressed')], [1, secret], [2, DOMAINS.length], [3, Math.floor(now / 1000)], [4, false], [5, kind === 'create' ? 'mc' : 'ga']])))}`;
  return { me, secret, link };
}

/** What a phone calls out over Bluetooth after reading the code. Null for one that read another code. */
export function advert(data, secret) {
  if (data?.length < 20) return null;
  const key = derive.eid(secret);
  if (!timingSafeEqual(createHmac('sha256', key.subarray(32)).update(data.subarray(0, 16)).digest().subarray(0, 4), data.subarray(16, 20))) return null;
  const d = createDecipheriv('aes-256-cbc', key.subarray(0, 32), Buffer.alloc(16)).setAutoPadding(false);
  const eid = Buffer.concat([d.update(data.subarray(0, 16)), d.final()]);
  const host = eid[0] === 0 && relay(eid.readUInt16LE(14));
  return host ? { eid, host, route: eid.subarray(11, 14).toString('hex').toUpperCase() } : null;
}
export function relay(id) {
  if (id < 256) return DOMAINS[id] ?? null;
  let n = sha(Buffer.concat([Buffer.from('caBLEv2 tunnel server domain'), Buffer.from([id & 255, id >> 8, 0])])).readBigUInt64LE();
  const end = ['.com', '.org', '.net', '.info'][Number(n & 3n)];
  let name = 'cable.';
  for (n >>= 2n; n; n >>= 5n) name += 'abcdefghijklmnopqrstuvwxyz234567'[Number(n & 31n)];
  return name + end;
}

/** One direction of the talk, once both sides have proved themselves. */
class Way {
  constructor(key) { this.key = key; this.n = 0; }
  iv() { const b = Buffer.alloc(12); b.writeUInt32BE(this.n++, 8); return b; }
  seal(text) {
    const pad = 32 - (text.length % 32);
    const c = createCipheriv('aes-256-gcm', this.key, this.iv());
    return Buffer.concat([c.update(Buffer.concat([text, Buffer.alloc(pad - 1), Buffer.from([pad - 1])])), c.final(), c.getAuthTag()]);
  }
  open(b) {
    if (b.length < 17) throw new Error('short');
    const d = createDecipheriv('aes-256-gcm', this.key, this.iv(), { authTagLength: 16 });
    d.setAuthTag(b.subarray(-16));
    const text = Buffer.concat([d.update(b.subarray(0, -16)), d.final()]);
    const pad = text.at(-1) + 1;
    if (pad > 32 || pad > text.length) throw new Error('padding');
    return text.subarray(0, -pad);
  }
}

/** Noise_KNpsk0_P256_AESGCM_SHA256: the phone knows us from the code, and we know it from its call nearby. */
export class Noise {
  constructor(psk, identity) {
    this.ck = this.h = Buffer.from('Noise_KNpsk0_P256_AESGCM_SHA256\0');
    this.hash(Buffer.from([1]));
    this.hash(identity);
    const o = hkdf(psk, this.ck, '', 96);
    this.ck = o.subarray(0, 32);
    this.hash(o.subarray(32, 64));
    this.key = o.subarray(64);
    this.mine = createECDH('prime256v1');
    this.mine.generateKeys();
  }
  hash(b) { this.h = sha(this.h, b); }
  mix(b) { const o = hkdf(b, this.ck, '', 64); this.ck = o.subarray(0, 32); this.key = o.subarray(32); }
  point(b) { this.hash(b); this.mix(b); }
  tag() { const c = createCipheriv('aes-256-gcm', this.key, Buffer.alloc(12)).setAAD(this.h); c.final(); const t = c.getAuthTag(); this.hash(t); return t; }
  check(t) { const d = createDecipheriv('aes-256-gcm', this.key, Buffer.alloc(12), { authTagLength: 16 }).setAAD(this.h); d.setAuthTag(t); d.final(); this.hash(t); }
  keys() { const o = hkdf('', this.ck, '', 64); return [new Way(o.subarray(0, 32)), new Way(o.subarray(32))]; }
  /** Our side: say hello… */
  hello() { const e = this.mine.getPublicKey(); this.point(e); return Buffer.concat([e, this.tag()]); }
  /** …and hear the answer. `me` is the key in the code. @returns { write, read } */
  answer(b, me) {
    if (b.length !== 81) throw new Error('handshake');
    const e = b.subarray(0, 65);
    this.point(e);
    this.mix(this.mine.computeSecret(e));
    this.mix(me.computeSecret(e));
    this.check(b.subarray(65));
    const [write, read] = this.keys();
    return { write, read };
  }
  /** The phone's side, for tests. */
  reply(b, identity) {
    const e = b.subarray(0, 65);
    this.point(e);
    this.check(b.subarray(65));
    const mine = this.mine.getPublicKey();
    this.point(mine);
    this.mix(this.mine.computeSecret(e));
    this.mix(this.mine.computeSecret(identity));
    const answer = Buffer.concat([mine, this.tag()]);
    const [read, write] = this.keys();
    return { answer, write, read };
  }
}

/**
 * Everything after the code has been read.
 * @param open (url) → a WebSocket @param near (found) → stop, calling found(data) for each call heard over Bluetooth
 * @param step (phase) for the screen: 'connect', then 'phone'
 */
export async function talk({ me, secret }, request, { open, near, step, signal }) {
  const quit = new Promise((_, fail) => { const end = () => fail(new Error('cancelled')); if (signal.aborted) end(); signal.addEventListener('abort', end); });
  quit.catch(() => {});
  let stop;
  const found = await Promise.race([quit, new Promise((done, fail) => { stop = near((data) => { const a = advert(data, secret); if (a) done(a); }, fail); })]).finally(() => stop?.());
  step('connect');
  const ws = open(`wss://${found.host}/cable/connect/${found.route}/${derive.tunnel(secret).toString('hex').toUpperCase()}`);
  ws.binaryType = 'arraybuffer';
  try {
    const waiting = [];
    const came = [];
    let gone = null;
    ws.onmessage = ({ data }) => { const b = Buffer.from(data); if (waiting.length) waiting.shift().done(b); else if (came.length < 16) came.push(b); };
    ws.onclose = ws.onerror = () => { gone ??= new Error('lost'); for (const w of waiting.splice(0)) w.fail(gone); };
    const next = () => Promise.race([quit, came.length ? Promise.resolve(came.shift()) : gone ? Promise.reject(gone) : new Promise((done, fail) => { waiting.push({ done, fail }); })]);
    await Promise.race([quit, new Promise((done, fail) => { ws.addEventListener('open', done); ws.addEventListener('error', () => fail(new Error('relay'))); })]);
    const noise = new Noise(derive.psk(secret, found.eid), me.getPublicKey());
    ws.send(noise.hello());
    const { write, read } = noise.answer(await next(), me);
    decode(read.open(await next())); // What the phone can do. Nothing here depends on it.
    step('phone');
    ws.send(write.seal(Buffer.concat([Buffer.from([1]), request])));
    for (;;) {
      const m = read.open(await next());
      if (m[0] === 0) throw new Error('lost');
      if (m[0] !== 1) continue;
      ws.send(write.seal(Buffer.from([0])));
      return m.subarray(1);
    }
  } finally { ws.onclose = ws.onerror = null; try { ws.close(); } catch {} }
}
