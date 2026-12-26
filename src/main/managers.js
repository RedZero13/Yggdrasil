import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { matching, originOf } from './vault.js';

const win = process.platform === 'win32';
// Apps opened from the Dock don't get the terminal's PATH, so the usual places are looked in too.
const PLACES = win ? [path.join(process.env.LOCALAPPDATA ?? '', 'Microsoft/WinGet/Links'), 'C:/Program Files/1Password CLI', 'C:/ProgramData/chocolatey/bin'] : ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', path.join(os.homedir(), '.local/bin'), '/snap/bin'];

function locate(name) {
  const dirs = [...(process.env.PATH ?? '').split(path.delimiter), ...PLACES].filter((d) => path.isAbsolute(d));
  return dirs.map((d) => path.join(d, win ? `${name}.exe` : name)).find((f) => { try { fs.accessSync(f, fs.constants.X_OK); return true; } catch { return false; } }) ?? null;
}

/** Runs a manager's own command. Secrets travel by its input or environment, never in arguments, which other programs can see. */
function run(file, args, { input = null, env = {}, timeout = 90_000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { stdio: [input === null ? 'ignore' : 'pipe', 'pipe', 'pipe'], env: { ...process.env, ...env }, timeout, windowsHide: true });
    const [out, err] = [[], []];
    let size = 0;
    child.stdout.on('data', (d) => { size += d.length; if (size > 100e6) child.kill(); else out.push(d); });
    child.stderr.on('data', (d) => err.push(d));
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve(Buffer.concat(out).toString('utf8')) : reject(new Error(Buffer.concat(err).toString('utf8').trim().slice(0, 300) || `It stopped with ${code}`))));
    if (input !== null) { child.stdin.on('error', () => {}); child.stdin.end(input); }
  });
}

/** 1Password's own command, `op`. The 1Password app asks for Touch ID or a password when it needs to. */
const onePassword = {
  name: '1Password',
  command: 'op',
  asks: false,
  steps: ['Install 1Password for this computer, and its command-line tool.', 'In 1Password, open Settings, Developer, and turn on “Integrate with 1Password CLI”.'],
  help: 'https://developer.1password.com/docs/cli/get-started/',
  async list(op) {
    const items = JSON.parse(await op(['item', 'list', '--categories', 'Login', '--format', 'json']));
    return items.flatMap((i) => (i.urls ?? []).map((u) => ({ id: i.id, url: u.href, user: i.additional_information === '—' ? '' : i.additional_information ?? '', changed: Date.parse(i.updated_at) || 0 })));
  },
  field(item, purpose) { return (item.fields ?? []).find((f) => f.purpose === purpose); },
  async secret(op, id) { return this.field(JSON.parse(await op(['item', 'get', id, '--format', 'json'])), 'PASSWORD')?.value ?? null; },
  async add(op, { url, user, pass }) {
    await op(['item', 'create', '-', '--format', 'json'], { input: JSON.stringify({ title: new URL(url).hostname.replace(/^www\./, ''), category: 'LOGIN', urls: [{ primary: true, href: url }], fields: [
      { id: 'username', type: 'STRING', purpose: 'USERNAME', label: 'username', value: user }, { id: 'password', type: 'CONCEALED', purpose: 'PASSWORD', label: 'password', value: pass }] }) });
  },
  async change(op, id, { user, pass }) {
    const item = JSON.parse(await op(['item', 'get', id, '--format', 'json']));
    const [u, p] = [this.field(item, 'USERNAME'), this.field(item, 'PASSWORD')];
    if (!p) throw new Error('That item has no password to change');
    p.value = pass;
    if (u && user) u.value = user;
    await op(['item', 'edit', id, '--format', 'json'], { input: JSON.stringify(item) });
  },
};

/** Bitwarden's own command, `bw`. Unlocking gives a key for this session, kept only in memory. */
const bitwarden = {
  name: 'Bitwarden',
  command: 'bw',
  asks: true,
  steps: ['Install Bitwarden’s command-line tool.', 'Open a terminal and run “bw login” once.'],
  help: 'https://bitwarden.com/help/cli/',
  async status(bw) { return JSON.parse(await bw(['status'])).status; },
  async unlock(bw, password) { return (await bw(['unlock', '--passwordenv', 'YGG_BW_PASSWORD', '--raw'], { env: { YGG_BW_PASSWORD: password } })).trim(); },
  async list(bw) {
    await bw(['sync'], { timeout: 20_000 }).catch(() => {}); // Offline, the copy already here will do.
    return JSON.parse(await bw(['list', 'items'])).filter((i) => i.type === 1).flatMap((i) => (i.login?.uris ?? []).map((u) => ({ id: i.id, url: u.uri, user: i.login.username ?? '', changed: Date.parse(i.login.passwordRevisionDate ?? i.revisionDate) || 0 })));
  },
  async secret(bw, id) { return JSON.parse(await bw(['get', 'item', id])).login?.password ?? null; },
  async add(bw, { url, user, pass }) {
    const item = { type: 1, name: new URL(url).hostname.replace(/^www\./, ''), notes: null, favorite: false, fields: [], login: { uris: [{ match: null, uri: url }], username: user, password: pass, totp: null }, reprompt: 0 };
    await bw(['create', 'item'], { input: Buffer.from(JSON.stringify(item)).toString('base64') });
  },
  async change(bw, id, { user, pass }) {
    const item = JSON.parse(await bw(['get', 'item', id]));
    item.login.password = pass;
    if (user) item.login.username = user;
    await bw(['edit', 'item', id], { input: Buffer.from(JSON.stringify(item)).toString('base64') });
  },
  async lock(bw) { await bw(['lock']); },
};

