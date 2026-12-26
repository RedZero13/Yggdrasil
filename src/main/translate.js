import fs from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { detect, languageCode, languageName, TARGETS } from '../shared/languages.js';
import { siteOf } from '../shared/url.js';
import { pageCode, SAMPLE } from './translate-page.js';

const WORLD = 996;
const IDLE = 3 * 60_000;
const SERBO_CROATIAN = new Set(['hr', 'sr', 'bs']);

/** Translates pages on this computer. The only thing fetched is the language itself, once, and only when it's asked for. */
export class Translate {
  constructor(browser, { store, dir, list, languages, download }) {
    Object.assign(this, { browser, store, dir, languages, download });
    this.models = JSON.parse(fs.readFileSync(list, 'utf8'));
    this.engine = null; // { key, worker, ask, idle }
  }

  get on() { return this.browser.settings.get('translate.on'); }
  get target() {
    const chosen = this.browser.settings.get('translate.to');
    if (chosen !== 'auto') return chosen;
    return this.languages.map(languageCode).find((c) => TARGETS.includes(c)) ?? 'en';
  }
  pair(from, to) { return this.models.pairs[`${SERBO_CROATIAN.has(from) && to === 'en' ? 'hbs' : from}>${to}`]; }
  /** The models a translation needs. Everything goes by way of English. */
  route(from, to) {
    if (from === to) return null;
    const steps = from === 'en' || to === 'en' ? [[from, to]] : [[from, 'en'], ['en', to]];
    const found = steps.map(([a, b]) => ({ from: a, to: b, ...this.pair(a, b) }));
    return found.every((m) => m.files) ? found : null;
  }
  at(file) { return path.join(this.dir, file.split('/').slice(1).join('_')); }
  missing(route) { return route.filter((m) => !m.files.every((f) => fs.existsSync(this.at(f)))); }

