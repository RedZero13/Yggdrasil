import { WebContentsView } from 'electron';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { captionText, dictated, inScript, spokenIn } from '../shared/speech.js';
import { languageName } from '../shared/languages.js';
import { hostOf } from '../shared/url.js';
import { say } from './language.js';
import { HELPER_PRELOAD } from './studio.js';

const IDLE = 60_000;
const SIZES = { small: 0.85, medium: 1, large: 1.4, huge: 1.9 };
const EDITABLE = `(() => { let e = document.activeElement; while (e?.shadowRoot?.activeElement) e = e.shadowRoot.activeElement; return !!e && (e.isContentEditable || ['IFRAME', 'FRAME'].includes(e.tagName) || (['INPUT', 'TEXTAREA'].includes(e.tagName) && !e.readOnly && !e.disabled && !['button', 'submit', 'checkbox', 'radio', 'range', 'color', 'file', 'image', 'reset'].includes(e.type))); })()`;

/** Turns speech into text on this computer: captions for what a tab plays, dictation into a field, and dictation that a site asks for. */
export class Speech {
  constructor(browser, { dir, list, download, studio, languages }) {
    Object.assign(this, { browser, dir, download, studio, languages, engines: new Map(), getting: null, dictating: null });
    this.list = JSON.parse(fs.readFileSync(list, 'utf8'));
  }

  // ── Languages kept on this computer ──

  get language() {
    const chosen = this.browser.settings.get('speech.language');
    return chosen !== 'auto' ? chosen : this.languages.map(spokenIn).find(Boolean) ?? 'en';
  }
  model(lang) { const key = this.list.languages[lang]; return { key, dir: path.join(this.dir, key), ...this.list.models[key] }; }
  get vad() { return path.join(this.dir, this.list.vad.file); }
  has(lang) { const m = this.model(lang); return fs.existsSync(this.vad) && m.files.every((f) => fs.existsSync(path.join(m.dir, f))); }
  kept() { let n = 0; try { for (const f of fs.readdirSync(this.dir, { recursive: true })) { const s = fs.statSync(path.join(this.dir, f)); if (s.isFile()) n += s.size; } } catch {} return n; }
  forget() { this.stopAll(); fs.rmSync(this.dir, { recursive: true, force: true }); return true; }

  /** Makes sure a language is here, asking before anything is downloaded. */
  async prepare(win, tab, lang, what) {
    if (this.has(lang)) return true;
    const m = this.model(lang);
    if (this.getting) { win.send('notice', { text: 'A language for speech is still being downloaded.' }); return false; }
    const yes = await new Promise((reply) => {
      win.ask({ tab, what: 'speech', host: what, text: `${m.key === 'any' ? `needs a model for ${languageName(lang)} and other languages` : `needs a model for ${languageName(lang)}`}: ${Math.round(m.bytes / 1e6)} MB, downloaded once. What’s said stays on this computer.`, once: true, yes: 'Download', no: 'Not now', reply });
    });
    if (!yes) return false;
    try { await this.fetch(m); return true; } catch (err) {
      if (err.message !== 'stopped') { console.warn('Speech:', err.message); win.send('notice', { text: `${languageName(lang)} couldn’t be downloaded. Try again when you’re online.` }); }
      return false;
    } finally { this.getting = null; this.tell(); }
  }
  async fetch(m) {
    const stop = new AbortController();
    this.getting = { done: 0, total: m.bytes, phase: 'getting', stop };
    this.tell();
    fs.mkdirSync(m.dir, { recursive: true });
    const { vad } = this.list;
    if (!fs.existsSync(this.vad)) await this.save(vad, this.vad, stop.signal);
    const archive = path.join(m.dir, 'new.tar.bz2');
    try {
      await this.save(m, archive, stop.signal, (n) => { const was = Math.floor(100 * this.getting.done / m.bytes); this.getting.done = n; if (Math.floor(100 * n / m.bytes) !== was) this.tell(); });
      this.getting.phase = 'unpacking';
      this.tell();
      const fresh = path.join(m.dir, 'new');
      fs.rmSync(fresh, { recursive: true, force: true });
      fs.mkdirSync(fresh);
      const said = await new Promise((done) => {
        const w = this.spawn({ unpack: { archive, dir: fresh, files: m.files } });
        stop.signal.addEventListener('abort', () => { w.terminate(); done({ failed: 'stopped' }); });
        w.on('message', done); w.on('error', (err) => done({ failed: err.message }));
      });
      if (said.failed) throw new Error(said.failed);
      for (const f of m.files) fs.renameSync(path.join(fresh, f), path.join(m.dir, f));
      fs.rmSync(fresh, { recursive: true, force: true });
    } catch (err) { throw stop.signal.aborted ? new Error('stopped') : err; } finally { fs.rmSync(archive, { force: true }); }
  }
  /** Downloads a file, and keeps it only if it is exactly the one that was meant. */
  async save({ file, sha256 }, to, signal, progress) {
    const res = await this.download(`${this.list.base}/${file}`, signal);
    if (!res.ok) throw new Error(`${file}: HTTP ${res.status}`);
    const hash = createHash('sha256');
    const out = fs.createWriteStream(`${to}.part`);
    let n = 0;
    try {
      for await (const part of res.body) { hash.update(part); n += part.length; progress?.(n); if (!out.write(part)) await new Promise((r) => { out.once('drain', r); }); }
      await new Promise((done, fail) => { out.end((err) => (err ? fail(err) : done())); });
      if (hash.digest('hex') !== sha256) throw new Error(`${file} isn’t what it should be`);
      fs.renameSync(`${to}.part`, to);
    } finally { out.destroy(); fs.rmSync(`${to}.part`, { force: true }); }
  }

