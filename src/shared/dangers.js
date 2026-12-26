// A list of dangerous hosts, small enough to keep in memory and quick to ask: each host is two 32-bit hashes, sorted.
// 272,000 hosts take 2 MB this way, and the chance of a safe one matching by accident is about one in 70 million million.

const fnv = (text, seed) => {
  let h = seed;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13;
  return h >>> 0;
};
const A = 0x811c9dc5;
const B = 0x3c6ef372;

/** The hosts in a filter list made of `||host^` lines. Anything else in it is ignored. */
export const hostsIn = (text) => Array.from(text.matchAll(/^\|\|([a-z0-9.-]+)\^\r?$/gm), (m) => m[1]);

/** @returns {Uint32Array} pairs of hashes, sorted */
export function pack(hosts) {
  const keys = new BigUint64Array(hosts.length);
  hosts.forEach((h, i) => { keys[i] = (BigInt(fnv(h, A)) << 32n) | BigInt(fnv(h, B)); });
  keys.sort();
  const out = new Uint32Array(keys.length * 2);
  keys.forEach((k, i) => { out[i * 2] = Number(k >> 32n); out[i * 2 + 1] = Number(k & 0xffffffffn); });
  return out;
}

function has(packed, host) {
  const a = fnv(host, A);
  const b = fnv(host, B);
  let lo = 0;
  let hi = packed.length / 2 - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const x = packed[mid * 2];
    const y = packed[mid * 2 + 1];
    if (x === a && y === b) return true;
    if (x < a || (x === a && y < b)) lo = mid + 1; else hi = mid - 1;
  }
  return false;
}

/** The entry that covers this host: itself, or a domain it belongs to. Null if there's none. */
export function listed(packed, host) {
  for (let h = host.toLowerCase().replace(/\.$/, ''); h.includes('.'); h = h.slice(h.indexOf('.') + 1)) if (has(packed, h)) return h;
  return null;
}
