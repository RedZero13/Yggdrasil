import { createCipheriv, createDecipheriv, createHash, randomBytes, randomInt, randomUUID, scrypt } from 'node:crypto';
import { promisify } from 'node:util';
import { siteOf } from '../shared/url.js';

const derive = promisify(scrypt);
const COST = { N: 2 ** 17, r: 8, p: 1, maxmem: 256 * 2 ** 20 };
const AAD = Buffer.from('ygg-vault-1');

function seal(key, bytes) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv).setAAD(AAD);
  const ct = Buffer.concat([c.update(bytes), c.final()]);
  return { iv: iv.toString('base64'), ct: ct.toString('base64'), tag: c.getAuthTag().toString('base64') };
}
function unseal(key, box) {
  const d = createDecipheriv('aes-256-gcm', key, Buffer.from(box.iv, 'base64'), { authTagLength: 16 }).setAAD(AAD).setAuthTag(Buffer.from(box.tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(box.ct, 'base64')), d.final()]);
}

export const originOf = (url) => {
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(url) ? url : `https://${url}`);
    return /^https?:$/.test(u.protocol) ? u.origin : null;
  } catch { return null; }
};

/**
 * Accounts that may be offered on `origin`: that exact address first, then other hosts of the same site.
 * A password saved over HTTPS is never offered to a page without it.
 */
