import { FIELDS, same, summary, tidyCard, tidyPerson, valuesFor } from '../shared/forms.js';
import { hostOf, siteOf } from '../shared/url.js';

const KINDS = { person: 'people', card: 'cards' };
const TIDY = { person: tidyPerson, card: tidyCard };
const secure = (origin) => /^(https:|http:\/\/(localhost|127\.0\.0\.1)(:|$))/.test(origin);

/**
 * Fills in addresses and payment cards. They live in the vault, next to the passwords and under the same key, wherever
 * passwords themselves are kept. Pages get nothing until a person picks an entry.
 */
export class Forms {
  constructor(browser, vault) { Object.assign(this, { browser, vault }); }

  on(key) { return this.browser.settings.get(`forms.${key}`); }
  all(kind) { return (this.vault.data && (this.vault.data[KINDS[kind]] ??= [])) || []; }

  // ── From pages. `frame` is Chromium's own account of who is speaking. ──

  /** Shops put card fields in a frame from their payment company, so those may come from elsewhere. Addresses may not. */
  speaker(e, kind) {
    const owner = this.browser.tabsByContents.get(e.sender.id);
    const frame = e.senderFrame;
    if (!KINDS[kind] || !owner || !frame || !/^https?:\/\//.test(frame.origin)) return null;
    if (kind === 'card' ? !secure(frame.origin) || !secure(frame.top?.origin ?? '') : siteOf(frame.origin) !== siteOf(frame.top?.origin ?? '')) return null;
    return { ...owner, frame, origin: frame.origin };
  }

  found(e, { kind, fields } = {}) {
    const from = this.on('fill') && this.speaker(e, kind);
    if (!from || !Array.isArray(fields)) return;
    from.tab.fields = { kind, frame: from.frame, origin: from.origin, names: [...new Set(fields.map((f) => FIELDS[f]).filter(Boolean))] };
    from.win.changed();
  }

  /** A form someone typed in was sent. */
  async sent(e, { kind, values } = {}) {
    const from = this.on('save') && this.speaker(e, kind);
    if (!from || from.win.isPrivate) return;
    const entry = TIDY[kind](values);
    if (!entry || (kind === 'person' && !entry.line1)) return;
    const { tab, win } = from;
    const state = this.vault.exists ? await this.vault.open().catch(() => 'locked') : 'new';
    if (state === 'open' && this.all(kind).some((x) => same(kind, x, entry) && (kind === 'person' || (x.month === entry.month && x.year === entry.year)))) return;
    const told = JSON.stringify([entry.number, entry.name, entry.line1]);
    if ((tab.toldForms ??= new Set()).has(told)) return;
    tab.toldForms.add(told);
    const { title } = summary(kind, entry);
    win.ask({
      tab, what: `forms-${kind}`, host: title, once: true, lasting: true, yes: 'Save', no: 'Not now',
      text: kind === 'card' ? 'can be saved for next time. Its security code won’t be.' : 'and this address can be saved for next time.',
      reply: async (yes) => {
        if (!yes) return;
        const next = await this.vault.open().catch(() => 'locked');
        if (next === 'open') { this.put(kind, entry); win.send('notice', { text: 'Saved. It’s in the Library, under Addresses and cards.' }); } else { this.waiting = { kind, entry }; win.sendFocused('unlockForms', next); }
      },
    });
  }

  // ── To pages ──

  async options(win) {
    const f = win.current.fields;
    if (!f) return null;
    const state = this.vault.exists ? await this.vault.open().catch(() => 'locked') : 'none';
    return { state, kind: f.kind, host: hostOf(f.origin), names: f.names, items: this.all(f.kind).toSorted((a, b) => (b.used ?? 0) - (a.used ?? 0)).map((i) => summary(f.kind, i)) };
  }

  fill(win, id) {
    const tab = win.current;
    const f = tab.fields;
    const item = f && this.all(f.kind).find((i) => i.id === id);
    if (!item) return false;
    if (!win.isPrivate) { item.used = Date.now(); this.vault.write(); }
    const message = { origin: f.origin, kind: f.kind, values: valuesFor(f.kind, item) };
    // Payment companies often give each card field a frame of its own.
    const frames = f.kind === 'card' ? tab.view.webContents.mainFrame.framesInSubtree.filter((x) => x.origin === f.origin) : [f.frame];
    for (const x of frames) try { x.send('page:fields-fill', message); } catch { /* It has just gone. */ }
    win.focusContent();
    return true;
  }

  // ── The page in the Library ──

  put(kind, entry) {
    const list = this.all(kind);
    const old = list.find((x) => (entry.id ? x.id === entry.id : same(kind, x, entry)));
    const { id: _, ...rest } = entry;
    if (old) Object.assign(old, rest, { changed: Date.now() }); else list.push({ id: crypto.randomUUID(), ...rest, used: 0, changed: Date.now() });
    this.vault.changed();
  }

  /** Finishes a save that had to wait for the vault. */
  resume() {
    if (this.waiting && this.vault.isOpen) this.put(this.waiting.kind, this.waiting.entry);
    this.waiting = null;
  }

  async save(kind, raw) {
    if (!KINDS[kind] || (await this.vault.open()) !== 'open') return false;
    const old = this.all(kind).find((x) => x.id === raw?.id);
    const entry = TIDY[kind](kind === 'card' && old && !raw.number ? { ...raw, number: old.number } : raw);
    if (!entry) return false;
    this.put(kind, { ...entry, id: old?.id });
    return true;
  }

  remove(kind, id) {
    if (!KINDS[kind] || !this.vault.isOpen) return;
    this.vault.data[KINDS[kind]] = this.all(kind).filter((x) => x.id !== id);
    this.vault.changed();
  }

  async list() {
    const { vault } = this;
    const state = await vault.open().catch(() => 'damaged');
    return { state, master: vault.hasPassword, people: this.all('person').map((i) => summary('person', i)), cards: this.all('card').map((i) => summary('card', i)) };
  }
}
