import { createDecipheriv, createHash, pbkdf2Sync } from 'node:crypto';

// Opens passwords the user has asked to bring from another browser. Everything here works on bytes already read,
// with a key the system or the user has handed over.

// ── Chromium, on macOS and Linux ──

const derive = (word, rounds) => pbkdf2Sync(word, 'saltysalt', rounds, 16, 'sha1');

/** The keys a Chromium browser may have used, given its word in the system keychain. */
export function chromiumKeys(word, platform) {
  if (platform === 'darwin') return { v10: [derive(word, 1003)] };
  return { v10: [derive('peanuts', 1), derive('', 1)], v11: word ? [derive(word, 1)] : [] }; // On Linux v10 means the keychain wasn't used.
}

const text = new TextDecoder('utf-8', { fatal: true });

export function openChromium(box, keys) {
  if (!box.length) return null;
  for (const key of keys[box.toString('latin1', 0, 3)] ?? []) {
    try {
      const d = createDecipheriv('aes-128-cbc', key, Buffer.alloc(16, ' '));
      return text.decode(Buffer.concat([d.update(box.subarray(3)), d.final()]));
    } catch { /* Not this key. */ }
  }
  return null;
}

// ── Firefox ──

/** Just enough DER: sequences become arrays, object identifiers and integers strings of hex, octets buffers. */
export function der(buf) {
  let at = 0;
  const one = (depth) => {
    if (depth > 12 || at + 2 > buf.length) throw new Error('Damaged key');
    const tag = buf[at++];
    let len = buf[at++];
    if (len & 0x80) { const n = len & 0x7f; if (!n || n > 4) throw new Error('Damaged key'); len = buf.readUIntBE(at, n); at += n; }
    const end = at + len;
    if (end > buf.length) throw new Error('Damaged key');
    if (tag === 0x30) { const out = []; while (at < end) out.push(one(depth + 1)); return out; }
    const body = buf.subarray(at, end);
    at = end;
    return tag === 0x06 || tag === 0x02 ? body.toString('hex') : body;
  };
  return one(0);
}

const PBES2 = '2a864886f70d01050d';
const HASHES = { '2a864886f70d0207': 'sha1', '2a864886f70d0209': 'sha256' };
const AES256 = '60864801650304012a';
const TRIPLE = '2a864886f70d0307';

function openPbe(box, salt, password) {
  const [[kind, [[, [entry, rounds, size, hash]], [cipher, iv]]], ct] = der(Buffer.from(box));
  if (kind !== PBES2 || cipher !== AES256) throw new Error('Old key format');
  const base = createHash('sha1').update(salt).update(password).digest();
  const key = pbkdf2Sync(base, entry, Math.min(parseInt(rounds, 16), 10_000_000), parseInt(size, 16), HASHES[hash?.[0]] ?? 'sha256');
  // Firefox stores 14 bytes and uses their DER header as the first two.
  const d = createDecipheriv('aes-256-cbc', key, iv.length === 14 ? Buffer.concat([Buffer.from([4, 14]), iv]) : iv);
  return Buffer.concat([d.update(ct), d.final()]);
}

function openField(b64, keys) {
  const [id, [cipher, iv], ct] = der(Buffer.from(b64, 'base64'));
  const key = keys.get(id.toString('hex'));
  if (!key || ![AES256, TRIPLE].includes(cipher)) throw new Error('Unknown key');
  const d = cipher === AES256 ? createDecipheriv('aes-256-cbc', key.subarray(0, 32), iv) : createDecipheriv('des-ede3-cbc', key.subarray(0, 24), iv);
  return Buffer.concat([d.update(ct), d.final()]).toString('utf8');
}

/** @param {{meta: {item1, item2}, sealed: {a11, a102}[]}} store Rows of key4.db */
export function firefoxLogins(logins, { meta, sealed }) {
  const locked = 'Firefox has a primary password, so only Firefox can open these. Export them from its Passwords page, then choose the file below.';
  const salt = Buffer.from(meta?.item1 ?? '');
  try { if (openPbe(meta.item2, salt, '').toString() !== 'password-check') throw new Error(); } catch (err) { throw new Error(err.message === 'Old key format' ? 'This Firefox profile is too old to read directly. Export its passwords, then choose the file below.' : locked, { cause: err }); }
  const keys = new Map();
  for (const { a11, a102 } of sealed) { try { keys.set(Buffer.from(a102).toString('hex'), openPbe(a11, salt, '')); } catch { /* Not one of the password keys. */ } }
  const items = [];
  let failed = 0;
  for (const l of logins) {
    if (!/^https?:/.test(l.hostname ?? '')) continue;
    try { items.push({ url: l.hostname, user: openField(l.encryptedUsername, keys), pass: openField(l.encryptedPassword, keys) }); } catch { failed++; }
  }
  return { items, failed };
}
