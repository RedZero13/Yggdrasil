const DAY = 86_400_000;
const LIMIT = 20_000;

/** Local browsing history. `store.data` is { [url]: { t: title, n: visits, at: last visit } }. */
export class History {
  constructor(store) {
    this.store = store;
    for (const [url, e] of Object.entries(store.data)) if (typeof e?.t !== 'string' || !Number.isFinite(e.n) || !Number.isFinite(e.at)) delete store.data[url]; // One damaged line must not stop every search.
  }

  get entries() { return this.store.data; }

  visit(url, title = '') {
    if (!/^https?:/.test(url)) return;
    const e = (this.entries[url] ??= { t: title, n: 0, at: 0 });
    e.n++;
    e.at = Date.now();
    if (title) e.t = title;
    this.trim();
    this.store.save();
  }

  /** Adds visits brought from another browser. What's already here is never lowered. */
  absorb(visits) {
    let added = 0;
    for (const { url, title, n, at } of visits) {
      if (!/^https?:/.test(url) || url.length > 4000 || !Number.isFinite(at)) continue;
      const e = this.entries[url];
      if (!e) added++;
      this.entries[url] = { t: e?.t || title || '', n: Math.max(e?.n ?? 0, n || 1), at: Math.min(Date.now(), Math.max(e?.at ?? 0, at)) };
    }
    this.trim();
    this.store.save();
    return added;
  }

  trim() {
    const urls = Object.keys(this.entries);
    if (urls.length <= LIMIT) return;
    urls.sort((a, b) => this.entries[a].at - this.entries[b].at);
    for (const u of urls.slice(0, urls.length - LIMIT * 0.9)) delete this.entries[u];
  }

  retitle(url, title) {
    if (this.entries[url] && title) { this.entries[url].t = title; this.store.save(); }
  }

  /** Visits weighted by recency, so daily sites beat a one-off binge last month. */
  static score(e, now = Date.now()) {
    return Math.log2(e.n + 1) * (1 / (1 + (now - e.at) / (7 * DAY)));
  }

  search(text, limit = 50) {
    const words = text.toLowerCase().split(/\s+/).filter(Boolean);
    const now = Date.now();
    const out = [];
    for (const [url, e] of Object.entries(this.entries)) {
      const bare = url.replace(/^https?:\/\/(www\.)?/, '').toLowerCase();
      const hay = `${bare} ${e.t.toLowerCase()}`;
      if (!words.every((w) => hay.includes(w))) continue;
      const prefix = words.length > 0 && bare.startsWith(words[0]);
      out.push({ url, title: e.t, visits: e.n, at: e.at, prefix, score: History.score(e, now) + (prefix ? 2 : 0) });
    }
    return out.sort((a, b) => b.score - a.score).slice(0, limit);
  }

  recent(text = '', limit = 300) {
    return this.search(text, LIMIT).sort((a, b) => b.at - a.at).slice(0, limit);
  }

  remove(url) { delete this.entries[url]; this.store.save(); }

  clear(since = 0) {
    for (const [url, e] of Object.entries(this.entries)) if (e.at >= since) delete this.entries[url];
    this.store.save();
  }
}
