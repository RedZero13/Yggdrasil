import { dialog, powerMonitor } from 'electron';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { find, KINDS, purge, put, summary, toMarkdown } from '../shared/notes.js';
import { copySecret, keychain } from './passwords.js';
import { Vault } from './vault.js';

/**
 * Notes, memos and the journal. They have a vault of their own, so that unlocking passwords to sign in somewhere
 * doesn't also open a diary, and the other way round.
 */
export class Notes {
  constructor(browser, store) {
    this.browser = browser;
    this.vault = new Vault({ store, keychain, onChange: () => browser.broadcast('notes', null) });
  }

  start() {
    setInterval(() => {
      const minutes = this.browser.settings.get('notes.lock');
      if (minutes && powerMonitor.getSystemIdleTime() >= minutes * 60) this.vault.lock();
    }, 30_000);
    for (const e of ['lock-screen', 'suspend']) powerMonitor.on(e, () => this.vault.lock());
  }

  get items() { return this.vault.data?.items ?? []; }
  set items(list) { this.vault.data.items = list; }
  open() { return this.vault.open().catch((err) => { console.error('Notes:', err.message); return 'damaged'; }); }
  changed() { this.vault.changed(); this.browser.sync.soon(); }

  /** For the interface: never what's in a memo, and never a whole text. */
  async list(query = '') {
    // Looking doesn't make a store. Writing does.
    const state = this.vault.exists ? await this.open() : (await keychain.available()) ? 'open' : 'setup';
    if (state === 'open' && this.items.some((n) => n.gone)) {
      const left = purge(this.items);
      if (left.length !== this.items.length) { this.items = left; this.vault.write(); }
    }
    return { state, own: this.vault.hasPassword, items: find(this.items, query).map(summary) };
  }

  read(id) { const n = this.items.find((x) => x.id === id); return n ? { ...n } : null; }

  /** @returns the saved one's id, '' if there was nothing to keep, or null if it couldn't be saved */
  async save(entry) {
    if (!KINDS.includes(entry?.kind) || (await this.open()) !== 'open') return null;
    const kept = put(this.items, { ...entry, id: this.read(entry.id)?.id ?? (/^[0-9a-f-]{36}$/.test(entry.id) ? entry.id : randomUUID()) });
    if (kept) this.changed();
    return kept?.id ?? '';
  }

  remove(id) { this.mark(id, (n) => { n.gone = Date.now(); }); }
  restore(id) { this.mark(id, (n) => { delete n.gone; }); }
  pin(id, on) { this.mark(id, (n) => { if (on) n.pin = true; else delete n.pin; }); }
  mark(id, how) { const n = this.items.find((x) => x.id === id); if (n) { how(n); n.changed = Date.now(); this.changed(); } }
  /** For good. Only what's already deleted, or all of that. */
  erase(id) { if (!this.vault.isOpen) return; this.items = this.items.filter((n) => !n.gone || (id && n.id !== id)); this.changed(); }

  copy(id) { const n = this.read(id); if (n) copySecret(n.text); }

  async export(win) {
    if (!this.vault.isOpen) return;
    const r = await dialog.showSaveDialog(win.win, { defaultPath: 'notes.md' });
    if (!r.canceled && this.vault.isOpen) fs.writeFileSync(r.filePath, toMarkdown(this.items), { mode: 0o600 });
  }

  /** Keeps words picked on a page. While the notes are locked the words wait, in memory only. */
  async clip(win, { text, title, url }) {
    const entry = { kind: 'note', title: title.slice(0, 200), text: `${text}\n\n${/^https?:/.test(url) ? url : ''}`.trim() };
    if (await this.save(entry)) { win.send('notice', { text: 'Saved to Notes.', action: { label: 'Open', command: 'open.notes' } }); return; }
    this.waiting = entry;
    this.browser.commands.run('open.notes', win);
  }
  async resume() { const w = this.waiting; this.waiting = null; if (w) await this.save(w); }
}
