import { BaseWindow, dialog, Menu, WebContentsView, clipboard, shell } from 'electron';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { matchesDomain, siteOf, hostOf, isLocalHost } from '../shared/url.js';
import { isHere } from '../shared/here.js';
import { say, sayMenu } from './language.js';
import { storeId } from '../shared/extensions.js';
import { readerSource, readerUrl } from './reader.js';
import { savesItself } from './memory.js';
import { Suite } from './suite.js';
import { inScope } from '../shared/webapps.js';
import { pickCode } from './watch.js';
import { laterTimes, sayWhen } from '../shared/when.js';
import { marksTree } from '../shared/marks.js';

const UI_PRELOAD = path.join(import.meta.dirname, '../preload/ui.cjs');
const mac = process.platform === 'darwin';
const TITLES = { home: 'New tab', settings: 'Settings', library: 'Library', updates: 'Updates', manager: 'Task manager', notes: 'Notes', ...Suite.titles };
const INTERNAL = /^(file|ygg|ygg-[a-z]+):/; // Addresses a web page may not open.

/** Finds the video or sound that was right-clicked and does something with it. */
const mediaCode = (src, code) => `(async () => { const all = [...document.querySelectorAll('video, audio')]; const m = all.find((x) => (x.currentSrc || x.src) === ${JSON.stringify(src)}) ?? all[0]; if (m) await (${code}); })()`;

const HUES = [255, 25, 145, 60, 300, 205, 345, 95];

