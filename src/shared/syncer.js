// Keeping devices in step. The same on computers and phones, which each add where the file is kept and where the code is locked away.
import { changes, joinTexts, keysFrom, mark, merge, newCode, readPairing, seal, unseal } from './sync.js';
import { isValid } from './settings.js';
import * as notes from './notes.js';
import * as collections from './collections.js';
import { tidyCard, tidyPerson } from './forms.js';

export const MINUTE = 60_000;
const DAY = 86_400_000;
const VISITS = [60 * DAY, 4000]; // How much history is shared, when it is.
export const str = (v, max = 4000) => (typeof v === 'string' ? v.slice(0, max) : '');
export const web = (u) => { try { return /^https?:$/.test(new URL(u).protocol) && u.length < 8000; } catch { return false; } };
/** Things that suit one screen or one machine stay on it, and nothing that weakens protection is ever taken from another device. */
const SHARED = /^(look\.(theme|hue|tint|frame|font|radius|contrast|still)|home\.(clock|name|scene|clocks|modules)|search\.(engine|custom)|focus\.|reader\.|tabs\.position|speak\.rate)/;
export const isLocal = (host) => /^(localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|169\.254\.\d+\.\d+|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+|\[(::1|f[cd][0-9a-f:]+|fe80[0-9a-f:%]+)\]|[^.]+|.+\.(local|lan|ts\.net))$/i.test(host);

