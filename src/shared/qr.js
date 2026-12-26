// A small QR code writer, for showing a pairing code to a phone. Bytes only, medium error correction, versions 1 to 20.
const ECC = [10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26];
const BLOCKS = [1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16];

const times = (x, y) => { let z = 0; for (let i = 7; i >= 0; i--) { z = (z << 1) ^ ((z >>> 7) * 0x11d); z ^= ((y >>> i) & 1) * x; } return z; };
function divisor(n) {
  const out = Array(n).fill(0);
  out[n - 1] = 1;
  let root = 1;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) { out[j] = times(out[j], root); if (j + 1 < n) out[j] ^= out[j + 1]; }
    root = times(root, 2);
  }
  return out;
}
function remainder(data, div) {
  const out = div.map(() => 0);
  for (const b of data) { const f = b ^ out.shift(); out.push(0); div.forEach((d, i) => { out[i] ^= times(d, f); }); }
  return out;
}

/** How many bytes fit in all, data and correction together. */
function room(v) {
  let n = (16 * v + 128) * v + 64;
  if (v >= 2) { const a = Math.floor(v / 7) + 2; n -= (25 * a - 10) * a - 55; if (v >= 7) n -= 36; }
  return n >> 3;
}
function centres(v) {
  if (v === 1) return [];
  const n = Math.floor(v / 7) + 2;
  const step = Math.ceil((v * 4 + 4) / (n * 2 - 2)) * 2;
  return [6, ...Array.from({ length: n - 1 }, (_, i) => v * 4 + 10 - (n - 2 - i) * step)];
}
const MASKS = [(x, y) => (x + y) % 2, (_x, y) => y % 2, (x) => x % 3, (x, y) => (x + y) % 3, (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2, (x, y) => ((x * y) % 2) + ((x * y) % 3), (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2];

/** @returns rows of true and false, dark being true, without the quiet edge */
export function qr(text) {
  const data = new TextEncoder().encode(text);
  let v = 1;
  const fits = () => room(v) - ECC[v - 1] * BLOCKS[v - 1];
  while (data.length + (v < 10 ? 2 : 3) > fits()) if (++v > 20) throw new Error('Too long for a QR code');
  const bits = [];
  const put = (n, len) => { for (let i = len - 1; i >= 0; i--) bits.push((n >>> i) & 1); };
  put(4, 4);
  put(data.length, v < 10 ? 8 : 16);
  for (const b of data) put(b, 8);
  put(0, Math.min(4, fits() * 8 - bits.length));
  while (bits.length % 8) bits.push(0);
  const bytes = Array.from({ length: bits.length / 8 }, (_, i) => bits.slice(i * 8, i * 8 + 8).reduce((n, b) => n * 2 + b, 0));
  for (let pad = 0xec; bytes.length < fits(); pad ^= 0xec ^ 0x11) bytes.push(pad);

  // Split into blocks, each with its own correction, then dealt out in turn.
  const [n, ecc] = [BLOCKS[v - 1], ECC[v - 1]];
  const short = n - (room(v) % n);
  const size = Math.floor(room(v) / n) - ecc;
  const div = divisor(ecc);
  const blocks = [];
  for (let i = 0, at = 0; i < n; i++) { const d = bytes.slice(at, at += size + (i < short ? 0 : 1)); blocks.push([d, remainder(d, div)]); }
  const all = [];
  for (let i = 0; i <= size; i++) for (const [d] of blocks) if (i < d.length) all.push(d[i]);
  for (let i = 0; i < ecc; i++) for (const [, e] of blocks) all.push(e[i]);

  const w = v * 4 + 17;
  const grid = Array.from({ length: w }, () => Array(w).fill(false));
  const fixed = Array.from({ length: w }, () => Array(w).fill(false));
  const set = (x, y, on) => { if (x >= 0 && y >= 0 && x < w && y < w) { grid[y][x] = !!on; fixed[y][x] = true; } };
  for (let i = 0; i < w; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  for (const [cx, cy] of [[3, 3], [w - 4, 3], [3, w - 4]]) for (let y = -4; y <= 4; y++) for (let x = -4; x <= 4; x++) { const d = Math.max(Math.abs(x), Math.abs(y)); set(cx + x, cy + y, d !== 2 && d !== 4); }
  const cs = centres(v);
  const last = cs.length - 1;
  cs.forEach((cy, i) => cs.forEach((cx, j) => {
    if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) return;
    for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) set(cx + x, cy + y, Math.max(Math.abs(x), Math.abs(y)) !== 1);
  }));
  const format = (mask) => {
    let r = mask; // Medium correction is 00.
    for (let i = 0; i < 10; i++) r = (r << 1) ^ ((r >>> 9) * 0x537);
    const f = ((mask << 10) | r) ^ 0x5412;
    const bit = (i) => (f >>> i) & 1;
    for (let i = 0; i <= 5; i++) set(8, i, bit(i));
    set(8, 7, bit(6)); set(8, 8, bit(7)); set(7, 8, bit(8));
    for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) set(w - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) set(8, w - 15 + i, bit(i));
    set(8, w - 8, true);
  };
  format(0);
  if (v >= 7) {
    let r = v;
    for (let i = 0; i < 12; i++) r = (r << 1) ^ ((r >>> 11) * 0x1f25);
    const f = (v << 12) | r;
    for (let i = 0; i < 18; i++) { const [a, b] = [w - 11 + (i % 3), Math.floor(i / 3)]; set(a, b, (f >>> i) & 1); set(b, a, (f >>> i) & 1); }
  }
  let i = 0;
  for (let right = w - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let k = 0; k < w; k++) for (let j = 0; j < 2; j++) {
      const x = right - j;
      const y = ((right + 1) & 2) === 0 ? w - 1 - k : k;
      if (!fixed[y][x] && i < all.length * 8) { grid[y][x] = !!((all[i >>> 3] >>> (7 - (i & 7))) & 1); i++; }
    }
  }
  // The mask that leaves the fewest long runs and solid blocks is the easiest to scan.
  const flip = (m) => { for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) if (!fixed[y][x] && MASKS[m](x, y) === 0) grid[y][x] = !grid[y][x]; };
  const cost = () => {
    let c = 0; let dark = 0;
    for (const at of [(a, b) => grid[a][b], (a, b) => grid[b][a]]) for (let a = 0; a < w; a++) {
      let run = 0;
      for (let b = 0; b < w; b++) { run = b && at(a, b) === at(a, b - 1) ? run + 1 : 1; if (run === 5) c += 3; else if (run > 5) c++; }
      const line = Array.from({ length: w }, (_, b) => (at(a, b) ? 1 : 0)).join('');
      c += 40 * ((line.match(/(?=00001011101)/g)?.length ?? 0) + (line.match(/(?=10111010000)/g)?.length ?? 0));
    }
    for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) { if (grid[y][x]) dark++; if (x && y && grid[y][x] === grid[y - 1][x] && grid[y][x] === grid[y][x - 1] && grid[y][x] === grid[y - 1][x - 1]) c += 3; }
    return c + 10 * Math.floor(Math.abs((dark * 20) / (w * w) - 10));
  };
  let best = [Infinity, 0];
  for (let m = 0; m < 8; m++) { flip(m); format(m); const c = cost(); if (c < best[0]) best = [c, m]; flip(m); }
  flip(best[1]);
  format(best[1]);
  return grid;
}
