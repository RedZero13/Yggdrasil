// The parts of sync that every copy of Yggdrasil shares, on computers and phones: the code, the locking and the merging.
// Everything leaves a device as one sealed file. Whoever stores it learns its size and when it changes, and nothing else.

const LETTERS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // No I, L, O or U, which are easy to misread.
const GONE = 180 * 86_400_000; // How long a deletion is remembered, for devices that were off.
const bytes = (s) => new TextEncoder().encode(s);

// ── The code ──

/** 32 letters: 150 random bits, and two letters that catch a mistyped one. */
export function newCode() {
  const body = [...crypto.getRandomValues(new Uint8Array(30))].map((b) => LETTERS[b & 31]).join('');
  return spaced(body + check(body));
}
const spaced = (s) => s.match(/.{4}/g).join('-');
function check(body) {
  let n = 0;
  for (const c of body) n = (n * 33 + LETTERS.indexOf(c) + 1) % 1021;
  return LETTERS[n >> 5] + LETTERS[n & 31];
}
/** Tidies a typed code. @returns the code, or null if it's not one */
export function readCode(text) {
  const s = String(text ?? '').toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  return /^[0-9A-HJKMNP-TV-Z]{32}$/.test(s) && check(s.slice(0, 30)) === s.slice(30) ? spaced(s) : null;
}

/** What another device needs, as one line for a QR code or to paste. */
export const pairing = (code, place) => `yggsync:${encodeURIComponent(JSON.stringify([1, code, place ?? null]))}`;
export function readPairing(text) {
  const s = String(text ?? '').trim();
  if (!s.startsWith('yggsync:')) { const code = readCode(s); return code && { code, place: null }; }
  try {
    const [v, code, place] = JSON.parse(decodeURIComponent(s.slice(8)));
    const good = v === 1 && readCode(code);
    if (!good) return null;
    return { code: good, place: place && typeof place.url === 'string' && /^https?:\/\//.test(place.url) ? { url: place.url, user: String(place.user ?? ''), pass: String(place.pass ?? '') } : null };
  } catch { return null; }
}

// ── Locking ──

/** One code gives three unrelated secrets: the lock, the file's name, and the proof that a device may replace it. */
export async function keysFrom(code) {
  const raw = await crypto.subtle.importKey('raw', bytes(readCode(code).replace(/-/g, '')), 'HKDF', false, ['deriveBits', 'deriveKey']);
  const how = (info) => ({ name: 'HKDF', hash: 'SHA-256', salt: bytes('yggdrasil sync 1'), info: bytes(info) });
  const text = async (info, n) => [...new Uint8Array(await crypto.subtle.deriveBits(how(info), raw, n * 8))].map((b) => b.toString(16).padStart(2, '0')).join('');
  return { lock: await crypto.subtle.deriveKey(how('lock'), raw, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']), id: await text('name', 16), token: await text('token', 32) };
}

const pipe = async (data, stream) => new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(stream)).arrayBuffer());
const MAGIC = bytes('YGGSYNC1');

export async function seal(lock, doc) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const box = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: MAGIC }, lock, await pipe(bytes(JSON.stringify(doc)), new CompressionStream('gzip'))));
  const out = new Uint8Array(MAGIC.length + 12 + box.length);
  out.set(MAGIC); out.set(iv, 8); out.set(box, 20);
  return out;
}
/** Throws if the file was made with another code, or changed by anyone without it. */
export async function unseal(lock, data) {
  if (data.length < 36 || MAGIC.some((b, i) => data[i] !== b)) throw new Error('Not a sync file');
  const packed = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: data.slice(8, 20), additionalData: MAGIC }, lock, data.slice(20));
  const doc = JSON.parse(new TextDecoder().decode(await pipe(packed, new DecompressionStream('gzip'))));
  if (typeof doc?.items !== 'object') throw new Error('Not a sync file');
  return { items: Object.fromEntries(Object.entries(doc.items).filter(([, i]) => Number.isFinite(i?.at))) };
}

// ── Merging ──
// Everything is a flat list of items, each with the time it last changed and the device that changed it. The later change
// wins, whichever order devices meet in, so they all end up with the same list. A deleted item stays, without its contents.

const newer = (a, b) => a.at - b.at || (a.by < b.by ? -1 : a.by > b.by ? 1 : 0) || (a.v === undefined) - (b.v === undefined);

export function merge(a, b, now = Date.now()) {
  const items = { ...a.items };
  for (const [k, i] of Object.entries(b.items)) if (!items[k] || newer(i, items[k]) > 0) items[k] = i;
  for (const [k, i] of Object.entries(items)) if (i.v === undefined && i.at < now - GONE) delete items[k];
  return { items };
}

/** A short fingerprint, to tell whether something changed since last time. */
export function mark(v) {
  const s = JSON.stringify(v);
  let [x, y] = [0xdeadbeef, 0x41c6ce57];
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); x = Math.imul(x ^ c, 2654435761); y = Math.imul(y ^ c, 1597334677); }
  return ((x ^ (y >>> 16)) >>> 0).toString(36) + ((y ^ (x >>> 13)) >>> 0).toString(36);
}

/**
 * What this device would say, given what's here now and what it saw last time.
 * @param here Map of key → { v, m? }: `m` replaces the fingerprint for things whose fingerprint shouldn't be written down
 * @param seen { [key]: { at, by, m } } from last time. `m` is null for something deleted.
 * @param {(key) => boolean} handled whether this device looks after that kind of item at all
 * @param {(key) => boolean} still whether something missing from `here` was only left out, not deleted
 */
export function changes(here, seen, { by, remote, handled, still = () => false, now = Date.now() }) {
  const items = {};
  for (const [k, { v, m = mark(v) }] of here) {
    const old = seen?.[k];
    if (old && old.m === m) { items[k] = { at: old.at, by: old.by, v }; continue; }
    // When something that's new here is already shared, as on joining, the shared one wins. An old deletion doesn't.
    const there = remote.items[k];
    items[k] = { at: !old && there?.v !== undefined ? 1 : Math.max(now, (old?.at ?? there?.at ?? 0) + 1), by, v };
  }
  for (const [k, old] of Object.entries(seen ?? {})) {
    if (here.has(k) || !handled(k) || still(k)) continue;
    items[k] = old.m === null ? { at: old.at, by: old.by } : { at: Math.max(now, old.at + 1), by };
  }
  return { items };
}

/** Two devices wrote in the same long text before meeting. Both are kept. */
export function joinTexts(a, b) {
  if (!a || b.includes(a)) return b;
  if (!b || a.includes(b)) return a;
  return `${a.trimEnd()}\n\n${b}`;
}