  // ── The engine ──

  spawn(data) { return new Worker(new URL('./speech-worker.js', import.meta.url), { workerData: data }); }
  engine(lang) {
    let e = this.engines.get(lang);
    if (e) return e;
    const { kind, dir } = this.model(lang);
    const worker = this.spawn({ kind, dir, lang, vad: this.vad });
    e = { worker, heard: new Map() };
    const fail = (why) => { if (this.engines.get(lang) !== e) return; this.engines.delete(lang); for (const h of [...e.heard.values()]) h.over(why); worker.terminate(); };
    worker.on('message', (m) => {
      if (m.failed) { console.warn('Speech:', m.failed); fail('failed'); return; }
      const h = e.heard.get(m.id);
      if (m.ended) { e.heard.delete(m.id); h?.over('ended'); } else if (h) h.text(inScript(m.text, lang), m.final);
    });
    worker.on('error', (err) => { console.warn('Speech:', err.message); fail('failed'); });
    this.engines.set(lang, e);
    return e;
  }
  /** Starts listening. `text(words, final)` is called as speech is understood, and `over(why)` once at the end. */
  async listen(source, lang, { text, over }) {
    const e = this.engine(lang);
    clearTimeout(e.idle);
    const id = randomUUID();
    let ended = false;
    const end = (why) => {
      if (ended) return;
      ended = true;
      this.studio.stop(taking);
      e.heard.delete(id);
      if (!e.heard.size) { e.idle = setTimeout(() => { if (!e.heard.size && this.engines.get(lang) === e) { this.engines.delete(lang); e.worker.terminate(); } }, IDLE); e.idle.unref?.(); } // A model takes some 400 MB while it's in use.
      over?.(why);
    };
    let taking = null;
    e.heard.set(id, { text, over: end });
    e.worker.postMessage({ open: id });
    const finish = () => { this.studio.stop(taking); if (!ended) e.worker.postMessage({ close: id }); };
    try { taking = await this.studio.take('listen', source, null, { sound: (data) => { if (!ended) e.worker.postMessage({ id, data, at: Date.now() }); }, over: finish }); } catch (err) { end(err.message); throw err; }
    if (ended) this.studio.stop(taking);
    return { finish, stop: () => end('stopped') };
  }

  // ── Captions ──

