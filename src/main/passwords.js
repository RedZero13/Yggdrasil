import { clipboard, dialog, powerMonitor, safeStorage } from 'electron';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { Vault, generatePassword, leaked } from './vault.js';
import { Elsewhere, Manager } from './managers.js';
import { parsePasswords, toPasswordsCsv } from '../shared/csv.js';
import { hostOf, siteOf } from '../shared/url.js';

const EXPIRES = 2 * 60_000;
const str = (v, max = 2000) => (typeof v === 'string' ? v.slice(0, max) : '');

export const keychain = {
  // On Linux without a keyring, Chromium "encrypts" with a key that is public knowledge.
  available: async () => process.env.YGG_KEYCHAIN !== 'off' && (await safeStorage.isAsyncEncryptionAvailable()) && (process.platform !== 'linux' || !['basic_text', 'unknown'].includes(safeStorage.getSelectedStorageBackend())),
  encrypt: async (text) => (await safeStorage.encryptStringAsync(text)).toString('base64'),
  decrypt: async (data) => (await safeStorage.decryptStringAsync(Buffer.from(data, 'base64'))).result,
};

let wipe;
/** Copies something private, and clears it a minute later unless something else was copied since. */
export function copySecret(text) {
  clipboard.writeText(text);
  clearTimeout(wipe);
  wipe = setTimeout(() => { if (clipboard.readText() === text) clipboard.clear(); }, 60_000);
}

/** Connects the vault to pages: which tabs have a sign-in form, what to fill, and when to offer to save. */
export class Passwords {
  constructor(browser, store, never) {
    this.browser = browser;
    const onChange = () => {
      for (const { tab } of browser.tabsByContents.values()) this.refresh(tab);
      browser.broadcast('passwords', null);
      browser.refreshAll();
    };
    this.vault = new Vault({ store, keychain, onChange });
    this.stores = { here: this.vault, '1password': new Manager('1password', { store: never, onChange }), bitwarden: new Manager('bitwarden', { store: never, onChange }), other: new Elsewhere() };
    this.changed = onChange;
  }

  /** Where passwords live: here, or in the manager the user chose. */
  get store() { return this.stores[this.browser.settings.get('passwords.where')]; }
  /** Another manager was chosen. What the last one had in memory goes. */
  moved() { for (const s of Object.values(this.stores)) if (s !== this.store) s.lock(); this.changed(); }
  get here() { return this.store === this.vault; }
  /** The vault holds addresses and cards even while passwords live elsewhere. */
  lock() { this.store.lock(); if (!this.here) this.vault.lock(); }


  start() {
    setInterval(() => {
      const minutes = this.browser.settings.get('passwords.lock');
      if (minutes && powerMonitor.getSystemIdleTime() >= minutes * 60) this.lock();
    }, 30_000);
    powerMonitor.on('lock-screen', () => this.lock());
    powerMonitor.on('suspend', () => this.lock());
  }

  // ── From pages. `frame` is Chromium's own account of who is speaking. ──