const DRIVERS = { '1password': onePassword, bitwarden };

/**
 * Stands in for the Vault when passwords live in another manager. Only names and addresses are held here, in memory.
 * A password is read at the moment it's filled, and nothing is written to Yggdrasil's own files but the sites never to ask on.
 */
export class Manager {
  constructor(id, { store, onChange }) {
    this.driver = DRIVERS[id];
    Object.assign(this, { id, store, onChange, items: null, session: null, problem: '' });
  }

  get name() { return this.driver.name; }
  get isOpen() { return !!this.items; }
  get exists() { return true; }
  get hasPassword() { return true; } // It can be locked.
  get file() { return locate(this.driver.command); }

  call(args, options = {}) {
    const env = { ...options.env, ...(this.session && { BW_SESSION: this.session }), ...(this.id === 'bitwarden' && { BW_NOINTERACTION: 'true' }) };
    return run(this.file, args, { ...options, env });
  }
  get op() { return (args, options) => this.call(args, options); }

  /** Looks without making anyone type or touch: 'open', 'locked' or 'missing'. */
  async open() { return this.items ? 'open' : this.file ? 'locked' : 'missing'; }

  /** 1Password asks in its own window. Bitwarden's password is typed into Yggdrasil and handed straight on. */
  unlock(password = '') {
    this.unlocking ??= this.tryUnlock(password).finally(() => { this.unlocking = null; });
    return this.unlocking;
  }
  async tryUnlock(password) {
    if (!this.file) return false;
    this.problem = '';
    try {
      if (this.driver.unlock) {
        if ((await this.driver.status(this.op)) === 'unauthenticated') { this.problem = 'Run “bw login” in a terminal first.'; return false; }
        this.session = await this.driver.unlock(this.op, password);
      }
      await this.load();
      return true;
    } catch (err) {
      this.session = null;
      this.problem = /master password/i.test(err.message) ? 'That password isn’t right.' : `${this.name} says: ${err.message.replace(/^\[ERROR\] [\d/ :]+/, '')}`;
      return false;
    }
  }

  async load() {
    this.items = (await this.driver.list(this.op)).flatMap((i) => { const origin = originOf(i.url ?? ''); return origin ? [{ id: i.id, origin, user: i.user, changed: i.changed, used: 0 }] : []; });
    this.onChange();
  }

  lock() {
    if (!this.items) return;
    if (this.driver.lock && this.session) this.driver.lock(this.op).catch(() => {});
    this.items = null;
    this.session = null;
    this.onChange();
  }

  matches(origin) {
    const seen = new Set();
    return matching(this.items ?? [], origin).filter((i) => !seen.has(i.id) && seen.add(i.id));
  }
  known(origin, user) {
    const all = this.matches(origin);
    return all.find((i) => i.user === user) ?? (!user && all.length === 1 ? all[0] : undefined);
  }
  get(id) { return this.items?.find((i) => i.id === id); }
  secret(id) { return this.get(id) ? this.driver.secret(this.op, id) : null; }

  /** Comparing needs the saved password, so it's read and dropped again. */
  async verdict(origin, user, pass) {
    if (!this.items || !/^https?:\/\//.test(origin) || !pass || this.nevers.includes(origin)) return null;
    const same = this.known(origin, user);
    if (!same) return 'add';
    return (await this.driver.secret(this.op, same.id)) === pass ? null : 'update';
  }

  async put({ id, url, user = '', pass }) {
    const origin = originOf(url);
    if (!this.items || !origin) return false;
    const old = id ? this.get(id) : this.known(origin, user);
    const word = pass || (old && await this.driver.secret(this.op, old.id));
    if (!word) return false;
    if (old) await this.driver.change(this.op, old.id, { user, pass: word }); else await this.driver.add(this.op, { url: origin, user, pass: word });
    await this.load();
    return true;
  }

  touch(id) { const i = this.get(id); if (i) i.used = Date.now(); }
  get nevers() { return this.store.data; }
  never(origin) { if (!this.nevers.includes(origin)) { this.nevers.push(origin); this.store.save(); } }
  allow(origin) { this.store.data = this.nevers.filter((o) => o !== origin); this.store.save(); this.onChange(); }
  /** Deleting is left to the manager, which has a bin and a history. */
  remove() {}

  list() {
    const seen = new Set();
    return (this.items ?? []).filter((i) => !seen.has(i.id) && seen.add(i.id)).map(({ id, origin, user, changed }) => ({ id, origin, user, changed }))
      .sort((a, b) => new URL(a.origin).hostname.replace(/^www\./, '').localeCompare(new URL(b.origin).hostname.replace(/^www\./, '')) || a.user.localeCompare(b.user));
  }
  get about() { return { id: this.id, name: this.name, asks: this.driver.asks, steps: this.driver.steps, help: this.driver.help, problem: this.problem }; }
}

/** When an extension looks after passwords, Yggdrasil keeps out of the way. */
export class Elsewhere {
  about = { id: 'other', name: 'your password manager', asks: false, steps: [], help: '', problem: '' };
  isOpen = false; exists = false; hasPassword = false; nevers = [];
  async open() { return 'other'; }
  async unlock() { return false; }
  lock() {}
  matches() { return []; }
  get() {}
  secret() { return null; }
  async verdict() { return null; }
  async put() { return false; }
  touch() {} never() {} allow() {} remove() {}
  list() { return []; }
}
