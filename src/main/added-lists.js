import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { isWebPage, listTitle, ruleCount } from '../shared/filter-lists.js';

const MOST = 25_000_000;
// A list can hide parts of pages and run small scripts in them, so it must not be open to tampering on the way here.
const safe = (url) => url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname));

/** Whole filter lists the user added. Each is a file of its own, because they run to megabytes and settings are sent around often. */
export class AddedLists {
  constructor(store, dir) {
    Object.assign(this, { store, dir });
    fs.mkdirSync(dir, { recursive: true });
  }

  file(id) { return path.join(this.dir, `${id}.txt`); }
  all() { return this.store.data.filter((l) => fs.existsSync(this.file(l.id))); }
  active() { return this.all().filter((l) => l.on); }

  write(id, text) {
    const file = this.file(id);
    fs.writeFileSync(`${file}.tmp`, text, { mode: 0o600 });
    fs.renameSync(`${file}.tmp`, file);
  }

  /** Adds a list, or replaces the copy of it already here. Throws an error worded for the user. */
  add(text, { url = null, name = '' } = {}) {
    if (text.length > MOST) throw new Error('That list is too large to use.');
    const rules = ruleCount(text);
    if (isWebPage(text) || !rules) throw new Error('That isn’t a filter list.');
    const title = listTitle(text) || name || 'Pasted list';
    const old = this.all().find((l) => (url && l.url === url) || (listTitle(text) && l.title === title));
    const list = { id: old?.id ?? randomUUID(), title, url: url ?? old?.url ?? null, rules, on: true, at: Date.now() };
    this.write(list.id, text);
    // Saved at once: the list on disk and the entry that names it belong together.
    this.store.data = old ? this.store.data.map((l) => (l.id === old.id ? list : l)) : [...this.store.data, list];
    this.save();
    return list;
  }

  async download(address, fetch) {
    let url;
    try { url = new URL(address.trim()); } catch { throw new Error('That isn’t a web address.'); }
    if (!safe(url)) throw new Error('Use an address that starts with https://.');
    let res;
    try { res = await fetch(url.href); } catch { throw new Error('Couldn’t reach that address. Check it and your connection.'); }
    if (!res.ok) throw new Error(`Couldn’t download the list. The site answered with error ${res.status}.`);
    if (res.url && !safe(new URL(res.url))) throw new Error('That address leads to an unencrypted copy, so it wasn’t added.');
    return { text: await res.text(), url: url.href, name: decodeURIComponent(url.pathname.split('/').at(-1)) || url.hostname };
  }

  /** Fetches every list that has an address again. One that fails keeps its last good copy. */
  async refresh(fetch) {
    const done = await Promise.allSettled(this.active().filter((l) => l.url).map(async (l) => {
      const { text } = await this.download(l.url, fetch);
      const rules = ruleCount(text);
      if (isWebPage(text) || !rules || !this.store.data.includes(l)) return;
      this.write(l.id, text);
      Object.assign(l, { rules, at: Date.now() });
    }));
    this.save();
    return done.every((r) => r.status === 'fulfilled');
  }

  turn(id, on) {
    const list = this.store.data.find((l) => l.id === id);
    if (!list) return;
    list.on = !!on;
    this.save();
  }

  remove(id) {
    if (!this.store.data.some((l) => l.id === id)) return;
    this.store.data = this.store.data.filter((l) => l.id !== id);
    this.save();
    fs.rmSync(this.file(id), { force: true });
  }

  save() { this.store.save(); this.store.flush(); }
}