  async captions(win) {
    if (win.captions) { this.captionsOff(win); return; }
    const tab = win.current;
    if (!tab.view || tab.page) { win.send('notice', { text: 'Open a page with sound first.' }); return; }
    const lang = spokenIn(tab.language) ?? this.language;
    if (!(await this.prepare(win, tab, lang, 'Live captions')) || win.captions || win.win.isDestroyed()) return;
    const view = new WebContentsView({ webPreferences: { preload: HELPER_PRELOAD, partition: 'ygg-ui', sandbox: true, transparent: true } });
    view.setBackgroundColor('#00000000');
    const wc = view.webContents;
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    wc.on('will-navigate', (e) => e.preventDefault());
    wc.on('before-input-event', (e, input) => win.onKey(e, input));
    win.captions = { view, done: [], now: '', heard: false, lang };
    win.win.contentView.addChildView(view);
    wc.loadURL('ygg://ui/captions.html');
    win.captions.timer = setInterval(() => this.fade(win), 500);
    win.changed();
    win.place();
    await this.follow(win);
  }
  captionsOff(win) {
    const c = win.captions;
    if (!c) return;
    win.captions = null;
    clearInterval(c.timer);
    c.ear?.stop();
    if (!win.win.isDestroyed()) win.win.contentView.removeChildView(c.view);
    if (!c.view.webContents.isDestroyed()) c.view.webContents.close();
    if (!win.win.isDestroyed()) win.changed();
  }
  /** Captions go with the tab in view. */
  async follow(win) {
    const c = win.captions;
    if (!c) return;
    const tab = win.current;
    const wc = tab?.page ? null : tab?.view?.webContents;
    if (c.wc === wc) return;
    c.wc = wc;
    c.ear?.stop();
    Object.assign(c, { ear: null, done: [], now: '', heard: false });
    this.draw(win);
    if (!wc) return;
    const own = spokenIn(tab.language);
    c.lang = own && this.has(own) ? own : this.has(this.language) ? this.language : c.lang;
    try {
      const ear = await this.listen(wc.mainFrame, c.lang, {
        text: (text, final) => {
          if (c.wc !== wc) return;
          c.heard = true;
          c.at = Date.now();
          if (final) { c.done.push({ text }); c.done.splice(0, c.done.length - 8); c.now = ''; } else c.now = text;
          this.draw(win);
        },
        over: (why) => { if (c.wc === wc && win.captions === c && why !== 'stopped') { c.wc = null; c.ear = null; if (why === 'failed') { this.captionsOff(win); win.send('notice', { text: 'Captions stopped working.' }); } } },
      });
      if (c.wc !== wc || win.captions !== c) ear.stop(); else c.ear = ear;
    } catch (err) {
      console.warn('Captions:', err.message);
      if (win.captions === c && c.wc === wc) { this.captionsOff(win); win.send('notice', { text: 'This page’s sound can’t be captioned.' }); }
    }
  }
  /** Words stay a few seconds after the last one, then make way for the picture. */
  fade(win) {
    const c = win.captions;
    if (c?.heard && !c.now && c.done.length && Date.now() - c.at > 5000) { c.done = []; this.draw(win); }
  }
  draw(win) {
    const c = win.captions;
    if (!c || c.view.webContents.isDestroyed()) return;
    const { settings } = this.browser;
    const place = settings.get('speech.place');
    c.text = captionText(c.done, c.now);
    c.view.webContents.send('helper', {
      text: c.text, spoken: c.lang, place, size: SIZES[settings.get('speech.size')], lang: this.browser.lang(),
      labels: { name: say('Live captions'), wait: say('Listening for speech…'), close: say('Turn off captions'), place: say(place === 'top' ? 'Move captions to the bottom' : 'Move captions to the top') },
    });
    win.place();
  }
  /** Where captions go: { x, y, width, height } over the page, or null when there is nothing to say. */
  spot(win, pane) {
    const c = win.captions;
    if (!pane || !c.wc || (c.heard && !c.text)) return null;
    const { settings } = this.browser;
    const width = Math.min(pane.width - 24, Math.round(760 * Math.sqrt(SIZES[settings.get('speech.size')])));
    const height = Math.round(28 * 2 * SIZES[settings.get('speech.size')]) + 18;
    if (width < 160 || height > pane.height) return null;
    const gap = win.fullscreenTab ? 72 : 20;
    return { x: Math.round(pane.x + (pane.width - width) / 2), y: settings.get('speech.place') === 'top' ? pane.y + 20 : pane.y + pane.height - height - gap, width, height };
  }
  captionsOf(wc) { return [...this.browser.windows].find((w) => w.captions?.view.webContents === wc); }

  // ── Dictation ──

