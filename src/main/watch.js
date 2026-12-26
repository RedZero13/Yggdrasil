// Watches pages for changes and follows feeds, on this computer. A page is read in a hidden sandboxed view with the
// world's own cookies, so pages you sign in to can be watched. With nothing to watch, nothing is contacted.
import { BrowserWindow, net, powerMonitor, session } from 'electron';
import { randomUUID } from 'node:crypto';
import { compare, wanted, shapeOf } from '../shared/changes.js';
import { parseFeed } from '../shared/feeds.js';
import { hostOf } from '../shared/url.js';

const MINUTE = 60_000;
export const EVERY = [15, 60, 360, 1440];
export const WHEN = ['any', 'appears', 'gone', 'drop'];
const WORLD = 998;
const FEED_EVERY = 60;
const KEEP = 300;
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });

/** Runs in the page, apart from its scripts. Returns the text a person would see, line by line. */
function read(selector) {
  const all = document.body;
  if (!all) return null;
  let root = selector ? document.querySelector(selector) : document.querySelector('main, [role="main"]');
  if (selector && !root) return null;
  if (!root || (!selector && root.innerText.trim().length < 200)) root = all;
  const skip = `script,style,noscript,template,iframe,svg,[aria-hidden="true"]${selector ? '' : ',nav,footer,aside,[role="navigation"],[role="contentinfo"],[role="complementary"],[role="timer"]'}`;
  const blocks = new Map();
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const el = walk.currentNode.parentElement;
    if (!walk.currentNode.data.trim() || el.closest(skip) || !el.checkVisibility()) continue;
    let block = el;
    while (block !== root && getComputedStyle(block).display.startsWith('inline')) block = block.parentElement;
    if (!blocks.has(block) && blocks.size >= 4000) break;
    blocks.set(block, `${blocks.get(block) ?? ''} ${walk.currentNode.data}`);
  }
  return [...blocks].map(([el, text]) => [text.replace(/\s+/g, ' ').trim().slice(0, 400), !!el.closest('h1,h2,h3,h4,[role="heading"]')]);
}

/** Runs in the page. A selector for what was clicked, if it is worth watching on its own. */
export const pickCode = (x, y) => `(() => {
  let el = document.elementFromPoint(${Number(x)}, ${Number(y)});
  while (el && el !== document.body && el.innerText?.trim().length < 3) el = el.parentElement;
  if (!el || el === document.body || el === document.documentElement) return null;
  const parts = [];
  for (let e = el; e && e !== document.body; e = e.parentElement) {
    if (e.id && document.querySelectorAll('#' + CSS.escape(e.id)).length === 1) { parts.unshift('#' + CSS.escape(e.id)); break; }
    parts.unshift(e.localName + ':nth-of-type(' + (1 + [...e.parentElement.children].filter((c) => c.localName === e.localName).indexOf(e)) + ')');
  }
  return { selector: parts.join(' > '), text: el.innerText.trim().slice(0, 120) };
})()`;

/** Feeds a page says it has. */
export const feedsCode = `[...document.querySelectorAll('link[rel~="alternate"][href]')].filter((l) => /rss|atom|feed\\+json/.test(l.type)).slice(0, 5).map((l) => ({ url: l.href, title: l.title }))`;

export class Watch {
  constructor(browser, store) {
    this.browser = browser;
    this.store = store;
    for (const k of ['pages', 'feeds', 'items']) store.data[k] ??= [];
    this.readers = new Set(); // Web contents reading in the background.
    this.now = null; // What is being checked.
  }

  get pages() { return this.store.data.pages; }
  get feeds() { return this.store.data.feeds; }
  get items() { return this.store.data.items; }

  start() {
    this.timer = setInterval(() => this.tick(), 20_000);
    if (this.pages.length || this.feeds.length) setTimeout(() => this.tick(), 8000);
  }

  changed() { this.store.save(); this.browser.broadcast('watch', this.forUi()); }

  forUi() {
    const icon = (x) => ({ icon: this.browser.icon(x.url ?? x.site) });
    return {
      unread: this.items.filter((i) => !i.read).length,
      items: this.items.slice(0, 100).map((i) => ({ ...i, ...icon(i) })),
      pages: this.pages.map(({ lines, noise, ...p }) => ({ ...p, ...icon(p), checking: this.now === p.id })),
      feeds: this.feeds.map(({ seen, etag, modified, ...f }) => ({ ...f, ...icon({ url: f.site }), checking: this.now === f.id })),
    };
  }

  // ── Pages ───────────────────────────────────────────────────────────────

