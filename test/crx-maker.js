// Builds zip and CRX3 files for tests, well-formed or deliberately not.
import { generateKeyPairSync, sign } from 'node:crypto';
import zlib from 'node:zlib';
import { idOf } from '../src/main/crx.js';

export const newKey = () => generateKeyPairSync('rsa', { modulusLength: 2048 });

export function makeZip(files, { mode = 0o100644, size, crc } = {}) {
  const body = []; const index = []; let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const raw = Buffer.from(text); const data = zlib.deflateRawSync(raw); const n = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8); local.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(8, 10); c.writeUInt32LE(crc ?? zlib.crc32(raw), 16); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(size ?? raw.length, 24);
    c.writeUInt16LE(n.length, 28); c.writeUInt32LE((mode << 16) >>> 0, 38); c.writeUInt32LE(at, 42);
    body.push(local, n, data); index.push(c, n); at += 30 + n.length + data.length;
  }
  const dir = Buffer.concat(index); const end = Buffer.alloc(22); const count = Object.keys(files).length;
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(count, 8); end.writeUInt16LE(count, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...body, dir, end]);
}

const varint = (n) => { const b = []; while (n > 127) { b.push((n & 127) | 128); n = Math.floor(n / 128); } return Buffer.from([...b, n]); };
const field = (no, data) => Buffer.concat([varint(no * 8 + 2), varint(data.length), data]);
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };

/** `key` null leaves it unsigned; `claim` sets an id other than the key's own. */
export function makeCrx(files, key, claim) {
  const zip = makeZip(files);
  const spki = key?.publicKey.export({ type: 'spki', format: 'der' });
  const id = claim ?? idOf(spki);
  const signed = field(1, Buffer.from([...id].map((c) => (c.charCodeAt(0) - 97).toString(16)).join(''), 'hex'));
  const payload = Buffer.concat([Buffer.from('CRX3 SignedData\0'), u32(signed.length), signed, zip]);
  const head = Buffer.concat([...(key ? [field(2, Buffer.concat([field(1, spki), field(2, sign('sha256', payload, key.privateKey))]))] : []), field(10_000, signed)]);
  return { id, crx: Buffer.concat([Buffer.from('Cr24'), u32(3), u32(head.length), head, zip]) };
}