export function matching(items, origin) {
  if (!/^https?:\/\//.test(origin)) return []; // Sandboxed frames have the origin "null".
  const scheme = new URL(origin).protocol;
  return items.filter((i) => i.origin === origin || (new URL(i.origin).protocol === scheme && siteOf(i.origin) === siteOf(origin)))
    .sort((a, b) => (b.origin === origin) - (a.origin === origin) || b.used - a.used);
}

const SETS = ['abcdefghijkmnopqrstuvwxyz', 'ABCDEFGHJKLMNPQRSTUVWXYZ', '23456789', '-_.!#*'];
export function generatePassword(length = 20) {
  const pick = (s) => s[randomInt(s.length)];
  const out = [...SETS.map(pick), ...Array.from({ length: length - SETS.length }, () => pick(SETS.join('')))];
  for (let i = out.length - 1; i > 0; i--) { const j = randomInt(i + 1); [out[i], out[j]] = [out[j], out[i]]; }
  return out.join('');
}

/**
 * Which of these passwords have turned up in a leak. Only the first five characters of each password's fingerprint are
 * sent, which hundreds of other passwords share, and the answer is compared here. Resolves to a Map of password → times seen.
 */
export async function leaked(passwords, fetch, onProgress = () => {}) {
  const prints = Map.groupBy(new Set(passwords), (p) => createHash('sha1').update(p).digest('hex').toUpperCase().slice(0, 5));
  const found = new Map();
  const queue = [...prints];
  let done = 0;
  const work = async () => {
    for (let next = queue.pop(); next; next = queue.pop()) {
      const [prefix, mine] = next;
      const res = await fetch(`https://api.pwnedpasswords.com/range/${prefix}`, { credentials: 'omit', headers: { 'Add-Padding': 'true' } }); // Padding hides which one was asked for from the length of the answer.
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const seen = new Map((await res.text()).split(/\r?\n/).map((l) => l.split(':')));
      for (const p of mine) { const n = Number(seen.get(createHash('sha1').update(p).digest('hex').toUpperCase().slice(5))); if (n) found.set(p, n); }
      onProgress(++done / prints.size);
    }
  };
  await Promise.all(Array.from({ length: 6 }, work));
  return found;
}

/**
 * Saved passwords. One random key encrypts everything, addresses included. That key is stored wrapped, either by
 * the system keychain, or by a master password. With a master password the keychain copy is deleted, so
 * neither this file nor the user's login session is enough to read it.
 */
export class Vault {
  /** @param {{store, keychain: {available(): Promise<boolean>, encrypt(s): Promise<string>, decrypt(s): Promise<string>}, onChange}} deps */
  constructor({ store, keychain, onChange = () => {} }) {
    Object.assign(this, { store, keychain, onChange });
    this.key = null;
    this.data = null;
  }

  get name() { return 'Yggdrasil'; }
  get isOpen() { return !!this.data; }
  get exists() { return !!this.store.data.wraps; }
  get hasPassword() { return !!this.store.data.wraps?.pass; }

  /** Opens without asking if the keychain allows it, creating an empty vault if needed. Resolves to 'open', 'locked' or 'setup'. */
  open() {
    this.opening ??= this.tryOpen().finally(() => { this.opening = null; });
    return this.opening;
  }

  async tryOpen() {
    if (this.data) return 'open';
    const { wraps, box } = this.store.data;
    if (!wraps) {
      if (!(await this.keychain.available())) return 'setup'; // No safe place for the key, so it needs a master password.
      await this.create({ items: [], never: [] });
      return 'open';
    }
    if (!wraps.os) return 'locked';
    const key = Buffer.from(await this.keychain.decrypt(wraps.os), 'base64');
    if (this.data) return 'open';
    this.data = JSON.parse(unseal(key, box).toString('utf8'));
    this.key = key;
    return 'open';
  }

  /** Stores `data` under a new key held by the keychain. */
  async create(data) {
    const key = randomBytes(32);
    const os = await this.keychain.encrypt(key.toString('base64'));
    this.key = key;
    this.data = data;
    this.store.data = { v: 1, wraps: { os } };
    this.write();
  }

  async check(password) {
    const w = this.store.data.wraps?.pass;
    if (!w) return null;
    const key = await derive(String(password).normalize('NFKC'), Buffer.from(w.salt, 'base64'), 32, { N: w.N, r: w.r, p: w.p, maxmem: COST.maxmem });
    try { return unseal(key, w); } catch { return null; }
  }

  async unlock(password) {
    const key = await this.check(password);
    if (!key) return false;
    this.data ??= JSON.parse(unseal(key, this.store.data.box).toString('utf8'));
    this.key = key;
    this.onChange();
    return true;
  }

  lock() {
    if (!this.hasPassword || !this.data) return;
    this.key.fill(0);
    this.key = null;
    this.data = null;
    this.onChange();
  }

  /** Sets or changes the master password. Resolves to 'ok', 'short' or 'wrong'. */
  async setPassword(next, current) {
    if (typeof next !== 'string' || next.length < 8) return 'short';
    if (this.hasPassword) { if (!(await this.unlock(current ?? ''))) return 'wrong'; } else if (this.exists) await this.open();
    const params = { salt: randomBytes(16).toString('base64'), N: COST.N, r: COST.r, p: COST.p };
    const outer = await derive(next.normalize('NFKC'), Buffer.from(params.salt, 'base64'), 32, COST);
    // A new key, so an old copy of this file and its keychain entry can't open what's saved from now on.
    this.key = randomBytes(32);
    this.data ??= { items: [], never: [] };
    this.store.data = { v: 1, wraps: { pass: { ...params, ...seal(outer, this.key) } } };
    this.write();
    this.store.flush();
    this.onChange();
    return 'ok';
  }

  /** Hands the key back to the system keychain. Resolves to 'ok', 'wrong' or 'keychain'. */
  async removePassword(current) {
    if (!(await this.keychain.available())) return 'keychain';
    if (!(await this.unlock(current ?? ''))) return 'wrong';
    await this.create(this.data);
    this.onChange();
    return 'ok';
  }

  write() {
    this.store.data.box = seal(this.key, Buffer.from(JSON.stringify(this.data)));
    this.store.save();
  }
  changed() { this.write(); this.onChange(); }

  matches(origin) { return matching(this.data?.items ?? [], origin); }

  get(id) { return this.data?.items.find((i) => i.id === id); }
  secret(id) { return this.get(id)?.pass ?? null; }
  get nevers() { return this.data?.never ?? []; }

  /** The saved account a login on `origin` belongs to. Pages for changing a password often don't show the name. */
  known(origin, user) {
    const all = this.matches(origin);
    return all.find((i) => i.user === user) ?? (!user && all.length === 1 ? all[0] : undefined);
  }

  /** What saving this login would do: null, 'add' or 'update'. */
  verdict(origin, user, pass) {
    if (!this.data || !/^https?:\/\//.test(origin) || !pass || this.data.never.includes(origin)) return null;
    const same = this.known(origin, user);
    if (same) return same.pass === pass ? null : 'update';
    return 'add';
  }

  put({ id, url, user = '', pass }) {
    const origin = originOf(url);
    if (!this.data || !origin || !pass) return false;
    const old = id ? this.get(id) : this.known(origin, user);
    const now = Date.now();
    if (old) Object.assign(old, { user: user || (id ? '' : old.user), changed: old.pass === pass ? old.changed : now, leaks: old.pass === pass ? old.leaks : undefined, pass, ...(id && { origin }) });
    else this.data.items.push({ id: randomUUID(), origin, user, pass, changed: now, used: now });
    this.changed();
    return true;
  }

  import(rows) {
    let n = 0;
    for (const { url, user, pass } of rows) {
      const origin = originOf(url);
      if (!origin || !pass) continue;
      const same = this.data.items.find((i) => i.origin === origin && i.user === user);
      if (same) continue; // What's already here is newer than an export.
      this.data.items.push({ id: randomUUID(), origin, user, pass, changed: Date.now(), used: 0 });
      n++;
    }
    if (n) this.changed();
    return n;
  }

  touch(id) { const i = this.get(id); if (i) { i.used = Date.now(); this.write(); } }
  allow(origin) { this.data.never = this.data.never.filter((o) => o !== origin); this.changed(); }
  remove(id) { this.data.items = this.data.items.filter((i) => i.id !== id); this.changed(); }
  never(origin) { if (!this.data.never.includes(origin)) { this.data.never.push(origin); this.write(); } }

  /** For the interface. Never includes a password. */
  list() {
    if (!this.data) return [];
    const uses = Map.groupBy(this.data.items, (i) => i.pass);
    return this.data.items.map((i) => ({ id: i.id, origin: i.origin, user: i.user, changed: i.changed, reused: new Set(uses.get(i.pass).map((x) => siteOf(x.origin))).size > 1, weak: i.pass.length < 8, leaked: i.leaks > 0 }))
      .sort((a, b) => new URL(a.origin).hostname.replace(/^www\./, '').localeCompare(new URL(b.origin).hostname.replace(/^www\./, '')) || a.user.localeCompare(b.user));
  }
}
