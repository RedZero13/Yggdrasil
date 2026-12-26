import { clipboard } from 'electron';
import { asText, join, MOST, tidy, tidyItem } from '../shared/collections.js';
import { say } from './language.js';

const str = (v, max) => String(v ?? '').slice(0, max);
const web = (u) => /^https?:/.test(u ?? '');

/** Named sets of pages. Kept with bookmarks, and synced with them. */
export class Collections {
  constructor(browser) { this.browser = browser; }
  get list() { return (this.browser.saved.data.collections ??= []); }
  get(id) { return this.list.find((c) => c.id === id); }
  name(c) { return c.name || say('Unnamed collection'); }
  save(c) { if (c) c.changed = Date.now(); this.browser.savedChanged(); }

  /** Adds pages to one, or to a new one. A page already in it isn't added twice. @returns its id */
  add(w, id, pages, name = '') {
    let c = this.get(id);
    if (id && !c) return null;
    if (!c) { c = tidy({ name, items: [] }); this.list.unshift(c); }
    const have = new Set(c.items.map((x) => x.url));
    const fresh = pages.filter((p) => web(p.url) && !have.has(p.url) && have.add(p.url)).map((p) => tidyItem({ url: this.browser.clean(p.url), title: p.title })).slice(0, MOST - c.items.length);
    c.items.push(...fresh);
    this.save(c);
    w?.send('notice', { text: !fresh.length ? `Already in ${this.name(c)}.` : fresh.length === 1 ? `Added to ${this.name(c)}.` : `${fresh.length} pages added to ${this.name(c)}.`, action: { label: 'Show', command: 'open.collections' } });
    return c.id;
  }
  edit(id, { name, note }) {
    const c = this.get(id);
    if (!c) return;
    if (name !== undefined) c.name = str(name, 100).trim();
    if (note !== undefined) { if (str(note, 10_000).trim()) c.note = str(note, 10_000); else delete c.note; }
    this.save(c);
  }
  editItem(id, item, { note, by, gone }) {
    const c = this.get(id);
    const at = c?.items.findIndex((x) => x.id === item) ?? -1;
    if (at < 0) return;
    if (gone) c.items.splice(at, 1);
    else if (note !== undefined) { if (str(note, 4000).trim()) c.items[at].note = str(note, 4000); else delete c.items[at].note; } else if (by === -1 || by === 1) { const to = Math.min(c.items.length - 1, Math.max(0, at + by)); c.items.splice(to, 0, ...c.items.splice(at, 1)); }
    this.save(c);
  }
  /** Gone at once, and back again with Undo. */
  remove(w, id) {
    const at = this.list.findIndex((c) => c.id === id);
    if (at < 0) return;
    const [c] = this.list.splice(at, 1);
    this.gone = { c, at };
    this.save();
    w.send('notice', { text: `${this.name(c)} deleted.`, action: { label: 'Undo', command: 'collection.undo' } });
  }
  undo() { const { gone } = this; this.gone = null; if (gone) { this.list.splice(gone.at, 0, gone.c); this.save(gone.c); } }
  /** Every page of it, together in a tab group. The first is loaded and the rest wait until they're looked at. */
  open(w, id) {
    const c = this.get(id);
    if (!c?.items.length) return;
    const tabs = c.items.map((x, i) => w.open({ url: x.url, title: x.title, background: i > 0, asleep: i > 0 }));
    w.group(tabs.map((t) => t?.id ?? t), null, { name: this.name(c).slice(0, 40) });
  }
  copy(w, id) { const c = this.get(id); if (!c) return; clipboard.writeText(asText(c, this.name(c))); w.send('notice', { text: 'Copied. Paste it into a note, a document or a message.' }); }
  /** For menus: every collection, and a new one. */
  menu(w, pages) {
    return [{ label: 'New collection', click: () => { const id = this.add(w, null, pages()); if (id) { w.show('library'); w.send('section', 'collections'); w.send('nameCollection', id); } } },
      ...(this.list.length ? [{ type: 'separator' }, ...this.list.slice(0, 25).map((c) => ({ label: this.name(c), click: () => this.add(w, c.id, pages()) }))] : [])];
  }
  join(a, b) { return join(a, b); }
}