  /** Frames from other sites are ignored: an embedded page shouldn't be able to ask for, or offer, a login. */
  speaker(e) {
    const owner = this.browser.tabsByContents.get(e.sender.id);
    const frame = e.senderFrame;
    if (!owner || !frame || !/^https?:\/\//.test(frame.origin) || siteOf(frame.origin) !== siteOf(frame.top?.origin ?? '')) return null;
    return { ...owner, frame, origin: frame.origin };
  }

  async formChanged(e, form) {
    const from = this.speaker(e);
    if (!from) return;
    const { tab, win, frame, origin } = from;
    const same = tab.form?.frame.frameToken === frame.frameToken;
    if (form) tab.form = { frame, origin, password: form.password === true, fresh: form.fresh === true };
    else if (same) tab.form = null;
    else return;
    if (form && this.store.exists && !this.store.isOpen) await this.store.open().catch((err) => console.error('Passwords:', err.message));
    this.refresh(tab);
    win.changed();
    if (!tab.form?.password) this.offer(tab, win);
  }

  submitted(e, login) {
    const from = this.speaker(e);
    if (!from || from.win.isPrivate || !this.browser.settings.get('passwords.save')) return;
    const { tab, origin } = from;
    if (str(login?.pass)) tab.login = { origin, user: str(login.user).trim(), pass: str(login.pass), fresh: !!tab.form?.fresh, at: Date.now() };
  }

  /** A sign-in worked if the form is gone afterwards. */
  settled(tab, win) {
    clearTimeout(tab.settle);
    if (tab.login) tab.settle = setTimeout(() => { if (!tab.form?.password) this.offer(tab, win); }, 500);
  }

  async offer(tab, win) {
    const { login } = tab;
    tab.login = null;
    if (!login || Date.now() - login.at > EXPIRES) return;
    const state = await this.store.open().catch(() => 'locked');
    // While locked there's no telling whether it's already saved, so only a new account is worth asking about.
    const verdict = state === 'open' ? await this.store.verdict(login.origin, login.user, login.pass) : state === 'setup' || (login.fresh && state === 'locked') ? 'add' : null;
    if (!verdict || !win.get(tab.id)) return;
    tab.offer = { ...login, id: randomUUID(), verdict };
    setTimeout(() => { if (tab.offer?.at === login.at) { tab.offer = null; win.changed(); } }, EXPIRES);
    win.changed();
  }

  // ── To pages ──

  /** What the key button in the address bar should say about this tab. */
  refresh(tab) {
    const { form } = tab;
    if (!form) { tab.key = null; return; }
    const n = this.store.matches(form.origin).length;
    const locked = this.store.hasPassword && !this.store.isOpen;
    tab.key = n ? 'fill' : locked ? 'locked' : form.fresh ? 'new' : null;
  }

  accounts(win) {
    const { form } = win.current;
    const state = this.store.isOpen ? 'open' : this.store.hasPassword ? 'locked' : 'none';
    if (!form) return { state, items: [], fresh: false };
    return { state, host: hostOf(form.origin), fresh: form.fresh, items: this.store.matches(form.origin).map(({ id, user, origin }) => ({ id, user, origin, same: origin === form.origin })) };
  }

  send(win, data) {
    const { form } = win.current;
    try { form.frame.send('page:fill', { origin: form.origin, ...data }); } catch { return false; } // The frame has just gone.
    win.focusContent();
    return true;
  }

  async fill(win, id) {
    const { form } = win.current;
    const item = this.store.matches(win.current.form?.origin ?? '').find((i) => i.id === id);
    if (!item) return false;
    if (!win.isPrivate) this.store.touch(id);
    const pass = await this.secret(id);
    if (!pass || win.current.form !== form) return false; // Another manager can take a moment, and the page may have moved on.
    return this.send(win, { user: item.user, pass, fresh: false });
  }

  suggest(win) {
    const tab = win.current;
    if (!tab.form) return false;
    const pass = generatePassword();
    // Remembered now, in case the page never reports a submission.
    if (!win.isPrivate) tab.login = { origin: tab.form.origin, user: '', pass, fresh: true, at: Date.now() };
    return this.send(win, { pass, fresh: true });
  }

  async secret(id) { try { return await this.store.secret(id); } catch (err) { console.warn('Passwords:', err.message); return null; } }

  shortcut(win) {
    const { form, key } = win.current;
    const found = this.store.matches(form?.origin ?? '');
    if (!key && win.current.fields) win.sendFocused('forms');
    else if (key === 'fill' && found.length === 1) this.fill(win, found[0].id);
    else if (key) { win.ui.webContents.focus(); win.send('logins', null); } else win.send('notice', { text: 'No sign-in form or saved password for this page.' });
  }

  /** @returns 'ok', or what has to happen first: 'locked' or 'setup'. */
  async answer(win, tabId, what) {
    const tab = win.get(tabId);
    if (!tab?.offer) return 'ok';
    const { origin, user, pass } = tab.offer;
    if (what === 'save' || what === 'never') {
      const state = await this.store.open().catch(() => 'locked');
      if (state !== 'open' && what === 'save') return state;
      if (what === 'never') { if (state === 'open') this.store.never(origin); } else {
        const ok = await Promise.resolve(this.store.put({ url: origin, user, pass })).catch(() => false);
        win.send('notice', { text: ok ? (this.here ? 'Password saved.' : `Saved in ${this.store.name}.`) : `${this.store.name} didn’t save it. Try again from there.` });
      }
    }
    tab.offer = null;
    win.changed();
    return 'ok';
  }

  // ── The Passwords page ──

  async list() {
    const state = this.store.exists || !this.here ? await this.store.open().catch((err) => { console.error('Passwords:', err.message); return 'damaged'; }) : (await keychain.available()) ? 'open' : 'setup';
    return { state, master: this.store.hasPassword, items: this.store.list().map((i) => ({ ...i, icon: this.browser.icon(i.origin) })), never: this.store.nevers, manager: this.here ? null : this.store.about };
  }

  /** Looks for every saved password among known leaks. Resolves to how many were found, or null if it couldn't be done. */
  async checkLeaks(fetch) {
    if (!this.here || (await this.vault.open()) !== 'open') return null;
    const { items } = this.vault.data;
    try {
      const found = await leaked(items.map((i) => i.pass), fetch);
      if (!this.vault.isOpen) return null;
      for (const i of this.vault.data.items) i.leaks = found.get(i.pass) ?? 0;
      this.vault.changed();
      return this.vault.data.items.filter((i) => i.leaks).length;
    } catch (err) { console.warn('Leak check:', err.message); return null; }
  }

  async copy(id) {
    const pass = await this.secret(id);
    if (pass) copySecret(pass);
  }

  async save(entry) {
    if ((await this.store.open()) !== 'open') return false;
    const { id } = entry ?? {};
    const pass = str(entry?.pass) || (this.here ? this.store.get(id)?.pass : '');
    return this.store.put({ id: this.store.get(id) ? id : undefined, url: str(entry?.url).trim(), user: str(entry?.user).trim(), pass });
  }

  async import(win) {
    const r = await dialog.showOpenDialog(win.win, { filters: [{ name: 'Passwords (CSV)', extensions: ['csv'] }], properties: ['openFile'] });
    if (r.canceled) return null;
    return this.importFile(r.filePaths[0]);
  }

  async importFile(file) {
    if ((await this.vault.open()) !== 'open') return null;
    const rows = parsePasswords(fs.readFileSync(file, 'utf8'));
    return rows ? this.vault.import(rows) : -1;
  }

  async export(win) {
    if (!this.vault.isOpen) return;
    const r = await dialog.showSaveDialog(win.win, { defaultPath: 'passwords.csv' });
    if (!r.canceled && this.vault.isOpen) fs.writeFileSync(r.filePath, toPasswordsCsv(this.vault.data.items), { mode: 0o600 });
  }
}
