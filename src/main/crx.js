import { createHash, createPublicKey, verify } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const MAX_BYTES = 600 * 2 ** 20;
const MAX_FILES = 30_000;

/** Just enough protobuf for a CRX header: length-delimited fields by number. */
function fields(buf) {
  const out = {};
  let at = 0;
  const varint = () => { let v = 0; let m = 1; for (;;) { if (at >= buf.length || m > 2 ** 42) throw new Error('Damaged header'); const b = buf[at++]; v += (b & 127) * m; if (b < 128) return v; m *= 128; } };
  while (at < buf.length) {
    const tag = varint();
    if ((tag & 7) !== 2) throw new Error('Damaged header');
    const n = varint();
    if (at + n > buf.length) throw new Error('Damaged header');
    (out[Math.floor(tag / 8)] ??= []).push(buf.subarray(at, at += n));
  }
  return out;
}

const letters = (bytes) => [...bytes.toString('hex')].map((c) => String.fromCharCode(97 + parseInt(c, 16))).join('');
export const idOf = (publicKey) => letters(createHash('sha256').update(publicKey).digest().subarray(0, 16));

/**
 * Checks a CRX3 package the way Chrome does: every signature must hold, and one must come from the key
 * the extension's id is derived from. So a package can't claim to be an extension it isn't.
 * @returns {{id: string, key: Buffer, zip: Buffer}}
 */
export function openCrx(buf, expected) {
  if (buf.length < 16 || buf.toString('latin1', 0, 4) !== 'Cr24' || buf.readUInt32LE(4) !== 3) throw new Error('Not a Chrome extension package');
  const size = buf.readUInt32LE(8);
  if (12 + size > buf.length) throw new Error('The download is incomplete');
  const head = fields(buf.subarray(12, 12 + size));
  const zip = buf.subarray(12 + size);
  const signed = head[10_000]?.[0];
  const rawId = signed && fields(signed)[1]?.[0];
  if (rawId?.length !== 16) throw new Error('The package isn’t signed');
  const id = letters(rawId);
  if (expected && id !== expected) throw new Error('The package is for a different extension');
  const length = Buffer.alloc(4);
  length.writeUInt32LE(signed.length);
  const payload = Buffer.concat([Buffer.from('CRX3 SignedData\0'), length, signed, zip]);
  let own = null;
  for (const proof of [...(head[2] ?? []), ...(head[3] ?? [])].map(fields)) {
    const [key, signature] = [proof[1]?.[0], proof[2]?.[0]];
    if (!key || !signature || !verify('sha256', payload, createPublicKey({ key, format: 'der', type: 'spki' }), signature)) throw new Error('The package’s signature is wrong');
    if (idOf(key) === id) own = key;
  }
  if (!own) throw new Error('The package isn’t signed by its developer');
  return { id, key: own, zip };
}

/** Unpacks into an empty folder. Refuses paths that leave it, links, and archives that swell beyond their stated size. */
export function unzip(zip, dir) {
  let end = zip.length - 22;
  while (end >= 0 && zip.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) throw new Error('Damaged package');
  const count = zip.readUInt16LE(end + 10);
  let at = zip.readUInt32LE(end + 16);
  if (count > MAX_FILES) throw new Error('The package has too many files');
  let total = 0;
  const seen = new Set();
  const root = path.resolve(dir);
  for (let i = 0; i < count; i++) {
    if (zip.readUInt32LE(at) !== 0x02014b50) throw new Error('Damaged package');
    const [method, crc, packed, size] = [zip.readUInt16LE(at + 10), zip.readUInt32LE(at + 16), zip.readUInt32LE(at + 20), zip.readUInt32LE(at + 24)];
    const [n, extra, comment, mode, local] = [zip.readUInt16LE(at + 28), zip.readUInt16LE(at + 30), zip.readUInt16LE(at + 32), zip.readUInt32LE(at + 38) >>> 16, zip.readUInt32LE(at + 42)];
    const name = zip.toString('utf8', at + 46, at + 46 + n);
    at += 46 + n + extra + comment;
    if (name.endsWith('/')) continue;
    const file = path.resolve(root, name);
    if (!file.startsWith(root + path.sep) || /[\\\0:]/.test(name) || seen.has(file)) throw new Error(`Unsafe file name in the package: ${name}`);
    if ((mode & 0o170000) === 0o120000) throw new Error('The package contains a link');
    seen.add(file);
    total += size;
    if (total > MAX_BYTES) throw new Error('The package is too large');
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const raw = zip.subarray(start, start + packed);
    const data = method === 0 ? raw : method === 8 ? zlib.inflateRawSync(raw, { maxOutputLength: Math.max(1, size) }) : null;
    if (!data || data.length !== size || zlib.crc32(data) !== crc) throw new Error('Damaged package');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, data, { mode: 0o600 });
  }
}
