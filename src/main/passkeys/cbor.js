// The part of CBOR that passkeys use, written the one canonical way FIDO asks for.
const head = (major, n) => {
  if (n < 24) return Buffer.from([major << 5 | n]);
  if (n < 256) return Buffer.from([major << 5 | 24, n]);
  if (n < 65536) return Buffer.from([major << 5 | 25, n >> 8, n & 255]);
  const b = Buffer.alloc(5); b[0] = major << 5 | 26; b.writeUInt32BE(n, 1); return b;
};
export function encode(v) {
  if (typeof v === 'boolean') return Buffer.from([v ? 0xF5 : 0xF4]);
  if (typeof v === 'number') return v >= 0 ? head(0, v) : head(1, -1 - v);
  if (typeof v === 'string') { const b = Buffer.from(v); return Buffer.concat([head(3, b.length), b]); }
  if (v instanceof Uint8Array) return Buffer.concat([head(2, v.length), v]);
  if (Array.isArray(v)) return Buffer.concat([head(4, v.length), ...v.map(encode)]);
  const pairs = (v instanceof Map ? [...v] : Object.entries(v)).filter(([, x]) => x !== undefined).map(([k, x]) => [encode(k), encode(x)]).sort(([a], [b]) => a.length - b.length || Buffer.compare(a, b));
  return Buffer.concat([head(5, pairs.length), ...pairs.flat()]);
}

/** Reads one value. Maps come back as Map. @returns [value, where it ended] */
export function decode(b, at = 0, depth = 0) {
  if (depth > 12 || at >= b.length) throw new RangeError('CBOR');
  const major = b[at] >> 5;
  const low = b[at] & 31;
  let n = low;
  at++;
  if (low >= 24) {
    const size = { 24: 1, 25: 2, 26: 4, 27: 8 }[low];
    if (!size || at + size > b.length) throw new RangeError('CBOR');
    n = size === 8 ? Number(b.readBigUInt64BE(at)) : b.readUIntBE(at, size);
    at += size;
  }
  if (major === 0) return [n, at];
  if (major === 1) return [-1 - n, at];
  if (major === 2 || major === 3) {
    if (at + n > b.length) throw new RangeError('CBOR');
    const part = b.subarray(at, at + n);
    return [major === 2 ? part : part.toString('utf8'), at + n];
  }
  if (major === 4 || major === 5) {
    if (n > b.length) throw new RangeError('CBOR');
    const list = [];
    const read = () => { const [v, end] = decode(b, at, depth + 1); at = end; return v; };
    const map = new Map();
    for (let i = 0; i < n; i++) if (major === 4) list.push(read()); else { const k = read(); map.set(k, read()); }
    return [major === 4 ? list : map, at];
  }
  if (major === 7) { if (low === 20 || low === 21) return [low === 21, at]; if (low === 22 || low === 23) return [null, at]; }
  throw new RangeError('CBOR');
}
