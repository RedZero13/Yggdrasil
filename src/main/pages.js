// Things done to the page in front: capture, save, read aloud, follow, translate.
import { app, clipboard, dialog } from 'electron';
import fs from 'node:fs';
import { articleOf, readerSource } from './reader.js';
import { feedsCode } from './watch.js';
import { Suite } from './suite.js';

const TALLEST = 16_000; // Chromium can't draw a picture taller than its textures.
const fileName = (title) => title.replace(/[\\/:*?"<>|\p{Cc}]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 80).replace(/^\.+/, '') || 'Page';

export class Pages {
  constructor(browser) { this.browser = browser; }

  /** The page in front, or null with a word of explanation. */
  page(w, what) {
    const t = w.current;
    if (t.view && !t.page && !t.error) return t.view.webContents;
    w.send('notice', { text: `Open a page first, then ${what}.` });
    return null;
  }

  async capture(w, whole) {
    const wc = this.page(w, 'capture it');
    if (!wc) return;
    const { title } = w.current;
    const attached = wc.debugger.isAttached();
    try {
      let png;
      if (!whole) png = (await wc.capturePage()).toPNG();
      else {
        if (!attached) wc.debugger.attach('1.3');
        const { cssContentSize: size } = await wc.debugger.sendCommand('Page.getLayoutMetrics');
        const { data } = await wc.debugger.sendCommand('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width: size.width, height: Math.min(size.height, TALLEST), scale: 1 } });
        png = Buffer.from(data, 'base64');
      }
      if (!png.length) throw new Error('Nothing is drawn yet');
      const file = this.browser.downloads.newPath(`${fileName(title)}.png`);
      fs.writeFileSync(file, png);
      this.kept(w, file, 'Capture saved');
    } catch (err) { // The page isn't drawn yet, has gone, or the disk is full.
      console.warn('Capture:', err.message);
      if (!w.win.isDestroyed()) w.send('notice', { text: 'This page couldn’t be captured.' });
    } finally { if (!wc.isDestroyed() && !attached && wc.debugger.isAttached()) wc.debugger.detach(); }
  }

  kept(w, file, text) {
    const entry = this.browser.downloads.record(file, w.current.url, w.isPrivate);
    w.send('notice', { text, action: w.isPrivate ? undefined : { label: 'Show', download: entry.id } });
  }

  async save(w) {
    const wc = this.page(w, 'save it');
    if (!wc) return;
    const { canceled, filePath } = await dialog.showSaveDialog(w.win, { defaultPath: `${fileName(w.current.title)}.html` });
    if (canceled) return;
    try { await wc.savePage(filePath, 'HTMLComplete'); this.kept(w, filePath, 'Page saved'); } catch { w.send('notice', { text: 'This page couldn’t be saved.' }); }
  }

  async pdf(w) {
    const wc = this.page(w, 'save it');
    if (!wc) return;
    const { canceled, filePath } = await dialog.showSaveDialog(w.win, { defaultPath: `${fileName(w.current.title)}.pdf` });
    if (canceled) return;
    try { fs.writeFileSync(filePath, await wc.printToPDF({ printBackground: true })); this.kept(w, filePath, 'PDF saved'); } catch { w.send('notice', { text: 'This page couldn’t be saved as a PDF.' }); }
  }

  copyAddress(w) {
    const t = w.current;
    const url = readerSource(t.url) ?? t.url;
    if (t.page || !url || Suite.owns(url)) return;
    clipboard.writeText(this.browser.clean(url));
    w.send('notice', { text: 'Address copied.' });
  }

  translate(w) {
    const url = readerSource(w.current.url) ?? w.current.url;
    if (w.current.page || !/^https?:/.test(url)) { w.send('notice', { text: 'Open a page first, then translate it.' }); return; }
    const to = app.getLocale().split('-')[0] || 'en';
    w.open({ url: `https://translate.google.com/translate?sl=auto&tl=${encodeURIComponent(to)}&u=${encodeURIComponent(url)}`, after: w.active });
  }

  async speak(w) {
    const wc = this.page(w, 'have it read aloud');
    if (!wc) return;
    const chosen = await wc.executeJavaScriptInIsolatedWorld(998, [{ code: 'getSelection().toString().trim()' }]).catch(() => '');
    const article = chosen ? { title: '', text: chosen, lang: '' } : await articleOf(wc).catch(() => null);
    const text = article?.text?.trim();
    if (!text) { w.send('notice', { text: 'There’s no text to read here.' }); return; }
    w.ui.webContents.executeJavaScript('0', true).catch(() => {}); // Chromium only lets a page speak after someone has used it.
    w.send('speak', { text: text.slice(0, 200_000), lang: article.lang || '' });
  }

  async follow(w) {
    if (w.isPrivate) { w.send('notice', { text: 'Private windows don’t keep a list of sites.' }); return; }
    const wc = this.page(w, 'follow its site');
    if (!wc) return;
    const [feed] = await wc.executeJavaScriptInIsolatedWorld(998, [{ code: feedsCode }]).catch(() => []);
    if (!feed) { w.send('notice', { text: 'This site has no feed. Watch the page instead?', action: { label: 'Watch', command: 'page.watch' } }); return; }
    const problem = await this.browser.watch.follow({ url: String(feed.url), title: String(feed.title || w.current.title), site: w.current.url });
    w.send('notice', { text: problem ?? 'Following. New posts will show up in Updates.' });
  }
}