/** A WebDAV folder such as Nextcloud's, another copy of Yggdrasil, or server/sync.mjs. */
export class Web {
  /** @param ask what makes requests, if not fetch */
  constructor({ url, user, pass }, { id, token }, ask = (...a) => fetch(...a)) {
    this.fetch = ask;
    const at = new URL(url);
    if (at.protocol !== 'https:' && !isLocal(at.hostname)) throw new Error('That address needs https.');
    this.url = `${at.origin}${at.pathname.replace(/\/$/, '')}/${user ? `yggdrasil-${id}.sync` : id}`;
    this.auth = user ? `Basic ${btoa(String.fromCharCode(...new TextEncoder().encode(`${user}:${pass}`)))}` : `Bearer ${token}`;
  }
  async ask(method, headers = {}, body = undefined) {
    // A redirect would hand the password to somewhere else.
    try { return await this.fetch(this.url, { method, body, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(30_000), headers: { authorization: this.auth, ...headers } }); } catch { throw new Error('That place can’t be reached right now.'); }
  }
  static check(r) {
    if (r.status === 401 || r.status === 403) throw new Error('That place didn’t accept the name and password.');
    if (r.status === 507 || r.status === 413) throw new Error('That place is full.');
    throw new Error(`That place answered with ${r.status}.`);
  }
  async get() {
    const r = await this.ask('GET');
    if (r.status === 404) return { data: [], tag: null };
    if (!r.ok) Web.check(r);
    return { data: [new Uint8Array(await r.arrayBuffer())], tag: /^"/.test(r.headers.get('etag')) ? r.headers.get('etag') : '' };
  }
  async put(data, tag) {
    const r = await this.ask('PUT', { 'content-type': 'application/octet-stream', ...(tag ? { 'if-match': tag } : tag === null ? { 'if-none-match': '*' } : {}) }, data);
    if (r.status === 412) return false;
    if (!r.ok) Web.check(r);
    return true;
  }
}

// ── What is shared. Each kind says what's here, and takes what came from elsewhere. ──

const tidyMark = (v) => ({ url: v.url, title: str(v.title, 200) || v.url, at: Number(v.at) || Date.now(), home: !!v.home, ...(v.folder && { folder: str(v.folder, 300) }) });

function kinds(b, sync) {
  const { saved, settings, history } = b;
  const list = (name, prefix, of, make) => ({
    here: () => saved.data[name].map((x) => [prefix + (x.url ?? x.id), { v: of(x) }]),
    take: (key, v) => {
      const id = key.slice(prefix.length);
      const at = saved.data[name].findIndex((x) => (x.url ?? x.id) === id);
      if (v === undefined) { if (at >= 0) saved.data[name].splice(at, 1); return; }
      const made = make(id, v);
      if (!made) return;
      if (at >= 0) Object.assign(saved.data[name][at], made); else saved.data[name].push({ id: crypto.randomUUID(), ...made });
      if (name !== 'tasks') saved.data[name].sort((x, y) => (y.at ?? 0) - (x.at ?? 0));
    },
  });
  return {
    bookmarks: { prefix: 'mark:', ...list('bookmarks', 'mark:', ({ title, at, home, folder }) => ({ title, at, home, ...(folder && { folder }) }), (url, v) => web(url) && tidyMark({ ...v, url })) },
    later: { prefix: 'later:', on: 'bookmarks', ...list('later', 'later:', ({ title, at }) => ({ title, at }), (url, v) => web(url) && { url, title: str(v.title, 300) || url, at: Number(v.at) || Date.now() }) },
    collections: {
      prefix: 'set-of:', on: 'bookmarks',
      here: () => (saved.data.collections ?? []).map((c) => [`set-of:${c.id}`, { v: c }]),
      take: (key, v) => {
        const id = key.slice(7);
        const all = (saved.data.collections ??= []);
        const at = all.findIndex((c) => c.id === id);
        const c = v && collections.tidy(v);
        if (v && c?.id !== id) return;
        if (!c) { if (at >= 0) all.splice(at, 1); } else if (at >= 0) all[at] = c; else all.push(c);
      },
      join: (a, b) => collections.join(a, b),
    },
    tasks: { prefix: 'task:', ...list('tasks', 'task:', ({ text, due, done }) => ({ text, due: due ?? null, done: !!done }), (id, v) => str(v.text) && { id, text: str(v.text, 500), due: Number.isFinite(v.due) ? v.due : null, done: !!v.done }) },
    note: { prefix: 'note', on: 'tasks', here: () => (saved.data.note ? [['note', { v: saved.data.note }]] : []), take: (_k, v) => { saved.data.note = str(v, 500_000); }, join: (a, b) => joinTexts(a, b) },
    notes: {
      prefix: 'memo:',
      ready: () => sync.safe && !!b.notes?.vault.isOpen,
      // As with passwords, nothing about what was written is noted outside the vault.
      here: () => b.notes.items.map((n) => [`memo:${n.id}`, { v: n, m: String(n.changed) }]),
      mark: (v) => String(v.changed),
      take: (key, v) => {
        const id = key.slice(5);
        const n = v && notes.tidy(v);
        if (v && n?.id !== id) return;
        b.notes.items = [...b.notes.items.filter((x) => x.id !== id), ...(n ? [n] : [])];
      },
      done: () => b.notes.vault.changed(),
      join: (a, b) => notes.join(a, b),
    },
    settings: {
      prefix: 'set:',
      here: () => Object.entries(settings.store.data).filter(([k]) => SHARED.test(k)).map(([k, v]) => [`set:${k}`, { v }]),
      take: (key, v) => {
        const k = key.slice(4);
        if (!SHARED.test(k)) return;
        if (v === undefined) delete settings.store.data[k]; else if (isValid(k, v)) settings.set(k, v); else return;
        settings.store.save();
        b.applySettings(k);
      },
    },
    history: {
      prefix: 'visit:',
      // Clearing it at the end of each session here shouldn't clear it everywhere.
      ready: () => settings.get('privacy.history') && !settings.get('privacy.clear'),
      here: () => Object.entries(history.entries).filter(([, e]) => e.at > Date.now() - VISITS[0]).sort(([, x], [, y]) => y.at - x.at).slice(0, VISITS[1]).map(([url, { t, n, at }]) => [`visit:${url}`, { v: { t, n, at } }]),
      still: (key) => !!history.entries[key.slice(6)],
      take: (key, v) => {
        const url = key.slice(6);
        if (v === undefined) delete history.entries[url];
        else if (web(url) && Number.isFinite(v.at) && Number.isFinite(v.n) && v.at > Date.now() - VISITS[0]) history.entries[url] = { t: str(v.t), n: v.n, at: Math.min(v.at, Date.now()) };
      },
      done: () => { history.trim(); history.store.save(); },
    },
    passwords: {
      prefix: 'login:',
      ready: () => sync.safe && b.passwords.here && b.passwords.vault.isOpen,
      // The fingerprint is only the time of change, so nothing about the password itself is written outside the vault.
      here: () => b.passwords.vault.data.items.map((i) => [`login:${i.origin}\n${i.user}`, { v: { pass: i.pass, changed: i.changed }, m: String(i.changed) }]),
      mark: (v) => String(v.changed),
      take: (key, v) => {
        const [origin, user] = key.slice(6).split('\n');
        const { items } = b.passwords.vault.data;
        const at = items.findIndex((i) => i.origin === origin && i.user === user);
        if (v === undefined) { if (at >= 0) items.splice(at, 1); } else if (web(origin) && str(v.pass)) {
          const item = { origin: new URL(origin).origin, user: str(user, 300), pass: str(v.pass), changed: Number(v.changed) || Date.now() };
          if (at >= 0) Object.assign(items[at], item); else items.push({ id: crypto.randomUUID(), used: 0, ...item });
        }
      },
      done: () => b.passwords.vault.changed(),
    },
    forms: {
      prefix: 'form:', on: 'passwords',
      ready: () => sync.safe && b.passwords.vault.isOpen,
      here: () => ['people', 'cards'].flatMap((kind) => (b.passwords.vault.data[kind] ?? []).map(({ used: _, ...i }) => [`form:${kind}\n${i.id}`, { v: i, m: String(i.changed) }])),
      mark: (v) => String(v.changed),
      take: (key, v) => {
        const [kind, id] = key.slice(5).split('\n');
        if (!['people', 'cards'].includes(kind) || !id) return;
        const list = (b.passwords.vault.data[kind] ??= []);
        const at = list.findIndex((i) => i.id === id);
        if (v === undefined) { if (at >= 0) list.splice(at, 1); return; }
        const tidy = kind === 'cards' ? tidyCard(v.number ? { ...v, month: String(v.month), year: String(v.year) } : v) : tidyPerson(v);
        if (!tidy) return;
        const item = { ...tidy, id, changed: Number(v.changed) || Date.now() };
        if (at >= 0) Object.assign(list[at], item); else list.push({ used: 0, ...item });
      },
      done: () => b.passwords.vault.changed(),
    },
    tabs: {
      prefix: 'tabs:',
      handled: (key) => key === `tabs:${sync.device}`,
      here: () => [[`tabs:${sync.device}`, { v: sync.openTabs() }]],
      take: () => {},
    },
    apps: { prefix: 'app:', ready: () => b.suite.ready ?? true, join: (x, y, key) => b.suite.join?.(key, x, y), here: () => b.suite.shares?.() ?? [], take: (key, v) => b.suite.takes?.(key, v), done: () => b.suite.took?.() },
  };
}

/**
 * Off until it's set up, and nothing is sent anywhere before then. A device's own version provides `name`, `open()`,
 * `keep(secret)`, `openTabs()`, `status()` and `tell()`.
 */
export class Syncer {
  type = 'computer';
  system = '';
  constructor(browser, store) {
    Object.assign(this, { browser, store, keys: null, safe: false, problem: '', busy: false, others: [] });
    this.kinds = kinds(browser, this);
    store.data.device ??= crypto.randomUUID().slice(0, 8);
  }