  /** After a page has loaded: is it in a language this person might not read? */
  async look(tab, win) {
    const wc = tab.view?.webContents;
    if (!wc || !this.on || !/^https?:/.test(tab.url)) return;
    const { url } = tab;
    const { text, lang } = await wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code: SAMPLE }]);
    if (tab.url !== url || tab.view?.webContents !== wc) return;
    const from = detect(text, lang);
    tab.language = from || null;
    const was = tab.translated;
    if (was && !was.live) { // A link was followed on a translated site.
      tab.translated = null;
      if (from === was.from && was.site === this.site(url)) return void this.start(tab, win, { from, to: was.to });
    }
    if (!from) return void win.changed();
    if (this.store.data.always.includes(from) && !tab.translated && this.route(from, this.target)) return void this.start(tab, win, { from, to: this.target });
    win.changed();
  }
  site(url) { return siteOf(url); }

  /** What the address bar shows: nothing, an offer, or that the page is translated. */
  state(tab) {
    if (!this.on) return null;
    if (tab.translated) return tab.translated.phase;
    const { language: l } = tab;
    if (!l || l === this.target || this.store.data.never.includes(l) || this.languages.some((x) => languageCode(x) === l)) return null;
    return this.route(l, this.target) ? 'offer' : null;
  }

  /** For the panel. */
  options(win) {
    const tab = win.current;
    if (!tab?.view || !this.on) return null;
    const from = tab.translated?.from ?? tab.language ?? '';
    const to = tab.translated?.to ?? this.target;
    const name = (code) => ({ code, name: languageName(code) });
    const bytes = (a) => { const r = this.route(a, to); return r ? this.missing(r).reduce((n, m) => n + m.bytes, 0) : null; };
    return { from, to, phase: tab.translated?.phase ?? null, always: this.store.data.always.includes(from), never: this.store.data.never.includes(from), kept: this.kept(),
      sources: TARGETS.filter((c) => c === 'en' || this.pair(c, 'en')).map((c) => ({ ...name(c), bytes: bytes(c) })).sort((a, b) => a.name.localeCompare(b.name)),
      targets: TARGETS.filter((c) => c === 'en' || this.pair('en', c)).map(name).sort((a, b) => a.name.localeCompare(b.name)) };
  }

  remember(language, what) {
    for (const k of ['always', 'never']) this.store.data[k] = this.store.data[k].filter((l) => l !== language);
    if (what === 'always' || what === 'never') this.store.data[what].push(language);
    this.store.save();
    this.browser.refreshAll();
  }

  async start(tab, win, { from, to }) {
    const wc = tab.view?.webContents;
    const route = this.route(from, to);
    if (!wc || !route || !this.on) return false;
    if (tab.translated) await this.stop(tab, win);
    const it = (tab.translated = { from, to, site: this.site(tab.url), live: true, phase: this.missing(route).length ? 'fetching' : 'working' });
    win.changed();
    try {
      await this.fetch(route);
      if (tab.translated !== it) return false;
      it.phase = 'working';
      win.changed();
      const run = (code) => wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code }]);
      await run(pageCode(to));
      for (let first = true; ; first = false) {
        const texts = await run('yggTranslate.next()');
        if (!texts || tab.translated !== it) break;
        const out = texts.length ? await this.translate(route, texts) : [];
        if (tab.translated !== it) break;
        await run(`globalThis.yggTranslate?.put(${JSON.stringify(out)})`);
        if (first) { it.phase = 'done'; win.changed(); }
      }
      return true;
    } catch (err) {
      if (tab.translated !== it) return false;
      if (/removed|destroyed|disposed/.test(err.message)) { this.left(tab); return false; } // The page has gone. Its successor is looked at once it has loaded.
      tab.translated = null;
      win.changed();
      console.warn('Translation:', err.message);
      win.send('notice', { text: err.offline ? `${languageName(from)} couldn’t be downloaded. Try again when you’re online.` : 'This page couldn’t be translated.' });
      return false;
    }
  }

  async stop(tab, win) {
    const was = tab.translated;
    tab.translated = null;
    if (was?.live) await tab.view?.webContents.executeJavaScriptInIsolatedWorld(WORLD, [{ code: 'globalThis.yggTranslate?.stop()' }]).catch(() => {});
    win.changed();
  }

  /** The tab has gone to another page. Kept, so the next page of the same site can follow. */
  left(tab) { tab.language = null; if (tab.translated) tab.translated = { ...tab.translated, live: false, phase: null }; }

  // ── Languages kept on this computer ──

  async fetch(route) {
    fs.mkdirSync(this.dir, { recursive: true });
    for (const file of route.flatMap((m) => m.files)) {
      const at = this.at(file);
      if (fs.existsSync(at)) continue;
      this.getting ??= new Map();
      if (!this.getting.has(at)) this.getting.set(at, this.get(file, at).finally(() => this.getting.delete(at)));
      await this.getting.get(at);
    }
  }
  async get(file, at) {
    try {
      const res = await this.download(`${this.models.base}/${file}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      await fs.promises.writeFile(`${at}.new`, Buffer.from(await res.arrayBuffer()));
      await fs.promises.rename(`${at}.new`, at);
    } catch (err) { throw Object.assign(new Error(`${file}: ${err.message}`), { offline: true }); }
  }
  kept() { try { return fs.readdirSync(this.dir).reduce((n, f) => n + fs.statSync(path.join(this.dir, f)).size, 0); } catch { return 0; } }
  forget() { this.close(); fs.rmSync(this.dir, { recursive: true, force: true }); return true; }

  // ── The engine ──

  open(route) {
    const key = route.map((m) => `${m.from}>${m.to}`).join();
    if (this.engine?.key === key) return this.engine;
    this.close();
    const worker = new Worker(new URL('./translate-worker.js', import.meta.url), { workerData: { models: route.map((m) => ({ from: m.from, to: m.to, hash: m.hash, files: m.files.map((f) => this.at(f)) })) } });
    const waiting = new Map();
    const engine = { key, worker, waiting, last: 0 };
    const fail = (reason) => {
      for (const { reject } of waiting.values()) reject(new Error(reason));
      waiting.clear();
      if (this.engine === engine) this.close();
    };
    worker.on('message', (m) => {
      if (m.ready) return;
      if (m.failed) { if (m.failed === 'damaged' || !m.id) for (const x of route) for (const f of x.files) fs.rmSync(this.at(f), { force: true }); fail(m.failed); return; } // Fetched afresh next time.
      waiting.get(m.id)?.resolve(m.texts);
      waiting.delete(m.id);
    });
    worker.on('error', (err) => fail(err.message));
    worker.on('exit', () => fail('stopped'));
    return (this.engine = engine);
  }
  translate(route, texts) {
    const e = this.open(route);
    clearTimeout(e.idle);
    e.idle = setTimeout(() => { if (this.engine === e && !e.waiting.size) this.close(); }, IDLE); // A language takes some 300 MB while it's in use.
    e.idle.unref?.();
    const id = ++e.last;
    return new Promise((resolve, reject) => { e.waiting.set(id, { resolve, reject }); e.worker.postMessage({ id, texts }); });
  }
  close() { const e = this.engine; this.engine = null; if (e) { clearTimeout(e.idle); e.worker.terminate(); } }
}
