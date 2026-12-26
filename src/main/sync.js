import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { pairing } from '../shared/sync.js';
import { isLocal, str, Syncer, web } from '../shared/syncer.js';
import { keeper } from './sync-server.js';

// ── Where the sealed file is kept. Each place can `get` it and `put` it back if nobody else has since. ──

/** A folder that something else copies between devices: iCloud Drive, Dropbox, Google Drive, Syncthing, a USB stick. */
class Folder {
  constructor(dir, { id }) { Object.assign(this, { dir, id }); }
  /** Such services keep both when two devices write at once, under a longer name. All of them are read. */
  names() { return fs.readdirSync(this.dir).filter((f) => f.startsWith(`yggdrasil-${this.id}`) && f.endsWith('.sync')); }
  get file() { return path.join(this.dir, `yggdrasil-${this.id}.sync`); }
  async get() {
    const names = this.names(); // Throws if the folder isn't there, which mustn't look like an empty one.
    if (fs.existsSync(path.join(this.dir, `.yggdrasil-${this.id}.sync.icloud`))) throw new Error('iCloud Drive hasn’t downloaded the file yet.');
    this.extra = names.filter((n) => n !== path.basename(this.file));
    const data = names.map((n) => new Uint8Array(fs.readFileSync(path.join(this.dir, n))));
    return { data, tag: names.map((n) => fs.statSync(path.join(this.dir, n)).mtimeMs).join() };
  }
  async put(data, tag) {
    if (this.names().map((n) => fs.statSync(path.join(this.dir, n)).mtimeMs).join() !== tag) return false;
    fs.writeFileSync(`${this.file}.tmp`, data, { mode: 0o600 });
    fs.renameSync(`${this.file}.tmp`, this.file);
    for (const n of this.extra ?? []) fs.rmSync(path.join(this.dir, n), { force: true }); // Merged into this one.
    return true;
  }
}

/** This computer, which other devices on the same network reach while it's on. */
class Here extends Folder {
  constructor(dir, keys) { super(dir, keys); fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); }
  get file() { return path.join(this.dir, `${this.id}.sync`); }
  names() { return fs.readdirSync(this.dir).filter((f) => f === `${this.id}.sync`); }
}

/** Keeps this copy and the person's others in step. Off until it's set up, and nothing is sent anywhere before then. */
export class Sync extends Syncer {
  /** @param keychain where the code is locked away, as for passwords */
  constructor(browser, store, { keychain, dir, onStatus }) {
    super(browser, store);
    Object.assign(this, { keychain, dir, onStatus, system: process.platform });
  }

  get name() { return this.store.data.name || os.hostname().replace(/\.(local|lan|home)$/i, '') || 'This computer'; }
  async secret() {
    const { locked, plain } = this.store.data;
    return JSON.parse(locked ? await this.keychain.decrypt(locked) : plain);
  }
  async keep(secret) {
    this.safe = await this.keychain.available();
    const s = JSON.stringify(secret);
    Object.assign(this.store.data, this.safe ? { locked: await this.keychain.encrypt(s), plain: undefined } : { plain: s, locked: undefined });
    this.store.save();
  }

  async open() {
    this.safe = await this.keychain.available();
    const secret = await this.secret();
    this.keys = await this.keysFor(secret.code);
    this.place = this.makePlace(this.store.data.place, secret);
    if (this.store.data.place.kind === 'here') await this.listen();
  }

  makePlace({ kind, dir }, secret) {
    if (kind === 'folder') return new Folder(dir, this.keys);
    if (kind === 'here') return new Here(path.join(this.dir, 'kept'), this.keys);
    return this.placeAt(secret.web);
  }

  /** What to show so another device can join. */
  async invite() {
    const secret = await this.secret();
    const { kind } = this.store.data.place;
    const at = kind === 'here' ? this.addresses.map((a) => ({ url: a })) : kind === 'web' ? [secret.web] : [];
    return { kind, code: secret.code, link: at.length ? pairing(secret.code, at[0]) : '', at: at.map((a) => a.url) };
  }

  // ── This computer as the meeting place ──

  get addresses() {
    const port = this.server?.address()?.port;
    if (!port) return [];
    const found = Object.values(os.networkInterfaces()).flat().filter((a) => a.family === 'IPv4' && !a.internal && isLocal(a.address)).map((a) => a.address);
    if (!found.length && process.env.YGG_TEST) found.push('127.0.0.1');
    return found.map((a) => `http://${a}:${port}`);
  }
  listen() {
    this.hush();
    const answer = keeper(path.join(this.dir, 'kept'), { only: () => this.keys?.id });
    this.server = http.createServer((req, res) => {
      // Only this network's own devices, even if the router is set to let others in.
      if (!isLocal((req.socket.remoteAddress ?? '').replace(/^::ffff:/, '').replace(/^(.*:.*)$/, '[$1]'))) { res.destroy(); return; }
      answer(req, res).then(() => { if (req.method === 'PUT' && res.statusCode === 204) this.soon(500); }).catch(() => res.destroy());
    });
    Object.assign(this.server, { requestTimeout: 60_000, maxConnections: 40 });
    return new Promise((resolve, reject) => {
      this.server.once('error', (err) => reject(new Error(err.code === 'EADDRINUSE' ? 'Another program is using the port sync needs.' : err.message)));
      this.server.listen(this.store.data.port ?? 0, () => { this.store.data.port = this.server.address().port; this.store.save(); this.server.unref(); resolve(); });
    });
  }
  hush() { this.server?.close(); this.server?.closeAllConnections(); this.server = null; }

  /** Never from private windows. */
  openTabs() {
    return [...this.browser.windows].filter((w) => !w.isPrivate && !w.webapp).flatMap((w) => w.tabs).filter((t) => web(t.url)).slice(0, 200).map((t) => ({ url: t.url, title: str(t.title, 200) }));
  }

  status() {
    const { place, last } = this.store.data;
    return { on: this.isOn, busy: this.busy, problem: this.problem, last: last ?? null, name: this.name, others: this.others, safe: this.safe, place: place ? { kind: place.kind, at: place.kind === 'folder' ? place.dir : place.kind === 'web' ? place.host : this.addresses[0] ?? '' } : null };
  }
  tell() { this.onStatus?.(this.status()); }
}