/** One browser window: a transparent interface view, plus one sandboxed view per awake tab. */
export class Window {
  constructor(browser, { isPrivate = false, saved = null, webapp = null, tab = null } = {}) {
    this.browser = browser;
    this.id = randomUUID();
    this.isPrivate = isPrivate;
    this.webapp = webapp; // One of WebApps: this window holds that site and nothing else.
    this.privatePartition = `private-${this.id}`;
    this.tabs = [];
    this.closed = [];
    this.asks = [];
    this.picked = new Set(); // Tabs chosen together, by id
    this.groups = saved?.groups ?? []; // { id, name, hue, folded, spaceId }
    this.name = webapp?.name ?? saved?.name ?? '';
    this.active = null;
    this.split = null; // { left, right } tab ids
    this.lastIn = {}; // space id → tab id to return to
    this.panes = [];
    this.overlay = false;
    this.spaceId = isPrivate ? 'private' : saved?.spaceId ?? (browser.spaces.find((x) => x.id === webapp?.spaceId) ?? browser.spaces[0]).id;

    this.win = new BaseWindow({
      width: 1360, height: 880, ...(saved ?? webapp)?.bounds, minWidth: 560, minHeight: 400, show: false, title: this.name || browser.title(),
      backgroundColor: browser.dark() || browser.settings.get('look.frame') === 'deep' ? '#131a18' : '#e9eceb',
      ...(mac ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 18, y: 20 } } : { frame: false }),
    });
    this.ui = new WebContentsView({ webPreferences: { preload: UI_PRELOAD, partition: 'ygg-ui', sandbox: true, spellcheck: false } });
    this.ui.setBackgroundColor('#00000000');
    this.win.contentView.addChildView(this.ui);
    const wc = this.ui.webContents;
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    wc.on('will-navigate', (e) => e.preventDefault());
    wc.on('before-input-event', (e, input) => this.onKey(e, input));
    wc.on('render-process-gone', () => wc.reload());
    wc.on('context-menu', (_e, p) => { this.fieldMenu(p).catch(() => {}); });
    wc.once('did-finish-load', () => { wc.setZoomFactor(browser.scale()); this.loaded = true; if (this.drawn) this.appear(); else setTimeout(() => this.appear(), 4000); });
    wc.loadURL('ygg://ui/index.html');

    this.win.on('resize', () => this.fit());
    for (const e of ['maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen']) this.win.on(e, () => { this.fit(); this.push(); });
    this.win.on('focus', () => { browser.lastWindow = this; browser.profiles.used(); browser.nameProfile(); });
    this.win.on('close', (e) => { if (!this.sure && this.tabs.some((t) => t.view && t.dirty)) { e.preventDefault(); this.closeSafely(); return; } this.closing = true; if (webapp) { webapp.bounds = { ...this.win.getNormalBounds(), maximized: this.win.isMaximized() }; browser.webapps.store.save(); } browser.windowClosing(this); });
    this.win.on('closed', () => {
      browser.speech.captionsOff(this);
      for (const t of this.tabs) this.destroyView(t);
      if (!wc.isDestroyed()) wc.close();
      browser.windowClosed(this);
    });
    if ((saved ?? webapp)?.bounds?.maximized) this.win.maximize();

    for (const t of saved?.tabs ?? []) this.tabs.push(this.makeTab({ ...t, asleep: !t.page, id: t.id }));
    const first = this.tabs.find((t) => t.id === saved?.active) ?? this.tabs.find((t) => t.spaceId === this.spaceId);
    if (tab) this.takeIn(tab); else if (first) this.activate(first.id); else this.open(webapp ? { url: webapp.url } : {});
    this.fit();
  }

  /** Shows the window once there's something in it: the interface says when it has drawn itself. If it never does, a few seconds are enough. */
  appear() {
    if (this.shown || this.win.isDestroyed()) return;
    this.shown = true;
    this.win.show();
    this.focusContent();
  }

  // ── Tabs ────────────────────────────────────────────────────────────────

  makeTab(init = {}) {
    return {
      id: randomUUID(), spaceId: this.spaceId, url: '', title: '', icon: null, pinned: false, page: null, view: null, nav: null,
      asleep: false, loading: false, audible: false, muted: false, error: null, dirty: false, blocked: {}, hover: '', held: null,
      openedBy: null, group: null, upgradedFrom: null, at: Date.now(), ...init,
    };
  }

  /** An ordinary window, whose tabs are kept for next time. */
  get plain() { return !this.isPrivate && !this.webapp; }
  get(id) { return this.tabs.find((t) => t.id === id); }
  get current() { return this.get(this.active); }
  inSpace(id = this.spaceId) { return this.tabs.filter((t) => t.spaceId === id); }
  partition(tab) {
    if (this.isPrivate) return this.privatePartition;
    if (Suite.owns(tab.url)) return Suite.partition;
    return this.browser.partitionOf(tab.spaceId);
  }

  open({ url = null, page = url ? null : 'home', background = false, spaceId = this.spaceId, after = null, webContents = null, nav = null, title = '', group, asleep = !!nav } = {}) {
    if (this.webapp && this.tabs.length) { // A web app's window has one page. Anything else goes to the browser.
      const w = this.browser.normalWindow();
      if (!background) w.win.focus();
      return w.open({ url, page, background, spaceId, webContents, nav, title });
    }
    const opener = this.get(after ?? (url ? this.active : null));
    const joins = group ?? (opener?.spaceId === spaceId ? opener.group : null);
    const tab = this.makeTab({ url: url ?? '', page, spaceId, nav, title, openedBy: after ?? (background ? this.active : null), asleep, group: this.groups.some((g) => g.id === joins) ? joins : null });
    const from = after ?? (url && this.browser.settings.get('tabs.nextTo') ? this.active : null);
    let i = from ? this.tabs.findIndex((t) => t.id === from) + 1 : 0;
    const family = new Set([from]); // Go after everything already hanging from that tab.
    if (i) for (; this.tabs[i] && family.has(this.tabs[i].openedBy); i++) family.add(this.tabs[i].id);
    this.tabs.splice(i || this.tabs.length, 0, tab);
    if (webContents) this.attach(tab, new WebContentsView({ webContents }));
    else if (url && !nav && !asleep) this.load(tab, url);
    if (!background) this.activate(tab.id);
    this.changed();
    return tab;
  }

  createView(tab) {
    const session = this.browser.sessions.get(this.partition(tab));
    const view = new WebContentsView({ webPreferences: {
      session, sandbox: true, contextIsolation: true, nodeIntegrationInSubFrames: true, // Only so filters reach frames; nothing is exposed.
      spellcheck: true, autoplayPolicy: 'document-user-activation-required', disableDialogs: false, safeDialogs: true,
    } });
    tab.partition = this.partition(tab);
    this.attach(tab, view);
  }

  attach(tab, view) {
    const wc = view.webContents;
    tab.view = view;
    Object.defineProperty(tab, 'win', { value: this, writable: true, configurable: true, enumerable: false }); // Whoever holds the tab now. It can move to another window.
    tab.asleep = false;
    view.setBackgroundColor('#ffffff');
    view.setBorderRadius(this.browser.settings.get('look.radius'));
    view.setVisible(false);
    // Pages measure themselves as they load, so a new one starts at the size it will have.
    const { width, height } = this.win.getContentBounds();
    view.setBounds(this.panes[0] ?? { x: 0, y: 0, width, height });
    this.win.contentView.addChildView(view, 0);
    this.browser.tabsByContents.set(wc.id, { tab, win: this });
    this.browser.extensions.addTab(tab, this);
    this.browser.sessions.applyWebRTC(wc);
    this.browser.devices.watch(wc, wc.session);

    const set = (patch) => { Object.assign(tab, patch); tab.win.changed(); };
    wc.on('did-start-navigation', (d) => {
      if (!d.isMainFrame || d.isSameDocument) return;
      if (d.url.startsWith('chrome-error:')) return;
      tab.going = d.url;
      tab.win.browser.share.drop(tab); tab.win.browser.devices.drop(tab);
      tab.blocked = {}; tab.cleanedAt = 0; tab.toldHeavy = false; tab.dirty = false; tab.hover = ''; tab.stale = false; tab.form = null; tab.key = null; tab.fields = null; tab.manifest = null;
      tab.win.asks = tab.win.asks.filter((a) => (a.tab === tab && !a.lasting ? (a.reply(false), false) : true));
      set({ error: null });
    });
    const arrived = (url) => {
      if (url.startsWith('chrome-error:')) return;
      if (!tab.win.focusBlocks(url)) tab.held = null;
      set({ url });
      wc.setZoomFactor(tab.win.browser.sites.get(url).zoom ?? 1);
      if (!tab.win.isPrivate && tab.win.browser.settings.get('privacy.history')) tab.win.browser.history.visit(url, wc.getTitle());
    };
    wc.on('did-navigate', (_e, url) => {
      if (tab.stale) return; // Started before a focus session held this tab, and landed too late.
      tab.icon = tab.win.browser.icon(url); if (url.startsWith('https:')) tab.upgradedFrom = null;
      tab.win.browser.translate.left(tab);
      arrived(url);
    });
    wc.on('did-navigate-in-page', (_e, url, main) => { if (main) arrived(url); });
    wc.on('page-title-updated', (_e, title) => {
      if (tab.held) return;
      set({ title });
      if (!tab.win.isPrivate) tab.win.browser.history.retitle(tab.url, title);
    });
    wc.on('page-favicon-updated', (_e, icons) => tab.win.browser.loadIcon(tab, icons, wc.session, this).then(() => tab.win.changed()));
    wc.on('dom-ready', () => { if (readerSource(wc.getURL())) tab.win.browser.dressReader(wc); });
    wc.on('did-start-loading', () => set({ loading: true }));
    wc.on('did-stop-loading', () => {
      // Going back to a restored entry fires no title event, because the title was already known.
      const title = !tab.held && tab.url === wc.getURL() && wc.getTitle();
      set({ loading: false, ...(title && { title }) });
      tab.win.browser.passwords.settled(tab, this);
      if (!tab.held && !tab.error) tab.win.browser.translate.look(tab, this).catch(() => { /* The page has gone. */ });
    });
    wc.on('did-fail-load', (_e, code, reason, url, main) => {
      if (main && code === -20 && !tab.error && !tab.held && tab.url !== url && wc.getURL() === url && wc.navigationHistory.canGoBack()) { wc.navigationHistory.goBack(); return; } // Stopped, and left before the stop had landed.
      if (!main || code === -3 || code === -20) return; // Cancelled by the user, a focus session or a warning.
      if (tab.upgradedFrom && url.startsWith('https:')) set({ error: { kind: 'insecure', url: tab.upgradedFrom, host: hostOf(url) } });
      else set({ error: { kind: code <= -200 && code > -300 ? 'certificate' : 'failed', url, host: hostOf(url), reason, local: isLocalHost(hostOf(url)) } });
    });
    wc.on('render-process-gone', (_e, d) => { if (d.reason !== 'clean-exit') set({ loading: false, error: { kind: 'crashed', url: tab.url, host: hostOf(tab.url) } }); });
    wc.on('audio-state-changed', (e) => set({ audible: e.audible }));
    wc.on('update-target-url', (_e, url) => { tab.hover = url; if (tab.id === tab.win.active) tab.win.send('hover', url); });
    wc.on('found-in-page', (_e, r) => { if (r.finalUpdate) tab.win.send('found', { index: r.activeMatchOrdinal, total: r.matches }); });
    wc.on('focus', () => { if (tab.win.visibleIds().includes(tab.id) && tab.win.active !== tab.id) { tab.win.active = tab.id; tab.win.changed(); } });
    // Once someone has silenced a page's messages, it may still send them as fast as it can, and answering them all would hold up every window.
    const [say] = wc.listeners('-run-dialog');
    let unasked = 0;
    if (say) wc.off('-run-dialog', say).on('-run-dialog', (info, done) => {
      const from = Date.now();
      say.call(wc, info, (...said) => { if (Date.now() - from > 30 || ++unasked < 50) done(...said); else setTimeout(done, 1000, ...said); });
    });
    wc.on('unresponsive', () => tab.win.hung(tab));
    wc.on('responsive', () => tab.win.unhung(tab));
    wc.on('zoom-changed', (_e, way) => { if (tab.id === tab.win.active) tab.win.zoom(way === 'in' ? 0.1 : -0.1); }); // Control and the wheel.
    wc.on('before-input-event', (e, input) => { tab.gestureAt = Date.now(); tab.win.onKey(e, input, tab); });
    wc.on('before-mouse-event', (_e, m) => { if (m.type === 'mouseDown' || m.type === 'mouseUp') tab.gestureAt = Date.now(); });
    wc.on('context-menu', (_e, p) => tab.win.pageMenu(tab, p));
    wc.on('enter-html-full-screen', () => { tab.win.fullscreenTab = tab; tab.win.wasFullscreen = tab.win.win.isFullScreen(); tab.win.win.setFullScreen(true); tab.win.fit(); });
    wc.on('leave-html-full-screen', () => { tab.win.fullscreenTab = null; if (!tab.win.wasFullscreen) tab.win.win.setFullScreen(false); tab.win.fit(); });
    wc.on('did-redirect-navigation', (d) => { if (d.isMainFrame) tab.going = d.url; });
    wc.on('will-prevent-unload', (e) => { if (tab.win.leave([tab])) e.preventDefault(); else set({ url: wc.getURL(), loading: false }); });
    wc.on('will-navigate', (d) => {
      if (Suite.owns(tab.url)) { if (!Suite.owns(d.url)) { d.preventDefault(); if (/^https?:/.test(d.url)) tab.win.open({ url: d.url, spaceId: tab.spaceId, after: tab.id }); } } // The suite's session is for the suite only.
      else if (INTERNAL.test(d.url)) d.preventDefault();
    });
    wc.on('destroyed', () => { if (tab.view === view) { tab.view = null; if (tab.win.get(tab.id) && !tab.win.closing) tab.win.close(tab.id); } });
    wc.setWindowOpenHandler(({ url, disposition }) => {
      if (Suite.owns(tab.url)) { if (Suite.owns(url) || /^https?:/.test(url)) tab.win.open({ url, spaceId: tab.spaceId, after: tab.id }); return { action: 'deny' }; }
      if (INTERNAL.test(url) || url.startsWith('javascript:')) return { action: 'deny' };
      const clicked = Date.now() - (tab.gestureAt ?? 0) < 1500;
      if (!clicked && tab.win.browser.settings.get('shields.popups') && tab.win.browser.shields.activeFor(tab.url)) {
        tab.win.send('notice', { text: `Blocked a pop-up from ${hostOf(tab.url)}`, action: { label: 'Open it', url } });
        return { action: 'deny' };
      }
      return {
        action: 'allow', outlivesOpener: true,
        // Adopting the real child contents keeps window.opener intact, which sign-in pop-ups rely on.
        createWindow: (options) => {
          // Without `options.webContents` (noopener, middle-click) there is no opener to keep: open normally.
          const child = tab.win.open({ url, spaceId: tab.spaceId, after: tab.id, background: disposition === 'background-tab', webContents: options.webContents });
          return child.view.webContents;
        },
      };
    });
    if (tab.muted) wc.setAudioMuted(true);
  }

  load(tab, url) {
    if (tab.view && tab.partition !== this.partition({ ...tab, url })) this.destroyView(tab); // In or out of the suite.
    tab.url = url;
    if (!tab.view) this.createView(tab);
    const cameFromHome = tab.page === 'home' || (Suite.owns(url) && Suite.pages?.includes(tab.page));
    Object.assign(tab, { page: null, error: null, url, nav: null, title: cameFromHome || !tab.title ? hostOf(url) || url : tab.title, fromHome: tab.fromHome || cameFromHome });
    tab.held = this.focusBlocks(url) ? url : null;
    if (tab.held) {
      tab.view.webContents.stop();
      tab.stale = true; // Some loads are past cancelling; see did-navigate.
      this.changed();
      return;
    }
    this.begin(tab, (wc) => wc.loadURL(url).catch(() => {})); // Failures arrive through did-fail-load.
    this.changed();
  }

  /** A focus session stopped this tab on its way to `url`. */
  hold(tab, url) {
    Object.assign(tab, { held: url, url, title: hostOf(url), icon: this.browser.icon(url), loading: false });
    this.changed();
  }

  /** Stops at a warning instead of a dangerous page. */
  warn(tab, url, listed) {
    Object.assign(tab, { url, title: 'Dangerous site', icon: null, loading: false, error: { kind: 'danger', url, host: hostOf(url), listed } });
    this.changed();
  }

  /** Starts a load, after the session's extensions if they're still loading. Only the newest one counts. */
  begin(tab, start) {
    const wc = tab.view.webContents;
    const waiting = this.browser.extensions.loading(this.partition(tab));
    const turn = tab.turn = {};
    if (!waiting) { start(wc); return; }
    waiting.then(() => { if (tab.turn === turn && !tab.held && tab.view?.webContents === wc && !wc.isDestroyed()) start(wc); });
  }

  /** Let held pages load once the session is over. */
  release() {
    for (const tab of this.tabs) {
      if (!tab.held || !tab.view || this.focusBlocks(tab.held)) continue;
      const { held, heldNav } = tab;
      tab.held = null; tab.heldNav = null;
      if (heldNav?.entries?.length) this.begin(tab, (wc) => wc.navigationHistory.restore(heldNav).catch(() => {}));
      else if (tab.page) tab.url = held;
      else this.load(tab, held);
    }
  }

  destroyView(tab) {
    const { view } = tab;
    if (!view) return;
    this.browser.cast.gone(tab);
    tab.view = null;
    if (!this.win.isDestroyed()) this.win.contentView.removeChildView(view);
    if (view.webContents && !view.webContents.isDestroyed()) {
      this.browser.tabsByContents.delete(view.webContents.id);
      view.webContents.close();
    }
  }

  snapshot(tab) {
    if (!tab.view) return tab.nav;
    if (tab.heldNav) return tab.heldNav;
    const h = tab.view.webContents.navigationHistory;
    const entries = h.getAllEntries().filter((e) => /^https?:/.test(e.url) || Suite.owns(e.url));
    if (!entries.length) return null;
    const at = h.getEntryAtIndex(h.getActiveIndex())?.url;
    return { entries: entries.slice(-30), index: Math.max(0, entries.slice(-30).findLastIndex((e) => e.url === at)) };
  }

  sleep(id) {
    const tab = this.get(id);
    if (!tab?.view || tab.page || this.visibleIds().includes(id)) return false;
    if (tab.dirty && savesItself(hostOf(tab.url)) && !tab.agreed) { this.askToSleep(tab); return false; }
    tab.agreed = false;
    tab.url = readerSource(tab.url) ?? tab.url;
    tab.nav = this.snapshot(tab);
    this.destroyView(tab);
    Object.assign(tab, { asleep: true, loading: false, audible: false, dirty: false });
    this.changed();
    return true;
  }

  /** Documents that save themselves are asked, the way closing them would, and keep their tab awake if they object. */
  askToSleep(tab) {
    const { view } = tab;
    if (tab.asking) return;
    tab.asking = true;
    this.unsaved(tab).then((no) => {
      tab.asking = false;
      if (no || tab.view !== view) return;
      tab.agreed = true;
      if (!this.sleep(tab.id)) tab.agreed = false;
    });
  }

  wake(tab) {
    const { nav, url } = tab;
    this.createView(tab);
    tab.nav = null;
    if (this.focusBlocks(url)) { tab.held = url; tab.heldNav = nav; return; }
    const wc = tab.view.webContents;
    // Moving through history before the restored entry commits crashes the renderer, so back() and forward() wait for this.
    tab.waking = new Promise((done) => {
      for (const e of ['did-navigate', 'did-fail-load', 'destroyed']) wc.once(e, done);
      setTimeout(done, 10_000);
    }).then(() => { tab.waking = null; });
    if (nav?.entries?.length) this.begin(tab, () => wc.navigationHistory.restore(nav).catch(() => {}));
    else if (url) this.begin(tab, () => wc.loadURL(url).catch(() => {}));
  }

  activate(id) {
    const tab = this.get(id);
    if (!tab) return;
    this.picked.clear();
    const previous = this.current;
    if (previous) previous.at = Date.now();
    if (tab.spaceId !== this.spaceId) this.spaceId = tab.spaceId;
    this.active = id;
    this.lastIn[tab.spaceId] = id;
    tab.at = Date.now();
    if (this.split && ![this.split.left, this.split.right].includes(id)) this.splitHidden = true;
    else this.splitHidden = false;
    for (const v of this.visibleIds().map((x) => this.get(x))) if (v.asleep && !v.page) this.wake(v);
    this.browser.extensions.selectTab(tab, this);
    this.browser.speech.follow(this);
    this.changed();
    this.focusContent();
  }

  // ── Several tabs at once ────────────────────────────────────────────────

  pick(ids) {
    const mine = new Set(this.inSpace().map((t) => t.id));
    this.picked = new Set(ids.filter((id) => mine.has(id)));
    if (this.picked.size < 2) this.picked.clear(); // One tab is just that tab.
    this.changed();
  }
  /** The chosen tabs in their order. With an id, only if that tab is among them. Otherwise that tab, or the one in use. */
  chosen(id) {
    const all = this.inSpace().filter((t) => this.picked.has(t.id));
    return all.length > 1 && (!id || this.picked.has(id)) ? all : [this.get(id ?? this.active)].filter(Boolean);
  }
  /** One thing done to every tab given. */
  together(what, tabs, more) {
    const { browser } = this;
    const ids = tabs.map((t) => t.id);
    const pages = tabs.filter((t) => !t.page && /^https?:/.test(t.url));
    if (!['mute', 'pin'].includes(what)) this.picked.clear();
    const act = {
      close: () => { const keep = ids.includes(this.active) && this.inSpace().find((t) => !ids.includes(t.id)); if (keep) this.activate(keep.id); for (const id of ids) this.close(id); },
      pin: () => { const on = !tabs.every((t) => t.pinned); for (const t of tabs) Object.assign(t, { pinned: on, group: on ? null : t.group }); },
      mute: () => { const on = !tabs.every((t) => t.muted); for (const t of tabs) { t.muted = on; t.view?.webContents.setAudioMuted(on); } },
      group: () => { const g = this.group(ids, more); if (g && !more) this.sendFocused('editGroup', g); },
      ungroup: () => { for (const t of tabs) t.group = null; },
      bookmark: () => browser.bookmarkAll(this, tabs),
      snooze: () => { for (const t of pages) browser.snooze(this, t.id, more); this.send('notice', { text: `${pages.length} ${pages.length === 1 ? 'tab' : 'tabs'} snoozed.` }); },
      sleep: () => { const seen = this.visibleIds(); for (const t of tabs) if (t.view && !t.page && !seen.includes(t.id)) this.sleep(t.id); },
      world: () => { for (const id of ids) this.move(id, null, more); },
      window: () => browser.handOverAll(tabs, this, { to: more }),
      duplicate: () => { for (const t of tabs) if (t.url) this.open({ url: t.url, spaceId: t.spaceId, after: t.id, background: true }); },
      reload: () => { for (const t of pages) if (t.view) t.view.webContents.reload(); },
      copy: () => { clipboard.writeText(pages.map((t) => browser.clean(readerSource(t.url) ?? t.url)).join('\n')); this.send('notice', { text: `${pages.length} ${pages.length === 1 ? 'address' : 'addresses'} copied.` }); },
    }[what];
    act?.();
    this.changed();
  }
  pagesOf(tabs) { return tabs.filter((t) => !t.page).map((t) => ({ url: readerSource(t.url) ?? t.url, title: t.title })); }
  tabsMenu(tabs) {
    const n = tabs.length;
    const go = (what, more) => () => this.together(what, tabs, more);
    const seen = this.visibleIds();
    const worlds = this.browser.spaces.filter((s) => s.id !== this.spaceId);
    const rest = [...this.browser.windows].filter((w) => w !== this && w.plain);
    const whole = n === this.tabs.length;
    Menu.buildFromTemplate(sayMenu([
      { label: `${n} tabs`, enabled: false },
      { label: tabs.every((t) => t.pinned) ? 'Unpin' : 'Pin', click: go('pin') },
      { label: 'Duplicate', enabled: tabs.some((t) => t.url), click: go('duplicate') },
      { label: 'Reload', enabled: tabs.some((t) => t.view && !t.page), click: go('reload') },
      { label: 'Add to group', enabled: tabs.some((t) => !t.page), submenu: [
        { label: 'New group', click: go('group') },
        ...this.groups.filter((g) => g.spaceId === this.spaceId).map((g) => ({ label: g.name || 'Unnamed group', click: go('group', g.id) })),
        ...(tabs.some((t) => t.group) ? [{ type: 'separator' }, { label: 'Remove from group', click: go('ungroup') }] : []),
      ] },
      { label: 'Snooze until', enabled: tabs.some((t) => !t.page) && !this.isPrivate, submenu: laterTimes().map(([label, at]) => ({ label: `${label}, ${sayWhen(at)}`, click: go('snooze', at) })) },
      { label: tabs.every((t) => t.muted) ? 'Unmute' : 'Mute', click: go('mute') },
      { label: 'Put to sleep', enabled: tabs.some((t) => t.view && !t.page && !seen.includes(t.id)), click: go('sleep') },
      { label: 'Bookmark', enabled: !this.isPrivate && tabs.some((t) => !t.page), click: go('bookmark') },
      { label: 'Add to collection', enabled: !this.isPrivate && tabs.some((t) => !t.page), submenu: this.browser.collections.menu(this, () => this.pagesOf(tabs)) },
      { type: 'separator' },
      { label: 'Move to world', visible: !this.isPrivate && worlds.length > 0, submenu: worlds.map((s) => ({ label: s.name, click: go('world', s.id) })) },
      { label: 'Move to new window', visible: this.plain, enabled: !whole, click: go('window') },
      { label: 'Move to window', visible: this.plain && rest.length > 0, submenu: rest.map((w) => ({ label: w.name || w.current?.title || 'Yggdrasil', click: go('window', w) })) },
      { label: 'Copy addresses', enabled: tabs.some((t) => t.url), click: go('copy') },
      { type: 'separator' },
      { label: 'Close', click: go('close') },
    ])).popup({ window: this.win });
  }

  /** Whether the page says it holds something that isn't saved. One that hangs doesn't get a say. */
  unsaved(tab) {
    if (!tab.view || !tab.dirty) return Promise.resolve(false);
    const code = "(() => { const e = document.createEvent('BeforeUnloadEvent'); e.initEvent('beforeunload', false, true); window.dispatchEvent(e); return e.defaultPrevented || !!e.returnValue; })()";
    return Promise.race([tab.view.webContents.executeJavaScript(code).catch(() => false), new Promise((r) => { setTimeout(r, 1000, false); })]);
  }
  /** Asks whether to leave work behind. Only the system's own dialog can hold up a page that is on its way out. */
  leave(tabs) {
    this.activate(tabs[0].id);
    const where = tabs.length > 1 ? `${tabs.length} tabs` : hostOf(tabs[0].url);
    this.asking = true;
    const go = dialog.showMessageBoxSync(this.win, { type: 'question', message: say('Leave without saving?'), detail: say(`What you typed in ${where} may be lost.`), buttons: ['Leave', 'Stay'].map((b) => say(b)), defaultId: 1, cancelId: 1, noLink: true }) === 0;
    this.asking = false;
    if (!go) { this.browser.quitting = false; this.browser.keepSession = false; } // Staying also calls off quitting.
    return go;
  }
  async closeSafely() {
    if (this.checking) return;
    this.checking = true;
    const said = await Promise.all(this.tabs.map((t) => this.unsaved(t)));
    const held = this.tabs.filter((_t, i) => said[i]);
    this.sure = !held.length || this.leave(held);
    this.checking = false;
    const { quitting } = this.browser;
    if (this.sure) { if (quitting) this.browser.quit(); else this.win.close(); }
  }

  close(id, { sure = false } = {}) {
    const i = this.tabs.findIndex((t) => t.id === id);
    if (i < 0) return;
    const tab = this.tabs[i];
    if (!sure && tab.view && tab.dirty && !tab.leaving) {
      tab.leaving = true; // A second try closes it without asking.
      this.unsaved(tab).then((yes) => { if (this.tabs.includes(tab) && (!yes || this.leave([tab]))) this.close(id, { sure: true }); tab.leaving = false; });
      return;
    }
    this.browser.share.drop(tab); this.browser.devices.drop(tab);
    if (!tab.page && tab.url) {
      this.closed.push({ at: Date.now(), url: tab.url, title: tab.title, nav: this.snapshot(tab), spaceId: tab.spaceId, group: tab.group });
      this.closed.splice(0, this.closed.length - 25);
    }
    this.asks = this.asks.filter((a) => (a.tab === tab ? (a.reply(false), false) : true));
    const siblings = this.inSpace(tab.spaceId);
    const at = siblings.indexOf(tab);
    const partner = this.split && [this.split.left, this.split.right].find((x) => x !== id);
    const wasSplit = this.split && (this.split.left === id || this.split.right === id);
    this.tabs.splice(i, 1);
    for (const t of this.tabs) if (t.openedBy === id) t.openedBy = tab.openedBy; // Its branches move up to where it hung.
    this.destroyView(tab);
    if (wasSplit) this.split = null;
    if (this.active === id) {
      this.active = null;
      const next = (wasSplit && this.get(partner)) || siblings.find((t) => t.id === tab.openedBy) || siblings[at + 1] || siblings[at - 1];
      if (next) this.activate(next.id); else if (this.webapp) this.win.close(); else this.open();
    }
    this.changed();
  }

  reopen(i) {
    // Whichever closed last comes back: a tab of this window, or a whole window.
    if (i === undefined) {
      const w = !this.isPrivate && this.browser.closedWindows.at(-1);
      if (w && w.at > (this.closed.at(-1)?.at ?? 0)) { this.browser.closedWindows.pop(); this.browser.newWindow({ saved: w.saved }); return; }
      i = this.closed.length - 1;
    }
    const [t] = this.closed.splice(i, 1);
    if (!t) return;
    const known = this.isPrivate || this.browser.spaces.some((s) => s.id === t.spaceId);
    this.open({ ...t, page: null, spaceId: known ? t.spaceId : this.spaceId });
  }

  /** Lets go of a tab without closing it, page and all, so another window can take it. */
  letGo(tab) {
    const siblings = this.inSpace(tab.spaceId);
    const at = siblings.indexOf(tab);
    if (this.split && [this.split.left, this.split.right].includes(tab.id)) this.split = null;
    if (this.fullscreenTab === tab) this.fullscreenTab = null;
    this.asks = this.asks.filter((a) => (a.tab === tab ? (a.reply(false), false) : true));
    this.tabs.splice(this.tabs.indexOf(tab), 1);
    for (const t of this.tabs) if (t.openedBy === tab.id) t.openedBy = tab.openedBy;
    if (tab.view) this.win.contentView.removeChildView(tab.view);
    Object.assign(tab, { openedBy: null, group: null });
    if (this.active !== tab.id) { this.changed(); return; }
    this.active = null;
    const next = siblings[at + 1] ?? siblings[at - 1] ?? this.tabs[0];
    if (next) this.activate(next.id); else this.win.close();
  }

  /** Takes a tab another window let go of, before one of its own or at the end. */
  takeIn(tab, before = null) {
    const i = before ? this.tabs.findIndex((t) => t.id === before) : -1;
    this.tabs.splice(i < 0 ? this.tabs.length : i, 0, tab);
    tab.group = this.get(before)?.group ?? null;
    if (tab.view) {
      tab.win = this;
      tab.view.setVisible(false);
      this.win.contentView.addChildView(tab.view, 0);
      this.browser.tabsByContents.set(tab.view.webContents.id, { tab, win: this });
      this.browser.extensions.moveTab(tab, this);
    }
    this.activate(tab.id);
  }

  /** The tab beside this one in its own row: pinned, in the same group, or loose. */
  beside(id, by) {
    const tab = this.get(id);
    const row = this.inSpace(tab?.spaceId).filter((t) => !t.pinned === !tab.pinned && t.group === tab.group && t.openedBy === tab.openedBy);
    return row[row.indexOf(tab) + by] ?? null;
  }
  /** Moves a tab one place, for anyone who can't drag it. */
  nudge(id, by) {
    const next = this.beside(id, by);
    if (!next) return;
    const [a, b] = [this.get(id), next].map((t) => this.tabs.indexOf(t));
    [this.tabs[a], this.tabs[b]] = [this.tabs[b], this.tabs[a]];
    this.changed();
  }

  move(id, beforeId, spaceId) {
    const tab = this.get(id);
    if (!tab || id === beforeId) return;
    if (spaceId && spaceId !== tab.spaceId) {
      // Crossing into a space with separate cookies means reloading there.
      const before = this.partition(tab);
      const wasActive = this.active === id;
      if (this.split && [this.split.left, this.split.right].includes(id)) this.split = null;
      if (wasActive) {
        const s = this.inSpace(tab.spaceId).filter((t) => t.id !== id);
        if (s.length) this.activate(s.at(-1).id); else this.open({ spaceId: tab.spaceId });
      }
      tab.spaceId = spaceId;
      tab.group = null;
      if (tab.view && this.partition(tab) !== before) { this.destroyView(tab); tab.asleep = !tab.page; tab.nav = null; }
    }
    this.tabs.splice(this.tabs.indexOf(tab), 1);
    const i = beforeId ? this.tabs.findIndex((t) => t.id === beforeId) : -1;
    this.tabs.splice(i < 0 ? this.tabs.length : i, 0, tab);
    tab.group = this.get(beforeId)?.group ?? null; // Dropped among a group's tabs, it joins them.
    this.changed();
  }

  // ── Groups ──────────────────────────────────────────────────────────────

  /** Puts tabs in a group, making one if `into` is missing. */
  group(ids, into = null, { name = '', hue } = {}) {
    const mine = ids.map((id) => this.get(id)).filter((t) => t && !t.page);
    if (!mine.length) return null;
    const { spaceId } = mine[0];
    let g = this.groups.find((x) => x.id === into);
    if (!g) {
      g = { id: randomUUID().slice(0, 8), name, hue: hue ?? HUES[this.groups.length % HUES.length], folded: false, spaceId };
      this.groups.push(g);
    }
    for (const t of mine) { t.group = g.id; t.pinned = false; }
    this.changed();
    return g.id;
  }

  ungroup(id) { for (const t of this.tabs) if (t.group === id) t.group = null; this.changed(); }
  editGroup(id, patch) { const g = this.groups.find((x) => x.id === id); if (g) { Object.assign(g, patch); this.changed(); } }
  inGroup(id) { return this.tabs.filter((t) => t.group === id); }

  /** The tab and every page opened from it. */
  family(id) {
    const ids = new Set([id]);
    for (const t of this.tabs) if (ids.has(t.openedBy)) ids.add(t.id);
    return [...ids];
  }

  /** One group for each site with two or more loose tabs. */
  groupSites() {
    const sites = Map.groupBy(this.inSpace().filter((t) => !t.pinned && !t.page && !t.group && siteOf(t.url)), (t) => siteOf(t.url));
    let n = 0;
    for (const [site, tabs] of sites) if (tabs.length > 1) { n++; this.group(tabs.map((t) => t.id), null, { name: site.replace(/\.[a-z.]+$/, '').replace(/^./, (c) => c.toUpperCase()) }); }
    return n;
  }

  setSpace(id) {
    if (this.isPrivate || !this.browser.spaces.some((s) => s.id === id)) return;
    this.spaceId = id;
    const tab = this.get(this.lastIn[id]) ?? this.inSpace(id)[0];
    if (tab && tab.spaceId === id) this.activate(tab.id); else this.open({ spaceId: id });
  }

  step(by) {
    const s = this.inSpace().toSorted((a, b) => b.pinned - a.pinned);
    this.activate(s[(s.findIndex((t) => t.id === this.active) + by + s.length) % s.length]?.id);
  }

  // ── Navigation ──────────────────────────────────────────────────────────

  async back() {
    const t = this.current;
    if (t.waking) await t.waking;
    if (t.page || !this.get(t.id)) return;
    const h = t.view?.webContents.navigationHistory;
    const under = t.view?.webContents.getURL();
    const stopped = t.held ?? (t.error?.kind === 'danger' && t.error.url);
    if (stopped && under && under !== stopped) { // Stopped before anything committed: the previous page is still there.
      Object.assign(t, { held: null, error: null, url: under, title: t.view.webContents.getTitle(), icon: this.browser.icon(under) });
      this.changed();
    } else if (h?.canGoBack()) { t.error = null; h.goBack(); } else if (t.fromHome) { t.page = 'home'; t.error = null; this.changed(); }
  }

  async forward() {
    const t = this.current;
    if (t.waking) await t.waking;
    if (!this.get(t.id)) return;
    if (t.page && t.view?.webContents.getURL()) { t.page = null; this.changed(); this.focusContent(); return; }
    t.view?.webContents.navigationHistory.goForward();
  }

  reload(hard) {
    const t = this.current;
    if (t.page || !t.view) return;
    if (t.error) this.load(t, t.error.url);
    else if (hard) t.view.webContents.reloadIgnoringCache();
    else t.view.webContents.reload();
  }

  show(page) {
    const existing = this.inSpace().find((t) => t.page === page);
    if (existing) return this.activate(existing.id);
    if (this.current?.page === 'home') { this.current.page = page; return this.changed(); }
    return this.open({ page });
  }

  async reader() {
    const t = this.current;
    if (!t.view || t.page) return;
    const wc = t.view.webContents;
    if (readerSource(t.url)) { if (this.split && !this.splitHidden) { this.split = null; this.close(t.id); } else this.back(); return; }
    const url = await readerUrl(wc).catch(() => null);
    if (url && this.browser.settings.get('reader.beside') && !this.split) { const { id } = this.open({ url, background: true, after: t.id, spaceId: t.spaceId }); this.toggleSplit(id); this.activate(id); }
    else if (url) wc.loadURL(url).catch(() => {});
    else this.send('notice', { text: 'There isn’t enough text here to read.' });
  }

  /** One of the suite's apps, in this tab if it holds nothing yet. */
  app(url) {
    const t = this.current;
    const tab = t?.page === 'home' || Suite.pages?.includes(t?.page) ? (this.load(t, url), t) : this.open({ url });
    this.focusContent();
    return tab;
  }

  zoom(by) {
    const t = this.current;
    if (!t.view || t.page) return;
    const wc = t.view.webContents;
    const z = by ? Math.min(3, Math.max(0.5, Math.round((wc.getZoomFactor() + by) * 10) / 10)) : 1;
    wc.setZoomFactor(z);
    if (!this.isPrivate) this.browser.sites.set(t.url, { zoom: z === 1 ? undefined : z });
    this.send('notice', { text: `Zoom ${Math.round(z * 100)}%` });
    this.changed();
  }

  /** Floats the video that's playing over everything else, or puts it back. */
  async floatVideo() {
    const wc = !this.current?.page && this.current?.view?.webContents;
    const code = "(async () => { if (document.pictureInPictureElement) { await document.exitPictureInPicture(); return true; } const v = [...document.querySelectorAll('video')].filter((x) => x.readyState > 0).sort((a, b) => (a.paused - b.paused) || (b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight))[0]; if (!v) return false; v.disablePictureInPicture = false; await v.requestPictureInPicture(); return true; })()";
    let done = false;
    for (const f of wc ? wc.mainFrame.framesInSubtree : []) { done = await f.executeJavaScript(code, true).catch(() => false); if (done) break; }
    if (!done) this.send('notice', { text: 'There’s no video here to float.' });
  }

  toggleSplit(id) {
    if (this.split && !this.splitHidden && !id) { this.split = null; return this.activate(this.active); }
    const left = this.active;
    const other = id !== left && this.get(id) ? id : this.open({ background: true, after: left }).id;
    this.split = { left, right: other };
    this.splitHidden = false;
    return this.activate(id ? left : other);
  }

  // ── Layout ──────────────────────────────────────────────────────────────

  visibleIds() {
    if (this.split && !this.splitHidden) return [this.split.left, this.split.right];
    return this.active ? [this.active] : [];
  }

  /** Something other than the page occupies this tab's pane. */
  covered(tab) { return !!(tab.page || tab.error || this.focusBlocks(tab.url)); }

  fit() {
    if (this.win.isDestroyed()) return;
    const { width, height } = this.win.getContentBounds();
    this.ui.setBounds({ x: 0, y: 0, width, height });
    this.place();
  }

  place() {
    if (this.win.isDestroyed()) return;
    const ids = this.visibleIds();
    for (const tab of this.tabs) {
      if (!tab.view) continue;
      const i = ids.indexOf(tab.id);
      const full = this.fullscreenTab === tab;
      const rect = full ? { ...this.ui.getBounds() } : this.panes[i];
      const visible = full || (i >= 0 && !!rect && this.panes.length === ids.length && !this.covered(tab));
      if (visible) tab.view.setBounds(rect);
      tab.view.setVisible(visible);
    }
    if (this.panel) { if (this.panelAt) this.panel.view.setBounds(this.panelAt); this.panel.view.setVisible(!!this.panelAt && !this.fullscreenTab); }
    if (this.captions) {
      const { view } = this.captions;
      const spot = this.browser.speech.spot(this, this.fullscreenTab ? this.ui.getBounds() : this.panes[ids.indexOf(this.active)]);
      if (spot) view.setBounds(spot);
      view.setVisible(!!spot);
    }
    this.raise();
  }

  /** Pages sit above the interface, except while a menu or the command bar needs to float over them. */
  raise() {
    const top = this.overlay && !this.fullscreenTab;
    if (this.uiOnTop === top && this.uiCount === this.win.contentView.children.length) return;
    this.uiOnTop = top;
    this.uiCount = this.win.contentView.children.length;
    if (this.captions) this.win.contentView.addChildView(this.captions.view);
    if (top) this.win.contentView.addChildView(this.ui);
    else this.win.contentView.addChildView(this.ui, 0);
  }

  /** An extension's side panel: { id, name, view }. One at a time. */
  showPanel(panel) {
    this.closePanel();
    this.panel = panel;
    this.panelAt = null;
    const wc = panel.view.webContents;
    panel.view.setBackgroundColor('#ffffff');
    panel.view.setBorderRadius(this.browser.settings.get('look.radius'));
    wc.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) this.open({ url }); return { action: 'deny' }; });
    wc.on('will-navigate', (e) => { if (!e.url.startsWith(`chrome-extension://${panel.id}/`)) { e.preventDefault(); if (/^https?:/.test(e.url)) this.open({ url: e.url }); } });
    wc.on('before-input-event', (e, input) => this.onKey(e, input));
    this.win.contentView.addChildView(panel.view);
    panel.view.setVisible(false); // Until the interface has made room.
    this.changed();
  }
  closePanel() {
    const p = this.panel;
    if (!p) return;
    this.panel = null;
    if (!this.win.isDestroyed()) this.win.contentView.removeChildView(p.view);
    if (!p.view.webContents.isDestroyed()) p.view.webContents.close();
    this.changed();
  }

  setLayout({ panes, overlay, panel }) {
    const k = this.browser.scale(); // The interface measures in its own, zoomed, pixels.
    const px = (p) => ({ x: Math.round(p.x * k), y: Math.round(p.y * k), width: Math.max(1, Math.round(p.width * k)), height: Math.max(1, Math.round(p.height * k)) });
    this.panes = panes.map(px);
    this.panelAt = panel && px(panel);
    this.overlay = overlay;
    this.place();
  }

  focusContent() {
    const t = this.current;
    if (t?.view && !this.covered(t)) t.view.webContents.focus();
    else this.ui.webContents.focus();
  }

  // ── State ───────────────────────────────────────────────────────────────

  changed() {
    if (this.groups.some((g) => !this.tabs.some((t) => t.group === g.id))) this.groups = this.groups.filter((g) => this.tabs.some((t) => t.group === g.id));
    this.place();
    this.push();
    if (!this.isPrivate) this.browser.saveSession();
  }

  push() {
    this.queued ??= setTimeout(() => this.pushNow(), 12);
  }

  pushNow() {
    clearTimeout(this.queued);
    this.queued = null;
    if (!this.win.isDestroyed()) this.send('state', this.state());
  }

  send(name, data) {
    if (this.queued && name !== 'state') this.pushNow(); // Keep order: "find" must not overtake the tab switch before it.
    const wc = this.ui.webContents;
    if (wc && !wc.isDestroyed()) wc.send(`ui:${name}`, data);
  }

  state() {
    const { browser } = this;
    return {
      spaces: this.isPrivate ? [{ id: 'private', name: 'Private', hue: 300, isolated: true }] : browser.spaces,
      spaceId: this.spaceId,
      isPrivate: this.isPrivate,
      name: this.name,
      webapp: this.webapp && { id: this.webapp.id, name: this.webapp.name, icon: this.webapp.icon, hue: this.webapp.hue },
      profile: browser.profile,
      groups: this.groups,
      active: this.active,
      picked: this.inSpace().filter((t) => this.picked.has(t.id)).map((t) => t.id),
      visible: this.visibleIds(),
      maximized: !this.win.isDestroyed() && this.win.isMaximized(),
      fullscreen: !this.win.isDestroyed() && this.win.isFullScreen(),
      captions: !!this.captions,
      canReopen: this.closed.length > 0 || (!this.isPrivate && browser.closedWindows.length > 0),
      closed: this.closed.map(({ url, title }, i) => ({ url, title, i })).reverse().slice(0, 6),
      focus: browser.focus,
      asks: this.asks.map(({ id, tab, host, text, target, once, yes, no, form }) => ({ id, tabId: tab.id, host, text, target, once, yes, no, form })),
      actions: browser.extensions.actions(this),
      panel: this.panel ? { id: this.panel.id, name: this.panel.name } : null,
      adding: browser.extensions.busy ?? null,
      offers: this.tabs.filter((t) => t.offer).map((t) => ({ id: t.offer.id, tabId: t.id, host: hostOf(t.offer.origin), user: t.offer.user, verdict: t.offer.verdict })),
      tabs: this.tabs.map((t) => {
        const h = !t.page && t.view?.webContents.navigationHistory;
        const source = readerSource(t.url);
        const url = source ?? t.url;
        const at = Suite.at(url);
        return {
          id: t.id, spaceId: t.spaceId, url, parent: t.openedBy ?? null, title: TITLES[t.page] ?? (at && t.title?.startsWith(at.name) ? at.name : t.title || hostOf(url) || url), icon: t.page ? null : t.icon,
          group: t.group, app: at, zoom: t.id === this.active && !t.page && t.view ? t.view.webContents.getZoomFactor() : 1, watched: !this.isPrivate && browser.watch.pages.some((p) => p.url === url),
          page: t.page ?? (t.error ? 'error' : this.focusBlocks(t.url) ? 'held' : null), error: t.error, pinned: t.pinned, asleep: t.asleep, loading: t.loading,
          audible: t.audible, muted: t.muted, reader: !!source, at: t.at,
          back: !!h && (h.canGoBack() || !!t.fromHome || !!((t.held || t.error?.kind === 'danger') && t.view.webContents.getURL())), forward: h ? h.canGoForward() : !!(t.page && t.view?.webContents.getURL()),
          blocked: Object.values(t.blocked).reduce((a, b) => a + b, 0),
          shields: browser.shields.activeFor(url), saved: browser.isBookmarked(url), key: t.key ?? null, fields: t.fields?.kind ?? null, translate: t.page || source || !t.view ? null : browser.translate.state(t), inside: !!this.webapp && inScope(url, this.webapp.scope), install: this.plain && !t.page && t.manifest ? (browser.webapps.at(url)?.id ?? true) : null, store: this.isPrivate || t.page ? null : this.storeItem(url),
        };
      }),
    };
  }

  /** On an extension's page in the Chrome Web Store, what the address bar should offer. */
  storeItem(url) {
    const id = url.startsWith('https://chrome') ? storeId(url) : null;
    return id && { id, added: !!this.browser.extensions.get(id) };
  }

  countBlocked(tab, host) {
    tab.blocked[host] = (tab.blocked[host] ?? 0) + 1;
    this.push();
  }

  focusBlocks(url) {
    const { focus, settings } = this.browser;
    return !!focus && focus.until > Date.now() && matchesDomain(url, this.browser.focusSites(settings.get('focus.sites')));
  }

  ask({ tab, what, host, text, target, reply, once, lasting, yes, no, form }) {
    const twin = this.asks.find((a) => a.tab === tab && a.what === what && a.target === target);
    if (twin) { const first = twin.reply; twin.reply = (...r) => { first(...r); reply(...r); }; return; }
    this.asks.push({ id: randomUUID(), tab, what, host, text, target, reply, once, lasting, yes, no, form });
    this.changed();
  }

  answer(id, allow, remember, typed) {
    const i = this.asks.findIndex((a) => a.id === id);
    if (i < 0) return;
    const [ask] = this.asks.splice(i, 1);
    ask.reply(allow === true, remember === true, ...(ask.form ? [typed] : []));
    this.changed();
  }

  /** A page that has stopped answering. Waiting is fine: it may come back. */
  hung(tab) {
    const wc = tab.view?.webContents;
    if (!wc || tab.error) return;
    this.ask({ tab, what: 'hung', host: hostOf(tab.url), text: 'isn’t responding.', once: true, yes: 'Stop the page', no: 'Wait', reply: (stop) => {
      if (!stop || wc.isDestroyed()) return;
      // Ended, not crashed: a system that writes a report of each crash holds on to the page until that's done.
      try { process.kill(wc.getOSProcessId() || NaN, 'SIGKILL'); } catch { wc.forcefullyCrashRenderer(); }
    } });
  }
  unhung(tab) {
    if (!this.asks.some((a) => a.tab === tab && a.what === 'hung')) return;
    this.asks = this.asks.filter((a) => a.tab !== tab || a.what !== 'hung');
    this.changed();
  }

  // ── Input ───────────────────────────────────────────────────────────────

  onKey(event, input, tab) {
    if (input.type !== 'keyDown') return;
    const id = this.browser.commands.match(input, { capturing: this.capturing });
    if (!id || (tab && Suite.at(tab.url)?.keys?.includes(id))) return; // An app may keep Save, Find and the like for itself.
    event.preventDefault();
    this.browser.commands.run(id, this);
  }

  pageMenu(tab, p) {
    const wc = tab.view.webContents;
    const { commands } = this.browser;
    const sep = { type: 'separator' };
    const cmd = (id) => ({ label: commands.title(id), click: () => commands.run(id, this) });
    const engine = this.browser.engine();
    const quote = p.selectionText.trim().slice(0, 32);
    const items = [];
    if (p.linkURL) {
      items.push(
        { label: 'Open link in new tab', click: () => this.open({ url: p.linkURL, background: true, after: tab.id, spaceId: tab.spaceId }) },
        { label: 'Open link in split view', click: () => this.toggleSplit(this.open({ url: p.linkURL, background: true, after: tab.id, spaceId: tab.spaceId }).id) },
        { label: 'Open link in new window', visible: !this.isPrivate, click: () => this.browser.newWindow({ url: p.linkURL }) },
        { label: 'Open link in private window', click: () => this.browser.newWindow({ isPrivate: true, url: p.linkURL }) },
        { label: 'Add link to collection', visible: !this.isPrivate, submenu: this.browser.collections.menu(this, () => [{ url: p.linkURL, title: p.linkText }]) },
        { label: 'Save link for later', visible: !this.isPrivate, click: () => this.browser.saveLater(p.linkURL, p.linkText) },
        { label: 'Save link as', visible: /^(https?|blob|data):/.test(p.linkURL), click: () => { this.browser.downloads.askNext = true; wc.downloadURL(p.linkURL); } },
        { label: 'Copy link', click: () => clipboard.writeText(this.browser.clean(p.linkURL)) }, sep);
    }
    if (p.mediaType === 'image') {
      items.push(
        { label: 'Open image in new tab', click: () => this.open({ url: p.srcURL, background: true, after: tab.id }), visible: /^https?:/.test(p.srcURL) },
        { label: 'Save image', click: () => wc.downloadURL(p.srcURL) },
        { label: 'Copy image', click: () => wc.copyImageAt(p.x, p.y) },
        { label: 'Copy image address', visible: /^https?:/.test(p.srcURL), click: () => clipboard.writeText(p.srcURL) },
        { label: 'Search Google for this image', visible: /^https?:/.test(p.srcURL), click: () => this.open({ url: `https://lens.google.com/uploadbyurl?url=${encodeURIComponent(p.srcURL)}`, after: tab.id }) }, ...this.browser.suite.linkMenu(this, tab, p), sep);
    }
    if (p.mediaType === 'video' || p.mediaType === 'audio') {
      const { isLooping, isControlsVisible, canLoop } = p.mediaFlags;
      const media = (code) => p.frame?.executeJavaScript(mediaCode(p.srcURL, code), true).catch(() => {});
      items.push(
        ...(p.mediaType === 'video' ? [{ label: 'Picture in picture', click: () => media('document.pictureInPictureElement === m ? document.exitPictureInPicture() : (m.disablePictureInPicture = false, m.requestPictureInPicture())') }] : []),
        { label: 'Loop', type: 'checkbox', checked: isLooping, enabled: canLoop, click: () => media('m.loop = !m.loop') },
        { label: 'Show controls', type: 'checkbox', checked: isControlsVisible, click: () => media('m.controls = !m.controls') },
        ...(/^https?:/.test(p.srcURL) ? [
          { label: 'Open in new tab', click: () => this.open({ url: p.srcURL, background: true, after: tab.id }) },
          { label: 'Save as', click: () => { this.browser.downloads.askNext = true; wc.downloadURL(p.srcURL); } },
          { label: 'Copy address', click: () => clipboard.writeText(p.srcURL) }] : []), sep);
    }
    if (p.misspelledWord) items.push(...(p.dictionarySuggestions.length ? p.dictionarySuggestions.slice(0, 5).map((word) => ({ label: word, click: () => wc.replaceMisspelling(word) })) : [{ label: 'No suggestions', enabled: false }]), { label: 'Add to dictionary', click: () => wc.session.addWordToSpellCheckerDictionary(p.misspelledWord) }, sep);
    if (p.isEditable && (tab.key || tab.fields)) items.push(...(tab.key ? [cmd('page.login')] : []), ...(tab.fields ? [cmd('page.form')] : []), sep);
    if (p.isEditable) items.push({ role: 'undo' }, { role: 'redo' }, sep, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'pasteAndMatchStyle', label: 'Paste as plain text' }, cmd('page.dictate'), { role: 'selectAll' }, sep);
    else if (quote) items.push({ role: 'copy' }, ...(mac ? [{ label: `Look up “${quote}”`, click: () => wc.showDefinitionForSelection() }] : []));
    if (quote) items.push({ label: `Search ${engine.name} for “${quote}${p.selectionText.trim().length > 32 ? '…' : ''}”`, click: () => this.open({ url: this.browser.searchFor(p.selectionText.trim()), after: tab.id }) }, sep);
    if (quote && !p.isEditable) items.push({ label: 'Save selection to Notes', visible: !this.isPrivate, click: () => this.browser.notes.clip(this, { text: p.selectionText.trim(), title: tab.title ?? '', url: tab.url }) }, ...this.browser.suite.pageMenu(this, tab, p));
    if (!items.length) items.push({ label: 'Back', enabled: wc.navigationHistory.canGoBack() || !!tab.fromHome, click: () => this.back() }, cmd('page.reload'), sep, cmd('page.reader'), cmd('page.speak'), cmd('page.bookmark'), cmd('page.later'), sep, cmd('page.watch'),
      { label: 'Watch only this part', visible: !this.isPrivate && /^https?:/.test(tab.url), click: () => this.watchPart(tab, p) }, sep, cmd('page.save'), cmd('page.shot'), cmd('page.print'), cmd('page.source'), sep);
    const extra = this.browser.extensions.menu(tab, this, p);
    if (extra.length) items.push(...extra, sep);
    if (mac && /^https?:/.test(p.linkURL || tab.url)) items.push({ role: 'shareMenu', label: say('Share'), sharingItem: { urls: [this.browser.clean(p.linkURL || tab.url)] } }, sep);
    items.push({ label: 'Inspect', click: () => wc.inspectElement(p.x, p.y) });
    Menu.buildFromTemplate(sayMenu(items)).popup({ window: this.win });
  }

  async watchPart(tab, p) {
    const z = tab.view.webContents.getZoomFactor();
    const part = await tab.view.webContents.executeJavaScriptInIsolatedWorld(998, [{ code: pickCode(p.x / z, p.y / z) }]).catch(() => null);
    if (part) this.sendFocused('watchPage', part); else this.send('notice', { text: 'There’s nothing to watch there. Try the text itself.' });
  }

  sendFocused(name, data) { this.ui.webContents.focus(); this.send(name, data ?? null); }

  /** What a web app's window offers, in place of the browser's main menu. */
  appMenu() {
    const { webapp, browser } = this;
    const go = (id, label) => ({ label, accelerator: browser.commands.key(id).replace('Mod', mac ? 'Cmd' : 'Ctrl') || undefined, registerAccelerator: false, click: () => browser.commands.run(id, this) });
    const has = browser.webapps.list().find((a) => a.id === webapp.id)?.shortcut;
    Menu.buildFromTemplate(sayMenu([
      { label: 'Open in Yggdrasil', click: () => this.open({ url: this.current.url }) }, go('page.copy', 'Copy address'), { type: 'separator' },
      go('page.back', 'Back'), go('page.forward', 'Forward'), go('page.reload', 'Reload'), { label: 'Go to the start', click: () => this.load(this.current, webapp.url) }, { type: 'separator' },
      go('page.find', 'Find in page'), go('page.zoomIn', 'Zoom in'), go('page.zoomOut', 'Zoom out'), go('page.print', 'Print'), { type: 'separator' },
      has ? { label: 'Remove from this computer’s apps', click: () => browser.webapps.dropShortcut(webapp) } : { label: 'Add to this computer’s apps', click: () => this.send('notice', { text: browser.webapps.addShortcut(webapp.id) ? `${webapp.name} is with your other apps now.` : 'That couldn’t be added.' }) },
      { label: `Remove ${webapp.name}`, click: () => browser.webapps.remove(webapp.id) },
    ])).popup({ window: this.win });
  }

  groupMenu(id) {
    const g = this.groups.find((x) => x.id === id);
    if (!g) return;
    const tabs = this.inGroup(id);
    Menu.buildFromTemplate(sayMenu([
      { label: 'Name and colour', click: () => this.sendFocused('editGroup', id) },
      { label: g.folded ? 'Unfold' : 'Fold', click: () => this.editGroup(id, { folded: !g.folded }) },
      { label: 'New tab in group', click: () => this.open({ group: id }) },
      { type: 'separator' },
      { label: 'Put tabs to sleep', click: () => tabs.forEach((t) => this.sleep(t.id)) },
      { label: 'Save as a collection', visible: !this.isPrivate, click: () => this.browser.collections.add(this, null, this.pagesOf(tabs), g.name) },
      { label: 'Save tabs for later and close', visible: !this.isPrivate, click: () => { for (const t of tabs) this.browser.saveLater(t.url, t.title); tabs.forEach((t) => this.close(t.id)); } },
      { label: 'Ungroup', click: () => this.ungroup(id) },
      { type: 'separator' },
      { label: 'Close group', click: () => tabs.forEach((t) => this.close(t.id)) },
    ])).popup({ window: this.win });
  }

  /** Where this tab has been, from its Back or Forward button. */
  trailMenu(way, at) {
    const h = !this.current?.page && this.current?.view?.webContents.navigationHistory;
    if (!h) return;
    const here = h.getActiveIndex();
    const all = h.getAllEntries().map((e, i) => ({ ...e, i })).filter((e) => (way === 'back' ? e.i < here : e.i > here));
    const items = (way === 'back' ? all.reverse() : all).slice(0, 15).map((e) => ({ label: (e.title || e.url).slice(0, 80).replaceAll('&', '&&'), click: () => { this.current.error = null; h.goToIndex(e.i); } }));
    if (!items.length) return;
    Menu.buildFromTemplate([...items, { type: 'separator' }, { label: say('Show all history'), click: () => this.browser.commands.run('open.history', this) }]).popup({ window: this.win, ...this.spot(at) });
  }
  /** A place in the interface, in the window's own pixels. */
  spot(at) { const k = this.browser.scale(); return Number.isFinite(at?.x) && Number.isFinite(at?.y) ? { x: Math.round(at.x * k), y: Math.round(at.y * k) } : {}; }

  /** Bookmarks under one folder of the bar, or those that didn't fit on it. */
  marksMenu({ path = null, from = 0, at } = {}) {
    const go = (b) => ({ label: b.title.slice(0, 80).replaceAll('&', '&&'), toolTip: b.url, click: (_i, _w, e) => (e.ctrlKey || e.metaKey ? this.open({ url: b.url, background: true }) : this.load(this.current, b.url)) });
    const list = (node) => [
      ...node.folders.map((f) => ({ label: f.name.replaceAll('&', '&&'), submenu: list(f) })), ...node.items.map(go),
      ...(node.items.length > 1 ? [{ type: 'separator' }, { label: say('Open all'), click: () => node.items.slice(0, 30).forEach((b) => this.open({ url: b.url, background: true })) }] : []),
    ];
    const root = marksTree(this.browser.bookmarks);
    const node = path === null ? null : root.folders.find((f) => f.name === path);
    const items = node ? list(node) : [...root.items.map((b) => go(b)), ...root.folders.map((f) => ({ label: f.name.replaceAll('&', '&&'), submenu: list(f) }))].slice(from);
    if (items.length) Menu.buildFromTemplate(items).popup({ window: this.win, ...this.spot(at) });
  }
  markMenu(id) {
    const b = this.browser.bookmarks.find((x) => x.id === id);
    const hide = { label: 'Hide the bookmarks bar', click: () => this.browser.setSetting('tabs.marks', false) };
    Menu.buildFromTemplate(sayMenu([...(b ? [
      { label: 'Open in new tab', click: () => this.open({ url: b.url, background: true }) },
      { label: 'Open in new window', visible: !this.isPrivate, click: () => this.browser.newWindow({ url: b.url }) },
      { label: 'Open in private window', click: () => this.browser.newWindow({ isPrivate: true, url: b.url }) }, { type: 'separator' },
      { label: 'Edit', click: () => this.sendFocused('editMark', b.id) },
      { label: 'Delete', click: () => { this.browser.saved.data.bookmarks = this.browser.bookmarks.filter((x) => x.id !== id); this.browser.savedChanged(); this.browser.refreshAll(); } }, { type: 'separator' }] : []),
    { label: 'All bookmarks', click: () => this.browser.commands.run('open.bookmarks', this) }, hide])).popup({ window: this.win });
  }

  /** Cut, copy and paste for the browser's own fields. */
  async fieldMenu(p) {
    const wc = this.ui.webContents;
    if (!p.isEditable && !p.selectionText.trim()) return;
    const typed = p.isEditable && clipboard.readText().trim();
    const bar = typed && await wc.executeJavaScript("!!document.activeElement?.closest('.command')").catch(() => false);
    Menu.buildFromTemplate(sayMenu(p.isEditable ? [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' },
      ...(bar ? [{ label: 'Paste and go', click: () => this.send('pasteGo', typed.slice(0, 5000)) }] : []), { type: 'separator' }, { role: 'selectAll' }] : [{ role: 'copy' }])).popup({ window: this.win });
  }

  tabMenu(id) {
    const tab = this.get(id);
    if (!tab) return;
    const several = this.chosen(id);
    if (several.length > 1) { this.tabsMenu(several); return; }
    const others = this.browser.spaces.filter((s) => s.id !== tab.spaceId);
    const visible = this.visibleIds().includes(id);
    const rest = [...this.browser.windows].filter((w) => w !== this && w.plain);
    const row = this.inSpace(tab.spaceId).toSorted((a, b) => b.pinned - a.pinned);
    const after = row.slice(row.indexOf(tab) + 1).filter((t) => !t.pinned);
    Menu.buildFromTemplate(sayMenu([
      { label: tab.pinned ? 'Unpin' : 'Pin', click: () => { tab.pinned = !tab.pinned; this.changed(); } },
      { label: 'Duplicate', enabled: !!tab.url, click: () => this.open({ url: tab.url, spaceId: tab.spaceId, after: id }) },
      { label: 'Add to group', enabled: !tab.page, submenu: [
        { label: 'New group', click: () => { const g = this.group(this.family(id)); if (g) this.sendFocused('editGroup', g); } },
        ...this.groups.filter((g) => g.spaceId === tab.spaceId && g.id !== tab.group).map((g) => ({ label: g.name || 'Unnamed group', click: () => this.group([id], g.id) })),
        ...(tab.group ? [{ type: 'separator' }, { label: 'Remove from group', click: () => { tab.group = null; this.changed(); } }] : []),
      ] },
      { label: 'Add to collection', enabled: !tab.page && !this.isPrivate, submenu: this.browser.collections.menu(this, () => this.pagesOf([tab])) },
      { label: 'Snooze until', enabled: !tab.page && !this.isPrivate, submenu: laterTimes().map(([label, at]) => ({ label: `${label}, ${sayWhen(at)}`, click: () => this.browser.snooze(this, id, at) })) },
      { label: 'Split with current tab', enabled: id !== this.active && tab.spaceId === this.spaceId, click: () => this.toggleSplit(id) },
      { label: tab.muted ? 'Unmute' : 'Mute', click: () => { tab.muted = !tab.muted; tab.view?.webContents.setAudioMuted(tab.muted); this.changed(); } },
      { label: 'Put to sleep', enabled: !!tab.view && !tab.page && !visible, click: () => this.sleep(id) },
      { type: 'separator' },
      { label: 'Move to world', visible: !this.isPrivate && others.length > 0, submenu: others.map((s) => ({ label: s.name, click: () => this.move(id, null, s.id) })) },
      { label: 'Move to new window', visible: this.plain, enabled: this.tabs.length > 1, click: () => this.browser.handOver(tab, this) },
      { label: 'Move to window', visible: this.plain && rest.length > 0, submenu: rest.map((w) => ({ label: w.name || w.current?.title || 'Yggdrasil', click: () => this.browser.handOver(tab, this, { to: w }) })) },
      { label: 'Move earlier', enabled: !!this.beside(id, -1), click: () => this.nudge(id, -1) },
      { label: 'Move later', enabled: !!this.beside(id, 1), click: () => this.nudge(id, 1) },
      { label: 'Copy address', enabled: !!tab.url, click: () => clipboard.writeText(this.browser.clean(tab.url)) },
      { type: 'separator' },
      { label: 'Close other tabs', click: () => this.inSpace(tab.spaceId).filter((t) => t.id !== id && !t.pinned).forEach((t) => this.close(t.id)) },
      { label: 'Close tabs after this one', enabled: after.length > 0, click: () => after.forEach((t) => this.close(t.id)) },
      { label: 'Close', click: () => this.close(id) },
    ])).popup({ window: this.win });
  }

  /** Everything the site panel shows about the current page. */
  siteInfo() {
    const t = this.current;
    const url = readerSource(t.url) ?? t.url;
    const prefs = this.browser.sites.get(url);
    return {
      url, host: hostOf(url), site: siteOf(url), secure: url.startsWith('https:'), here: isHere(hostOf(url)), on: this.browser.shields.activeFor(url),
      master: this.browser.settings.get('shields.enabled'), blocked: Object.entries(t.blocked).sort((a, b) => b[1] - a[1]),
      permissions: prefs.permissions ?? {}, stay: this.isPrivate ? null : this.browser.stay.has(url), css: prefs.css ?? '', zoom: prefs.zoom ?? 1,
    };
  }

  serialize() {
    // A window on its way out can refuse to say where it is, before it counts as closed. Then it's where it was last.
    try { this.bounds = { ...this.win.getNormalBounds(), maximized: this.win.isMaximized() }; } catch { /* as it was */ }
    return {
      bounds: this.bounds, spaceId: this.spaceId, active: this.active, groups: this.groups, name: this.name,
      tabs: this.tabs.filter((t) => t.page !== 'home' || t.id === this.active).map((t) => ({
        id: t.id, spaceId: t.spaceId, url: readerSource(t.url) ?? t.url, title: t.title, icon: t.icon, pinned: t.pinned, page: t.page, openedBy: t.openedBy ?? null,
        fromHome: t.fromHome, muted: t.muted, group: t.group, nav: t.page ? null : this.snapshot(t),
      })),
    };
  }

  devtools() { this.current?.view?.webContents.openDevTools({ mode: 'detach' }); }
  viewSource() { if (/^https?:/.test(this.current?.url)) this.open({ url: `view-source:${this.current.url}`, after: this.active }); }
  rename(name) { this.name = name; this.win.setTitle(name || 'Yggdrasil'); this.changed(); }

  /** Moves the keyboard between the page, the toolbar and the tabs. */
  nextPane(back) {
    // Ask the page, not the interface: a Mac can say the interface isn't focused when it is.
    const inPage = this.tabs.some((t) => t.view?.webContents.isFocused());
    this.ui.webContents.focus();
    this.send('pane', inPage ? (back ? 'side' : 'bar') : back ? 'back' : 'next');
  }
  external(url) { if (/^https?:/.test(url)) shell.openExternal(url); }
  about() { this.show('settings'); this.send('section', 'about'); }
}