  /** Types what's said into the field in use, until told to stop. */
  async dictate(win) {
    if (this.dictating) { this.dictating.finish(); return; }
    const tab = win.current;
    const wc = tab.view && !tab.page ? tab.view.webContents : win.ui.webContents;
    if (!(await wc.executeJavaScript(EDITABLE).catch(() => false))) { win.send('notice', { text: 'Click into a text field first.' }); return; }
    const lang = this.language;
    if (!(await this.prepare(win, tab, lang, 'Dictation')) || this.dictating) return;
    let first = true;
    await this.begin({ win, kind: 'type', lang, text: (text, final) => {
      if (!final || wc.isDestroyed()) return;
      const typed = dictated(text, lang, first);
      if (typed) { first = false; wc.insertText(typed); }
    } });
  }
  async begin({ win, kind, lang, host = null, text, over }) {
    const mine = { win, kind, host, words: '', finish: () => { mine.done = true; } };
    this.dictating = mine;
    this.tell();
    const end = (why) => {
      if (this.dictating === mine) this.dictating = null;
      this.tell();
      if (!win.win.isDestroyed() && why === 'refused') win.send('notice', { text: 'The computer’s own settings don’t let Yggdrasil use the microphone.' });
      else if (!win.win.isDestroyed() && why === 'none') win.send('notice', { text: 'No microphone was found.' });
      else if (!win.win.isDestroyed() && why === 'failed') win.send('notice', { text: 'Dictation stopped working.' });
      over?.(why);
    };
    try {
      const ear = await this.listen('mic', lang, { text: (t, final) => { mine.words = final ? '' : t; this.tell(); text(t, final); }, over: end });
      Object.assign(mine, ear);
      if (mine.done) ear.finish();
      return mine;
    } catch { return null; }
  }

  /** A site's own dictation button: what browsers call SpeechRecognition. The page hears words, never sound. */
  async site({ tab, win }, wc, { id, lang, continuous, interim }) {
    const tell = (type, more) => { if (!wc.isDestroyed()) wc.send('page:speech', { id, type, ...more }); };
    const fail = (error) => { tell('error', { error }); tell('end'); };
    const url = wc.getURL();
    const said = lang ? spokenIn(lang) : this.language;
    if (!this.browser.settings.get('speech.sites')) return fail('service-not-allowed');
    if (!said) return fail('language-not-supported');
    if (!win.visibleIds().includes(tab.id)) return fail('not-allowed');
    if (!(await this.browser.sessions.permit({ tab, win }, 'microphone', url))) return fail('not-allowed');
    if (!(await this.prepare(win, tab, said, hostOf(url)))) return fail('service-not-allowed');
    if (wc.isDestroyed() || wc.getURL() !== url) return undefined;
    this.dictating?.stop?.();
    let words = false;
    const quiet = setTimeout(() => { if (!words) { tell('error', { error: 'no-speech' }); mine?.stop?.(); } }, 10_000);
    const mine = await this.begin({ win, kind: 'site', lang: said, host: hostOf(url), over: (why) => {
      clearTimeout(quiet);
      wc.off('did-start-navigation', left);
      if (why === 'refused' || why === 'none') tell('error', { error: why === 'none' ? 'audio-capture' : 'not-allowed' }); else if (why === 'failed') tell('error', { error: 'service-not-allowed' });
      tell('end');
    }, text: (text, final) => {
      words = true;
      if (!text || (!final && !interim)) return;
      tell('result', { text, final });
      if (final && !continuous) mine?.finish?.();
    } });
    function left(e) { if (e.isMainFrame && !e.isSameDocument) mine?.stop?.(); }
    if (!mine) return undefined;
    mine.page = { wc, id };
    wc.on('did-start-navigation', left);
    wc.once('destroyed', () => mine.stop?.());
    tell('start');
    return undefined;
  }
  siteStop(wc, id, now) { const d = this.dictating; if (d?.page?.wc === wc && d.page.id === id) { if (now) d.stop(); else d.finish(); } }

  /** What the row under the toolbar shows. */
  forUi() {
    const g = this.getting;
    const d = this.dictating;
    return { getting: g && { phase: g.phase, part: Math.floor(100 * g.done / g.total) }, dictating: d && { kind: d.kind, host: d.host, words: d.words } };
  }
  tell() { this.browser.broadcast('speech', this.forUi()); }
  stop() { if (this.dictating) this.dictating.finish(); else this.getting?.stop.abort(); }
  stopAll() {
    this.dictating?.stop?.();
    this.getting?.stop.abort();
    for (const w of this.browser.windows) this.captionsOff(w);
    for (const e of this.engines.values()) { clearTimeout(e.idle); e.worker.terminate(); }
    this.engines.clear();
  }
}