  async add({ url, title, spaceId, every = 60, when = 'any', text = '', selector = '', about = '' }) {
    if (!/^https?:/.test(url) || !EVERY.includes(every) || !WHEN.includes(when)) return null;
    const known = this.pages.find((p) => p.url === url && p.selector === selector);
    const page = known ?? { id: randomUUID(), url, selector, about, made: Date.now(), lines: null, noise: [], at: 0, next: 0, fails: 0, error: '', changedAt: null, paused: false };
    Object.assign(page, { title: String(title || hostOf(url)).slice(0, 200), spaceId, every, when, text: String(text).slice(0, 200) });
    if (!known) this.pages.unshift(page);
    this.changed();
    if (!page.lines) this.check(page.id);
    return page.id;
  }

  edit(id, patch) {
    const p = this.pages.find((x) => x.id === id);
    if (!p) return;
    if (EVERY.includes(patch.every)) { p.every = patch.every; p.next = Math.min(p.next, Date.now() + p.every * MINUTE); }
    if (WHEN.includes(patch.when)) p.when = patch.when;
    if (typeof patch.text === 'string') p.text = patch.text.slice(0, 200);
    if (typeof patch.paused === 'boolean') { p.paused = patch.paused; p.fails = 0; p.error = ''; p.next = 0; }
    this.changed();
  }

  remove(id) {
    this.store.data.pages = this.pages.filter((p) => p.id !== id);
    this.store.data.feeds = this.feeds.filter((f) => f.id !== id);
    this.store.data.items = this.items.filter((i) => i.from !== id);
    this.changed();
  }

  /** A closed world takes its watches with it: they'd need its sign-ins. */
  forgetSpace(spaceId) { for (const p of this.pages.filter((x) => x.spaceId === spaceId)) this.remove(p.id); }

  tick(now = Date.now()) {
    if (!net.isOnline()) return;
    for (const x of [...this.pages, ...this.feeds]) if (!x.paused && x.next <= now) this.check(x.id);
  }

  /** One at a time, so a long list never becomes a burst of traffic or memory. */
  check(id) {
    this.waiting ??= new Map();
    if (this.waiting.has(id)) return this.waiting.get(id);
    const turn = (this.line ?? Promise.resolve()).then(async () => {
      const page = this.pages.find((p) => p.id === id);
      const x = page ?? this.feeds.find((f) => f.id === id);
      if (x) {
        this.now = id;
        this.browser.broadcast('watch', this.forUi());
        const pace = this.browser.settings.get('efficiency.battery') && powerMonitor.isOnBatteryPower() ? 2 : 1;
        x.next = Date.now() + (x.every ?? FEED_EVERY) * pace * MINUTE;
        try {
          await (page ? this.checkPage(page) : this.checkFeed(x));
          Object.assign(x, { fails: 0, error: '', at: Date.now() });
        } catch (err) {
          Object.assign(x, { fails: x.fails + 1, error: err.message });
          x.next = Date.now() + Math.min(1440, (x.every ?? FEED_EVERY) * 2 ** Math.min(x.fails, 5)) * MINUTE; // Give a struggling site room.
        }
        this.now = null;
        this.changed();
      }
      this.waiting.delete(id);
    });
    this.line = turn;
    this.waiting.set(id, turn);
    return turn;
  }

  async checkPage(page) {
    const first = !page.lines;
    const { lines, final } = await this.read(page);
    if (first) {
      // Read it again at once: whatever already differs changes on every visit, and will be ignored.
      const again = await this.read(page);
      page.noise = [...new Set(compare(lines, again.lines).flatMap((c) => [c.now, c.was].filter(Boolean).map(shapeOf)))].slice(0, 200);
      page.final = again.final;
      page.lines = again.lines;
      return;
    }
    if (page.final && final !== page.final) throw new Error(`The address now leads to ${final}. You may need to sign in again.`);
    const changes = compare(page.lines, lines, page.noise);
    const news = wanted(changes, page, page.lines, lines);
    page.lines = lines;
    if (!changes.length) return;
    page.changedAt = Date.now();
    if (!news || !this.pages.includes(page)) return;
    const found = page.when === 'appears' ? `“${page.text}” has appeared` : page.when === 'gone' ? `“${page.text}” has gone` : null;
    const texts = [...(found ? [found] : []), ...changes.filter((c) => page.when !== 'drop' || c.kind === 'price').map((c) => c.text)];
    this.publish({ from: page.id, kind: 'change', title: page.title, url: page.url, spaceId: page.spaceId, headline: texts[0], more: texts.slice(1, 5), total: changes.length, diff: changes.slice(0, 80).map(({ kind, was, now, under }) => ({ kind, was, now, under })) });
  }