  get isOn() { return !!this.store.data.place; }
  get device() { return this.store.data.device; }
  wants(kind) { return this.browser.settings.get(`sync.${this.kinds[kind].on ?? kind}`); }

  hush() {}
  keysFor(code) { return keysFrom(code); }
  placeAt(secret, ask) { return new Web(secret, this.keys, ask); }

  /** What was synced before but has since gone from this device, file and all, is fetched again. It must never look deleted. */
  recover() {
    const { saved, settings, history, passwords, notes: kept, suite } = this.browser;
    const gone = [[saved, ['mark:', 'later:', 'set-of:', 'task:', 'note']], [settings?.store, ['set:']], [history?.store, ['visit:']], [passwords?.vault?.store, ['login:', 'form:']], [kept?.vault?.store, ['memo:']], [suite, ['app:']]].filter(([x]) => x?.lost).flatMap(([, p]) => p);
    const { seen } = this.store.data;
    if (seen && gone.length) this.store.data.seen = Object.fromEntries(Object.entries(seen).filter(([k]) => !gone.some((p) => (p === 'note' ? k === p : k.startsWith(p)))));
  }

  async start() {
    if (!this.isOn) return;
    this.recover();
    try { await this.open(); } catch (err) { this.problem = `Sync couldn’t start. ${err.message}`; this.tell(); return; }
    this.soon(8000);
    this.timer = setInterval(() => this.now(), 5 * MINUTE);
  }

  // ── Setting up ──

