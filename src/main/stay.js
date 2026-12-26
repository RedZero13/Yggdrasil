import { app, Menu, nativeImage, Tray, WebContentsView } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { hostOf } from '../shared/url.js';
import { sayMenu } from './language.js';
import { startEntry } from '../shared/autostart.js';

const mac = process.platform === 'darwin';
const MOST = 12;

/** Starts Yggdrasil with the computer, without a window. */
export function startAtLogin(on) {
  if (process.platform !== 'linux') { app.setLoginItemSettings({ openAtLogin: on, args: ['--quiet'] }); return; }
  const file = path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'autostart', 'yggdrasil.desktop');
  if (!on) { fs.rmSync(file, { force: true }); return; }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, startEntry(process.env.APPIMAGE || process.execPath));
}

/**
 * Sites that keep running so their messages arrive with no tab open, or no window. For sites that don't send
 * push messages (see push/), so the page itself has to be there: as an open tab when there is one, and otherwise out of sight.
 */
export class Stay {
  constructor(browser, store) {
    Object.assign(this, { browser, store, hidden: new Map() }); // host → view
    store.data.sites ??= []; // { host, url, title, spaceId }
  }

  get list() { return this.store.data.sites; }
  /** Is there a reason to run without a window? */
  get needed() { const { settings, push } = this.browser; return this.list.length > 0 || (push.on && push.list.length > 0 && settings.get('push.stay')); }
  has(url) { const host = hostOf(url); return this.list.some((s) => s.host === host); }
  forUi() { return this.list.map((s) => ({ ...s, icon: this.browser.icon(s.url), count: s.count ?? 0 })); }

  toggle(tab, win) {
    const host = hostOf(tab.url);
    if (!host || !/^https?:/.test(tab.url) || win.isPrivate) return null;
    if (this.has(tab.url)) { this.remove(host); return false; }
    if (this.list.length >= MOST) return null;
    this.list.push({ host, url: new URL('/', tab.url).href === tab.url ? tab.url : tab.url.replace(/#.*$/, ''), title: tab.title || host, spaceId: tab.spaceId });
    this.changed();
    return true;
  }
  remove(host) { this.store.data.sites = this.list.filter((s) => s.host !== host); this.drop(host); this.changed(); }
  changed() { this.store.save(); this.start(); this.check(); this.browser.broadcast('stay', this.forUi()); }

  start() {
    clearInterval(this.timer);
    if (this.list.length) this.timer = setInterval(() => this.check(), 5000);
  }

  partition(s) { return this.browser.partitionOf(this.browser.spaces.some((x) => x.id === s.spaceId) ? s.spaceId : this.browser.spaces[0].id); }
  tabFor(s) {
    for (const o of this.browser.tabsByContents.values()) if (!o.win.isPrivate && hostOf(o.tab.url) === s.host && o.win.partition(o.tab) === this.partition(s)) return o;
    return null;
  }

  /** Each site runs once: in its tab if there is one, or out of sight. */
  check() {
    for (const s of this.list) {
      const o = this.tabFor(s);
      if (o) { this.drop(s.host); this.count(s, o.tab.title); } else if (!this.hidden.has(s.host)) this.hide(s);
    }
    this.tray();
    this.badge();
  }

  hide(s) {
    const { browser } = this;
    const view = new WebContentsView({ webPreferences: { session: browser.sessions.get(this.partition(s)), sandbox: true, contextIsolation: true, nodeIntegrationInSubFrames: true, autoplayPolicy: 'document-user-activation-required' } });
    const wc = view.webContents;
    this.hidden.set(s.host, view);
    browser.sessions.applyWebRTC(wc);
    wc.setAudioMuted(true);
    wc.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) this.reveal(s, url); return { action: 'deny' }; });
    wc.on('page-title-updated', (_e, title) => { this.count(s, title); this.badge(); });
    wc.on('render-process-gone', () => this.drop(s.host)); // The next check starts it again.
    wc.on('did-fail-load', (_e, code, _text, _url, main) => { if (main && code !== -3) setTimeout(() => { if (!wc.isDestroyed()) wc.loadURL(s.url).catch(() => {}); }, 60_000); });
    wc.loadURL(s.url).catch(() => {});
  }
  drop(host) {
    const view = this.hidden.get(host);
    this.hidden.delete(host);
    if (view && !view.webContents.isDestroyed()) view.webContents.close();
  }
  hostOfContents(wc) { for (const [host, v] of this.hidden) if (v.webContents === wc) return host; return null; }

  /** Many sites say how many messages wait in their title: "(3) Inbox". */
  count(s, title) { s.count = Number(/^\s*[([](\d{1,4})\+?[)\]]/.exec(title ?? '')?.[1] ?? 0); }
  badge() {
    const waiting = this.list.reduce((n, s) => n + (s.count ?? 0), 0);
    const all = waiting + this.browser.watch.items.filter((i) => !i.read).length;
    if (all === this.shown) return;
    this.shown = all;
    if (mac || process.platform === 'linux') app.setBadgeCount(all);
    this.icon?.setToolTip(waiting ? `Yggdrasil: ${waiting} waiting` : 'Yggdrasil');
  }

  /** Brings a site to the front, as a tab. */
  reveal(s, url) {
    const o = url ? null : this.tabFor(s);
    const w = o?.win ?? this.browser.normalWindow();
    if (w.win.isMinimized()) w.win.restore();
    w.win.show();
    w.win.focus();
    if (o) w.activate(o.tab.id);
    else {
      const at = url ?? this.hidden.get(s.host)?.webContents.getURL();
      w.open({ url: /^https?:/.test(at ?? '') ? at : s.url, spaceId: this.browser.spaces.some((x) => x.id === s.spaceId) ? s.spaceId : w.spaceId });
    }
    this.check();
  }

  /** With no windows left, an icon in the tray is the way back. A Mac has the Dock. */
  tray() {
    const need = !mac && this.needed && !this.browser.windows.size;
    if (!need) { this.icon?.destroy(); this.icon = null; return; }
    if (!this.icon) {
      this.icon = new Tray(nativeImage.createFromPath(path.join(app.getAppPath(), 'resources', 'icon.png')).resize({ width: 24, height: 24 }));
      this.icon.setToolTip('Yggdrasil');
      this.icon.on('click', () => this.open());
    }
    this.icon.setContextMenu(Menu.buildFromTemplate(sayMenu(this.menu())));
  }
  open() { const w = this.browser.normalWindow(); w.win.show(); w.win.focus(); this.check(); }
  menu() {
    return [...this.list.map((s) => ({ label: s.count ? `${s.title} (${s.count})` : s.title, click: () => this.reveal(s) })), { type: 'separator' }, { label: 'Open Yggdrasil', click: () => this.open() }, { label: 'Quit', click: () => this.browser.quit() }];
  }
}