  async read(page) {
    const ses = this.browser.sessions.get(this.browser.partitionOf(page.spaceId));
    const win = new BrowserWindow({ show: false, width: 1280, height: 1600, skipTaskbar: true, webPreferences: { session: ses, sandbox: true, contextIsolation: true, backgroundThrottling: false, disableDialogs: true, spellcheck: false, autoplayPolicy: 'document-user-activation-required' } });
    const wc = win.webContents;
    const { id } = wc;
    this.readers.add(id);
    wc.setAudioMuted(true);
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    let status = 200;
    wc.on('did-navigate', (_e, _url, code) => { status = code; });
    try {
      let late;
      const limit = new Promise((_r, no) => { late = setTimeout(() => no(new Error('The page took too long to load.')), 40_000); });
      const work = (async () => {
        await wc.loadURL(page.url).catch((err) => { if (err.code !== 'ERR_ABORTED') throw new Error(net.isOnline() ? `The page couldn’t be reached (${err.code ?? err.message}).` : 'You’re offline.'); });
        if (status >= 400) throw new Error(`The site answered with error ${status}.`);
        // Pages fill themselves in after loading. Wait until two readings agree.
        let last = null;
        for (let i = 0; i < 12; i++) {
          await wait(i ? 500 : 300);
          const lines = await wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code: `(${read})(${JSON.stringify(page.selector)})` }]);
          const text = JSON.stringify(lines);
          if (lines?.length && text === last) return { lines, final: wc.getURL().replace(/[?#].*/, '') };
          last = text;
          if (i === 11 && lines?.length) return { lines, final: wc.getURL().replace(/[?#].*/, '') };
        }
        throw new Error(page.selector ? 'The part you’re watching isn’t on the page any more.' : 'The page has no text to compare.');
      })();
      try { return await Promise.race([work, limit]); } finally { clearTimeout(late); work.catch(() => {}); }
    } finally {
      this.readers.delete(id);
      if (!win.isDestroyed()) win.destroy();
    }
  }

  // ── Feeds ───────────────────────────────────────────────────────────────

  async follow({ url, site, title }) {
    if (!/^https?:/.test(url)) return 'That isn’t a web address.';
    if (this.feeds.some((f) => f.url === url)) return 'You already follow this site.';
    const feed = { id: randomUUID(), url, site: site ?? new URL(url).origin, title: String(title || hostOf(url)).slice(0, 200), seen: null, at: 0, next: 0, fails: 0, error: '' };
    try { await this.checkFeed(feed); } catch (err) { return err.message; }
    feed.at = Date.now();
    feed.next = Date.now() + FEED_EVERY * MINUTE;
    this.feeds.unshift(feed);
    this.changed();
    return null;
  }

  async checkFeed(feed) {
    // A session with no cookies, so a feed can't be tied to the person reading it.
    const ses = session.fromPartition('feeds', { cache: false });
    const res = await ses.fetch(feed.url, { credentials: 'omit', signal: AbortSignal.timeout(20_000), headers: { ...(feed.etag && { 'If-None-Match': feed.etag }), ...(feed.modified && { 'If-Modified-Since': feed.modified }) } });
    if (res.status === 304) return;
    if (!res.ok) throw new Error(`The site answered with error ${res.status}.`);
    const parsed = parseFeed((await res.text()).slice(0, 5_000_000), feed.url);
    if (!parsed) throw new Error('No feed was found at this address.');
    if (!feed.seen && parsed.title) feed.title = parsed.title.slice(0, 200);
    Object.assign(feed, { etag: res.headers.get('etag'), modified: res.headers.get('last-modified') });
    const known = new Set(feed.seen);
    const fresh = parsed.items.filter((i) => !known.has(i.id));
    const first = !feed.seen;
    feed.seen = [...parsed.items.map((i) => i.id), ...known].slice(0, 500);
    if (first) return; // Start from now, not with a pile of old posts.
    for (const i of fresh.slice(0, 20).reverse()) this.publish({ from: feed.id, kind: 'post', title: feed.title, url: i.url, headline: i.title || i.url, more: i.about ? [i.about] : [] }, fresh.length > 1);
    if (fresh.length > 1) this.browser.notify({ title: feed.title, body: `${fresh.length} new posts`, page: 'updates' });
  }

  // ── Inbox ───────────────────────────────────────────────────────────────

  publish(item, quiet) {
    const entry = { id: randomUUID(), at: Date.now(), read: false, more: [], ...item };
    this.items.unshift(entry);
    this.items.splice(KEEP);
    if (!quiet) this.browser.notify({ title: entry.title, body: [entry.headline, ...entry.more.slice(0, 2)].join('\n'), url: entry.url, spaceId: entry.spaceId, item: entry.id });
    this.changed();
  }

  mark(id, read = true) { for (const i of this.items) if (!id || i.id === id) i.read = read; this.changed(); }
  drop(id) { this.store.data.items = id ? this.items.filter((i) => i.id !== id) : []; this.changed(); }
}