  /** @param place { kind: 'here' } | { kind: 'folder', dir } | { kind: 'web', url, user, pass }  @returns '' or what went wrong */
  async setUp({ kind, dir, url, user = '', pass = '', join = '' }) {
    const told = join ? readPairing(join) : { code: newCode(), place: null };
    if (!told) return 'That code isn’t complete. Check it against the other device.';
    if (join && !kind) { if (!told.place) return 'That code doesn’t say where the file is kept. Choose the same place as on the other device.'; kind = 'web'; ({ url, user, pass } = told.place); }
    if (join && kind === 'here') return 'On this device, choose the address shown on the other one.';
    const before = structuredClone(this.store.data);
    try {
      this.store.data = { device: before.device, name: before.name, place: { kind, ...(dir && { dir }) }, seen: null };
      await this.keep({ code: told.code, ...(kind === 'web' && { web: { url: str(url).trim(), user: str(user), pass: str(pass) } }) });
      await this.open();
      if (kind === 'web') this.store.data.place.host = new URL(url).host;
      const { data } = await this.place.get();
      if (join && !data.length) throw new Error('Nothing is there yet with that code. Sync the other device first, then try again.');
      for (const d of data) await unseal(this.keys.lock, d).catch(() => { throw new Error('The file there was made with another code.'); });
    } catch (err) {
      this.hush();
      this.store.data = before;
      this.store.save();
      return err.code === 'ERR_INVALID_URL' ? 'That isn’t a web address.' : err.message;
    }
    clearInterval(this.timer);
    this.timer = setInterval(() => this.now(), 5 * MINUTE);
    await this.now();
    return this.problem;
  }

  /** @param everywhere also deletes the shared file, which stops the other devices too */
  async stop(everywhere = false) {
    if (everywhere && this.place) {
      // The others would only put a missing file back, so they're told instead.
      const { tag } = await this.place.get();
      await this.place.put(await seal(this.keys.lock, { items: { closed: { at: Date.now(), by: this.device, v: true } } }), tag);
    }
    this.hush();
    clearInterval(this.timer);
    clearTimeout(this.next);
    this.store.data = { device: crypto.randomUUID().slice(0, 8), name: this.store.data.name };
    this.store.save();
    Object.assign(this, { keys: null, place: null, others: [], problem: '' });
    this.tell();
  }

  // ── Syncing ──

  /** Something changed. Changes made close together go in one go. */
  soon(ms = 15_000) { if (this.isOn && this.keys) { clearTimeout(this.next); this.next = setTimeout(() => this.now(), ms); } }

  now() {
    if (!this.isOn || !this.keys) return Promise.resolve();
    this.going ??= this.round().then(() => { if (!this.isOn) return; this.problem = ''; this.store.data.last = Date.now(); this.store.save(); }, (err) => { this.problem = err.message; }).finally(() => { this.going = null; this.busy = false; this.tell(); });
    return this.going;
  }

  async round() {
    this.busy = true;
    this.tell();
    const { place } = this;
    if (this.wants('passwords') && this.browser.passwords.vault.exists) await this.browser.passwords.vault.open().catch(() => {});
    if (this.wants('notes') && this.browser.notes?.vault.exists) await this.browser.notes.vault.open().catch(() => {});
    for (let i = 0; i < 6; i++) {
      const { data, tag } = await place.get();
      let remote = { items: {} };
      for (const d of data) remote = merge(remote, await unseal(this.keys.lock, d).catch(() => { throw new Error('The shared file couldn’t be opened. It may have been made with another code.'); }));
      if (this.place !== place) return; // Turned off meanwhile.
      if (remote.items.closed?.v) { await this.stop(); this.problem = 'Sync was turned off from another device. Everything already here stays.'; return; }
      const plan = this.reconcile(remote);
      const { doc } = plan;
      const same = Object.keys(doc.items).length === Object.keys(remote.items).length && Object.entries(doc.items).every(([k, x]) => remote.items[k]?.at === x.at && remote.items[k].by === x.by);
      if (same || await place.put(await seal(this.keys.lock, doc), tag)) {
        this.take(plan);
        this.browser.settle?.(); // What arrived is on the disk before the note that it did. The other way round, a power cut would make it look deleted here.
        this.store.save();
        return;
      }
      await new Promise((r) => { setTimeout(r, 100 + Math.random() * 400 * (i + 1)); }); // Someone else was faster.
    }
    throw new Error('Other devices kept changing the file. Trying again soon.');
  }

  /** Works out what everyone should have, without changing anything here yet. */
  reconcile(remote) {
    const { seen } = this.store.data;
    const active = Object.entries(this.kinds).filter(([k, x]) => this.wants(k) && (x.ready?.() ?? true)).map(([, x]) => x);
    /** The kind a key belongs to, if this device looks after it right now. */
    const kindOf = (key) => active.find((x) => key.startsWith(x.prefix) && (x.handled?.(key) ?? true));
    const look = () => new Map(active.flatMap((x) => x.here()));
    const here = look();
    const by = this.device;
    const mine = changes(here, seen, { by, remote, handled: (k) => !!kindOf(k), still: (k) => kindOf(k).still?.(k) ?? false });
    // Writing changed in two places is joined, not chosen.
    for (const [k, a] of Object.entries(mine.items)) {
      const { join } = kindOf(k) ?? {};
      const [b, old] = [remote.items[k], seen?.[k]];
      const v = join && a.v && b?.v && mark(a.v) !== mark(b.v) && b.at !== old?.at && a.at !== old?.at && join(b.v, a.v, k);
      if (v) mine.items[k] = { at: Math.max(Date.now(), b.at + 1), by, v };
    }
    const doc = merge(remote, mine);
    for (const [k, x] of Object.entries(doc.items)) if (k.startsWith('visit:') && (x.v?.at ?? x.at) < Date.now() - 1.5 * VISITS[0]) delete doc.items[k];
    doc.items[`device:${by}`] = this.introduce(remote.items[`device:${by}`]);
    return { doc, here, look, kindOf };
  }

  /** Written only when a day has passed or it has a new name, so that idle devices don't keep each other busy. */
  introduce(old) {
    const v = { name: this.name, kind: this.type, system: this.system };
    return old?.v && old.v.name === v.name && Date.now() - old.at < DAY ? old : { at: Date.now(), by: this.device, v };
  }

  take({ doc, here, look, kindOf }) {
    const touched = new Set();
    for (const [key, { v }] of Object.entries(doc.items)) {
      const kind = kindOf(key);
      const mine = here.get(key)?.v;
      if (!kind || (v === undefined ? !here.has(key) : mine !== undefined && mark(mine) === mark(v))) continue;
      try { kind.take(key, v); touched.add(kind); } catch (err) { console.warn('Sync:', err.message); }
    }
    for (const kind of touched) kind.done?.();
    const names = new Map(Object.entries(doc.items).filter(([k, x]) => k.startsWith('device:') && x.v).map(([k, x]) => [k.slice(7), x]));
    this.others = [...names].filter(([id]) => id !== this.device).map(([id, x]) => {
      const tabs = doc.items[`tabs:${id}`];
      return { id, name: str(x.v.name, 60) || 'Another device', kind: x.v.kind === 'phone' ? 'phone' : 'computer', at: Math.max(x.at, tabs?.at ?? 0), tabs: (Array.isArray(tabs?.v) ? tabs.v : []).filter((t) => web(t?.url)).slice(0, 200).map((t) => ({ url: t.url, title: str(t.title, 200) || t.url })) };
    }).sort((x, y) => y.at - x.at);
    // Only what this device really has is remembered. Something it couldn't use, such as a newer version's setting, would
    // otherwise look like something deleted here.
    const now = look();
    const seen = this.store.data.seen ?? {};
    this.store.data.seen = Object.fromEntries(Object.entries(doc.items).flatMap(([k, { at, by, v }]) => {
      const kind = kindOf(k);
      if (!kind) return seen[k] ? [[k, seen[k]]] : [];
      if (v === undefined) return [[k, { at, by, m: null }]];
      return here.has(k) || now.has(k) || kind.still?.(k) ? [[k, { at, by, m: kind.mark?.(v) ?? mark(v) }]] : [];
    }));
    if (touched.size) { this.browser.savedChanged(); this.browser.refreshAll(); if (touched.has(this.kinds.settings)) this.browser.broadcast('settings', this.browser.settings.all()); }
  }

  /** Takes a lost or sold device off the list. It still has the code, so starting over is what shuts it out. */
  async forget(id) {
    if (!/^[0-9a-f]{8}$/.test(id) || id === this.device || !this.place) return;
    const { place } = this;
    for (let i = 0; i < 5; i++) {
      const { data, tag } = await place.get();
      let doc = { items: {} };
      for (const d of data) doc = merge(doc, await unseal(this.keys.lock, d));
      for (const k of [`device:${id}`, `tabs:${id}`]) if (doc.items[k]) doc.items[k] = { at: Math.max(Date.now(), doc.items[k].at + 1), by: this.device };
      if (await place.put(await seal(this.keys.lock, doc), tag)) break;
    }
    await this.now();
  }
}
