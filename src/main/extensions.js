import { app, dialog, net, WebContentsView } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { addApis } from './ext-api.js';
import { ExtensionNet } from './ext-net.js';
import { openCrx, unzip, idOf } from './crx.js';
import { abilities, compareVersions, missing, storeId, wantsMore } from '../shared/extensions.js';

const SERVER = 'https://clients2.google.com/service/update2/crx';
const PRELOAD = fileURLToPath(new URL('../preload/extension.cjs', import.meta.url));
const mac = process.platform === 'darwin';
const EVERY = 6 * 3_600_000;
const PATIENCE = 5000;
const FOLDER = /^[a-p]{32}$/;

const readManifest = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8').replace(/^\uFEFF/, ''));

/** Names like "__MSG_appName__" live in a language file. */
function translate(dir, manifest, text) {
  const key = /^__MSG_(.+)__$/.exec(text ?? '')?.[1];
  if (!key) return text ?? '';
  for (const lang of [app.getLocale().replace('-', '_'), app.getLocale().split('-')[0], manifest.default_locale]) {
    try {
      const all = JSON.parse(fs.readFileSync(path.join(dir, '_locales', path.basename(lang), 'messages.json'), 'utf8').replace(/^\uFEFF/, ''));
      const hit = Object.entries(all).find(([k]) => k.toLowerCase() === key.toLowerCase());
      if (hit) return hit[1].message;
    } catch { /* Try the next language. */ }
  }
  return key;
}

/** Runs in a popup. The size its content wants, as Chrome works it out. */
function wantedSize() {
  const { style } = document.documentElement;
  const before = style.width;
  style.width = 'max-content';
  const width = Math.ceil(document.documentElement.getBoundingClientRect().width);
  style.width = `${width}px`;
  const height = Math.ceil(document.documentElement.getBoundingClientRect().height);
  style.width = before;
  return { width, height };
}

/** The library waits for a size event that hidden windows no longer get, so size and show the popup here. */
async function showPopup(popup) {
  await popup.whenReady();
  const wc = popup.browserWindow?.webContents;
  let last = '';
  while (!popup.isDestroyed() && !wc.isDestroyed()) { // Many popups draw their content after loading.
    const size = await wc.executeJavaScript(`(${wantedSize})()`).catch(() => null);
    if (popup.isDestroyed()) return;
    if (size && JSON.stringify(size) !== last) {
      last = JSON.stringify(size);
      popup.setSize(size);
      popup.updatePosition();
    }
    if (popup.hidden) popup.show();
    await new Promise((r) => { setTimeout(r, 150); });
  }
}

/**
 * Chrome extensions. Nothing here loads, and no page gets the extra preload script, until one is installed.
 * They run in normal windows, including spaces with separate sign-ins, and never in private ones.
 */
export class Extensions {
  constructor(browser, store) {
    this.browser = browser;
    this.store = store; // [{ id, version, name, on, pinned, unpacked?, review? }]
    this.dir = path.join(app.getPath('userData'), 'yggdrasil', 'extensions');
    this.hosts = new Map(); // partition → the chrome.* implementation for that session
    this.icons = new Map();
    this.panels = new Map(); // id → what its side panel shows and when
    this.download = async (url) => {
      const res = await net.fetch(url, { signal: AbortSignal.timeout(60_000), credentials: 'omit' });
      if (!res.ok || res.status === 204) throw new Error(res.status === 204 || res.status === 404 ? 'The store has no version for this browser' : `The store answered ${res.status}`);
      return Buffer.from(await res.arrayBuffer());
    };
  }

  get list() { return this.store.data; }
  get(id) { return this.list.find((x) => x.id === id); }
  get active() { return this.list.some((x) => x.on); }
  folder(x) { return x.unpacked ?? path.join(this.dir, x.id, x.version); }

  start() {
    fs.rm(path.join(this.dir, 'incoming'), { recursive: true, force: true }, () => {});
    const check = () => this.update().catch((err) => console.warn('Extension updates:', err.message));
    setTimeout(check, 90_000);
    setInterval(check, EVERY);
  }

  // ── Sessions and tabs ──

  /** Called for every session as it appears. */
  async session(partition, ses) {
    if (partition.startsWith('private-') || !this.active || this.hosts.has(partition)) return;
    this.hosts.set(partition, { ses, ready: null, waiting: null, api: null });
    const ready = this.connect(partition, ses);
    const host = this.hosts.get(partition);
    host.ready = ready;
    host.waiting = Promise.race([ready.catch(() => {}), new Promise((r) => { setTimeout(r, PATIENCE); })]).then(() => { host.waiting = null; });
    await ready;
  }

  /**
   * Something to wait for before loading a page, or null. Loading an extension that watches requests makes
   * Chromium replace its request pipeline, and requests already under way are never answered.
   */
  loading(partition) { return this.hosts.get(partition)?.waiting ?? null; }

  /** The same problem the other way round: let open pages finish before an extension joins them. */
  async settle(ses) {
    const busy = () => [...this.browser.tabsByContents.values()].some(({ tab }) => { const wc = tab.view?.webContents; return wc && !wc.isDestroyed() && wc.session === ses && wc.isLoading(); });
    for (const end = Date.now() + PATIENCE; busy() && Date.now() < end;) await new Promise((r) => { setTimeout(r, 50); });
  }

  async connect(partition, ses) {
    const { ElectronChromeExtensions } = await import('electron-chrome-extensions');
    const { browser } = this;
    const windowFor = (id) => [...browser.windows].find((w) => !w.isPrivate && w.win.id === id) ?? [...browser.windows].find((w) => !w.isPrivate) ?? browser.newWindow();
    const spaceIn = (w) => (browser.partitionOf(w.spaceId) === partition ? w.spaceId : browser.spaces.find((s) => browser.partitionOf(s.id) === partition)?.id ?? w.spaceId);
    const allowed = (url) => !url || /^(https?|chrome-extension):/.test(url);
    for (const type of ['frame', 'service-worker']) ses.registerPreloadScript({ id: `ygg-extension-${type}`, type, filePath: PRELOAD }); // Before the library adds its own.
    const api = new ElectronChromeExtensions({
      session: ses,
      createTab: async ({ url, active, windowId }) => {
        if (!allowed(url)) throw new Error('This address can’t be opened by an extension');
        const w = windowFor(windowId);
        const tab = w.open({ url: url || 'about:blank', background: active === false, spaceId: spaceIn(w) });
        return [tab.view.webContents, w.win];
      },
      createWindow: async ({ url }) => {
        const first = Array.isArray(url) ? url[0] : url;
        if (!allowed(first)) throw new Error('This address can’t be opened by an extension');
        const w = browser.newWindow();
        w.load(w.current, first || 'about:blank');
        return w.win;
      },
      selectTab: (wc) => { if (this.adding) return; const o = browser.tabsByContents.get(wc.id); if (o && o.win.active !== o.tab.id) o.win.activate(o.tab.id); },
      removeTab: (wc) => { const o = browser.tabsByContents.get(wc.id); if (o) o.win.close(o.tab.id); },
      removeWindow: (win) => { if (!win.isDestroyed()) win.close(); },
      requestPermissions: (extension, wanted) => new Promise((resolve) => {
        const w = windowFor();
        const what = abilities({ permissions: wanted.permissions, host_permissions: wanted.origins });
        w.ask({ tab: w.current, what: `extension-${extension.id}`, host: extension.name, text: what[0] ?? 'use more features', target: what.slice(1).join(', ') || undefined, once: true, reply: (yes) => resolve(yes) });
      }),
    });
    const requests = new ExtensionNet(ses, api, (id) => path.join(this.dir, 'kept', id));
    ses.extensions.on('extension-loaded', (_e, x) => requests.read(x));
    ses.extensions.on('extension-unloaded', (_e, x) => { requests.drop(x.id); for (const w of browser.windows) if (w.panel?.id === x.id) w.closePanel(); });
    addApis({ browser, ses, partition, api, net: requests });
    Object.assign(this.hosts.get(partition), { api, net: requests });
    api.on('browser-action-popup-created', (popup) => showPopup(popup).catch((err) => console.error('Extension popup:', err.message)));
    api.api.browserAction.observers.add({ isDestroyed: () => false, send: () => this.changed() });
    for (const { tab, win } of browser.tabsByContents.values()) if (tab.view?.webContents.session === ses) this.addTab(tab, win);
    for (const x of this.list) if (x.on) await this.load(x, ses);
  }

  async load(x, ses) {
    if (ses.extensions.getExtension(x.id)) return;
    await this.settle(ses);
    try {
      const loaded = await ses.extensions.loadExtension(this.folder(x));
      if (loaded.manifest.background?.service_worker) await ses.serviceWorkers.startWorkerForScope(loaded.url).catch(() => {}); // Starts on its first event otherwise.
      x.error = undefined;
    } catch (err) {
      x.error = err.message.split('failed with: ').at(-1);
      console.error(`Extension ${x.name}:`, x.error);
    }
  }

  hostOf(tab, win) { return win.isPrivate ? undefined : this.hosts.get(win.partition(tab))?.api ?? undefined; }
  addTab(tab, win) {
    const api = tab.view && this.hostOf(tab, win);
    if (!api) return;
    this.adding = true; // The library takes the first tab it hears of for the one in front, and would bring it there.
    try { api.addTab(tab.view.webContents, win.win); } finally { this.adding = false; }
    if (win.active !== tab.id) this.selectTab(win.current, win);
  }
  /** The tab went to another window. Extensions are told which. */
  moveTab(tab, win) {
    const store = this.hostOf(tab, win)?.ctx.store;
    if (!store) return;
    const wc = tab.view.webContents;
    const from = store.tabToWindow.get(wc);
    if (from && store.windowToActiveTab.get(from) === wc) store.windowToActiveTab.delete(from);
    store.addWindow(win.win);
    store.tabToWindow.set(wc, win.win);
  }
  selectTab(tab, win) { if (tab?.view) this.hostOf(tab, win)?.selectTab(tab.view.webContents); if (win.panel) this.panelChanged(win.panel.id); }
  menu(tab, win, params) { return this.hostOf(tab, win)?.getContextMenuItems(tab.view.webContents, params) ?? []; }

  changed() {
    this.queued ??= setTimeout(() => { this.queued = null; this.keys = null; this.icons.clear(); this.browser.refreshAll(); this.browser.broadcast('extensions', null); }, 60);
  }

  /** What extensions want done with a session's requests, or null when there are none. */
  requests(partition) { const n = this.hosts.get(partition)?.net; return n?.busy ? n : null; }

  // ── Shortcuts ──

  /** Those that extensions suggest. Ours win where they clash, and Settings can change either. */
  shortcuts() {
    const map = this.browser.settings.get('keys.map');
    return (this.keys ??= this.list.filter((x) => x.on).flatMap((x) => {
      let commands = {};
      try { ({ commands = {} } = readManifest(this.folder(x))); } catch { /* Its files are missing. */ }
      return Object.entries(commands).map(([name, c]) => {
        const wish = c.suggested_key?.[mac ? 'mac' : process.platform === 'win32' ? 'windows' : 'linux'] ?? c.suggested_key?.default ?? '';
        const parts = String(wish).split('+').map((k) => ({ Ctrl: 'Mod', Command: 'Mod', MacCtrl: 'Ctrl', Option: 'Alt', Comma: ',', Period: '.' })[k] ?? k);
        const original = ['Mod', 'Ctrl', 'Alt', 'Shift'].filter((k) => parts.includes(k)).concat(parts.at(-1) || []).join('+');
        const action = /^_execute_(browser_|page_|side)?(action|panel)$/.test(name);
        return { id: `ext:${x.id}:${name}`, extension: x.id, name, action, description: c.description ?? '', original, title: `${x.name}: ${action ? 'open' : translate(this.folder(x), { default_locale: 'en' }, c.description) || name}` };
      });
    })).map((c) => ({ ...c, key: map[c.id] ?? c.original }));
  }

  runShortcut(id, win) {
    const c = this.shortcuts().find((x) => x.id === id);
    const tab = win.current;
    const api = c && tab && this.hostOf(tab, win);
    if (!api) return;
    if (c.action) { this.click(win, c.extension, { x: win.win.getContentBounds().width - 60, y: 10, width: 28, height: 28 }); return; }
    if (tab.view) this.addTab(tab, win);
    api.ctx.router.sendEvent(c.extension, 'commands.onCommand', c.name, tab.view ? api.api.tabs.getTabDetails(tab.view.webContents) : undefined);
  }

  // ── Side panels ──

  openPanel(win, id) {
    const x = this.get(id);
    const p = this.panels.get(id);
    const tab = win.current;
    const host = this.hosts.get(tab ? win.partition(tab) : '');
    const at = tab?.view?.webContents.id;
    const here = p?.tabs.get(at);
    const file = here?.path ?? p?.path;
    if (!x?.on || !host || win.isPrivate || !file || (here?.enabled ?? p.enabled) === false) return false;
    const url = new URL(file, `chrome-extension://${id}/`).href;
    if (win.panel?.id === id) { if (win.panel.view.webContents.getURL() !== url) win.panel.view.webContents.loadURL(url).catch(() => {}); return true; }
    win.showPanel({ id, name: x.name, view: new WebContentsView({ webPreferences: { session: host.ses, sandbox: true } }) });
    win.panel.view.webContents.loadURL(url).catch(() => {});
    return true;
  }
  /** A panel that depends on the tab follows it. */
  panelChanged(id) {
    for (const w of this.browser.windows) {
      if (w.panel?.id !== id) continue;
      const p = this.panels.get(id);
      const here = p?.tabs.get(w.current?.view?.webContents.id);
      if ((here?.enabled ?? p?.enabled) === false) w.closePanel(); else this.openPanel(w, id);
    }
  }

  // ── Toolbar ──

  /** Buttons for the current tab. */
  actions(win) {
    const tab = win.current;
    const api = tab && this.hostOf(tab, win);
    if (!api) return [];
    const action = api.api.browserAction;
    const at = tab.view?.webContents.id;
    return this.list.filter((x) => x.on && x.pinned && action.actionMap.has(x.id)).map((x) => {
      const all = action.actionMap.get(x.id);
      const here = { ...all, ...all.tabs[at] };
      return { id: x.id, title: here.title || x.name, badge: String(here.text ?? '').slice(0, 5), icon: this.icon(action, x, at) };
    });
  }

  icon(action, x, at) {
    const key = `${x.id}:${at}`;
    if (!this.icons.has(key)) {
      this.icons.set(key, null);
      Promise.resolve(action.handleCRXRequest({ url: `crx://extension-icon/${x.id}/32/1${at ? `?tabId=${at}` : ''}` })).then(async (res) => {
        if (!res.ok) return;
        const icon = `data:image/png;base64,${Buffer.from(await res.arrayBuffer()).toString('base64')}`;
        if (this.icons.get(key) === null) { this.icons.set(key, icon); this.browser.refreshAll(); }
      }).catch(() => {});
    }
    return this.icons.get(key);
  }

  click(win, id, rect) {
    const tab = win.current;
    const api = this.hostOf(tab, win);
    if (!api || !this.get(id)?.on) return;
    if (!tab.view) win.createView(tab); // Home has no page process, but an extension needs a tab to act on.
    if (this.panels.get(id)?.onClick) { if (win.panel?.id === id) win.closePanel(); else this.openPanel(win, id); return; }
    this.addTab(tab, win);
    api.ctx.store.lastFocusedWindowId = win.win.id;
    api.selectTab(tab.view.webContents);
    const n = (v) => (Number.isFinite(v) ? Math.round(v) : 0);
    try { api.api.browserAction.activateClick({ extensionId: id, tabId: tab.view.webContents.id, anchorRect: { x: n(rect?.x), y: n(rect?.y), width: n(rect?.width), height: n(rect?.height) } }); } catch (err) { console.error('Extension button:', err.message); }
  }

  // ── Installing ──

  /** Downloads, verifies and unpacks a store extension without running any of it. */
  async fetch(id, url = `${SERVER}?response=redirect&acceptformat=crx3&prodversion=${process.versions.chrome}&x=${encodeURIComponent(`id=${id}&uc`)}`) {
    const { key, zip } = openCrx(await this.download(url), id);
    const dir = path.join(this.dir, 'incoming', randomUUID());
    fs.mkdirSync(dir, { recursive: true });
    try {
      unzip(zip, dir);
      const manifest = readManifest(dir);
      if (!/^\d+(\.\d+){0,3}$/.test(manifest.version)) throw new Error('The package has no valid version');
      if (manifest.theme || manifest.app) throw new Error('Yggdrasil supports extensions, not themes or apps');
      manifest.key = key.toString('base64'); // Keeps its id once unpacked.
      fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest));
      return { dir, manifest, name: translate(dir, manifest, manifest.name).slice(0, 80) };
    } catch (err) { fs.rmSync(dir, { recursive: true, force: true }); throw err; }
  }

  /** A copy that came with the browser. It has the store's id, so once the store has a newer one it updates from there. */
  unpack(from) {
    const dir = path.join(this.dir, 'incoming', randomUUID());
    const copy = (a, b) => { fs.mkdirSync(b, { recursive: true }); for (const e of fs.readdirSync(a, { withFileTypes: true })) if (e.isDirectory()) copy(path.join(a, e.name), path.join(b, e.name)); else fs.writeFileSync(path.join(b, e.name), fs.readFileSync(path.join(a, e.name))); };
    copy(from, dir);
    const manifest = readManifest(dir);
    return { dir, manifest, name: translate(dir, manifest, manifest.name).slice(0, 80) };
  }

  /** @returns {Promise<'added'|'cancelled'|string>} otherwise, what went wrong */
  async install(win, text, bundled) {
    const id = storeId(text);
    if (!id) return 'Paste a Chrome Web Store link or an extension’s id.';
    if (win.isPrivate) return 'Extensions don’t run in private windows. Add it from a normal one.';
    if (this.busy) return 'Another extension is being added.';
    this.busy = id;
    win.changed();
    try {
      const got = bundled ? this.unpack(bundled) : await this.fetch(id);
      if (!(await this.confirm(win, id, got))) { fs.rmSync(got.dir, { recursive: true, force: true }); return 'cancelled'; }
      await this.adopt(id, got);
      return 'added';
    } catch (err) { return `${err.message}.`; } finally { this.busy = null; win.changed(); }
  }

  confirm(win, id, { manifest, name }) {
    const can = abilities(manifest);
    const cannot = missing(manifest);
    return new Promise((resolve) => {
      win.ask({ tab: win.current, what: `install-${id}`, host: name, text: can.length ? `will be able to ${can.join(', ')}` : 'needs no special access',
        target: cannot.length ? `Yggdrasil won’t let it ${cannot.join(', ')}, so some of it may not work.` : undefined, once: true, yes: 'Add extension', no: 'Cancel', lasting: true, reply: resolve });
    });
  }

  async adopt(id, { dir, manifest, name }) {
    const old = this.get(id);
    const to = path.join(this.dir, id, manifest.version);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    this.unload(id);
    fs.rmSync(to, { recursive: true, force: true });
    fs.renameSync(dir, to);
    const entry = { id, name, version: manifest.version, on: old?.on ?? true, pinned: old?.pinned ?? true };
    if (old) this.list.splice(this.list.indexOf(old), 1, entry); else this.list.push(entry);
    this.store.save();
    await this.sync(entry);
    if (old && !old.unpacked && old.version !== entry.version) fs.rmSync(path.join(this.dir, id, old.version), { recursive: true, force: true });
  }

  /** For developers: a folder with a manifest in it. */
  async addFolder(win) {
    const r = await dialog.showOpenDialog(win.win, { properties: ['openDirectory'] });
    return r.canceled ? 'cancelled' : this.addUnpacked(r.filePaths[0]);
  }

  async addUnpacked(dir) {
    let manifest;
    try { manifest = readManifest(dir); } catch { return 'That folder has no valid manifest.json.'; }
    const bytes = manifest.key ? Buffer.from(manifest.key, 'base64') : process.platform === 'win32' ? Buffer.from(dir, 'utf16le') : Buffer.from(dir);
    const id = idOf(bytes);
    this.unload(id);
    const entry = { id, name: translate(dir, manifest, manifest.name).slice(0, 80), version: manifest.version, on: true, pinned: true, unpacked: dir };
    this.store.data = [...this.list.filter((x) => x.id !== id), entry];
    this.store.save();
    await this.sync(entry);
    return entry.error ?? 'added';
  }

  async sync(x) {
    const { sessions } = this.browser;
    for (const [partition, ses] of sessions.known) await this.session(partition, ses);
    for (const { ses, ready } of this.hosts.values()) { await ready; if (x.on) await this.load(x, ses); else ses.extensions.removeExtension(x.id); }
    this.changed();
  }

  unload(id) { for (const { ses } of this.hosts.values()) if (ses.extensions.getExtension(id)) ses.extensions.removeExtension(id); }

  async set(id, { on, pinned }) {
    const x = this.get(id);
    if (!x) return;
    if (typeof pinned === 'boolean') x.pinned = pinned;
    if (typeof on === 'boolean') x.on = on;
    this.store.save();
    if (typeof on === 'boolean') await this.sync(x); else this.changed();
  }

  remove(id) {
    const x = this.get(id);
    if (!x) return;
    this.unload(id);
    this.store.data = this.list.filter((y) => y !== x);
    this.store.save();
    if (!x.unpacked && FOLDER.test(id)) fs.rmSync(path.join(this.dir, id), { recursive: true, force: true });
    for (const { ses } of this.hosts.values()) ses.clearStorageData({ origin: `chrome-extension://${id}` }).catch(() => {});
    fs.rmSync(path.join(this.dir, 'kept', id), { recursive: true, force: true });
    this.changed();
  }

  // ── Updates ──

  /** Asks the store about installed extensions only, without cookies or an identifier. */
  async update({ force = false } = {}) {
    const mine = this.list.filter((x) => !x.unpacked && x.on);
    if (!mine.length || (!force && !this.browser.settings.get('extensions.update'))) return 0;
    const query = mine.map((x) => `x=${encodeURIComponent(`id=${x.id}&v=${x.version}&uc`)}`).join('&');
    const xml = (await this.download(`${SERVER}?response=updatecheck&acceptformat=crx3&prodversion=${process.versions.chrome}&${query}`)).toString('utf8');
    let n = 0;
    for (const [, id, body] of xml.matchAll(/<app\b[^>]*\bappid="([a-p]{32})"[^>]*>([\s\S]*?)<\/app>/g)) {
      const x = mine.find((y) => y.id === id);
      const attr = (name) => body.match(new RegExp(`<updatecheck\\b[^>]*\\b${name}="([^"]*)"`))?.[1]?.replaceAll('&amp;', '&');
      const [version, url] = [attr('version'), attr('codebase')];
      if (!x || attr('status') !== 'ok' || !version || !/^https:\/\//.test(url ?? '') || compareVersions(version, x.version) <= 0) continue;
      try {
        const got = await this.fetch(id, url);
        const fits = compareVersions(got.manifest.version, x.version) > 0;
        // An update that wants more access waits for the user. The current version keeps working.
        if (fits && !wantsMore(readManifest(this.folder(x)), got.manifest)) { await this.adopt(id, got); n++; } else {
          fs.rmSync(got.dir, { recursive: true, force: true });
          if (fits) { x.review = got.manifest.version; this.store.save(); this.changed(); }
        }
      } catch (err) { console.warn(`Updating ${x.name}:`, err.message); }
    }
    return n;
  }

  /** For Settings. */
  forUi() {
    const api = [...this.hosts.values()].find((h) => h.api)?.api;
    return this.list.map((x) => {
      let manifest = {};
      try { manifest = readManifest(this.folder(x)); } catch { x.error ??= 'Its files are missing'; }
      return { id: x.id, name: x.name, version: x.version, on: x.on, pinned: x.pinned, unpacked: !!x.unpacked, review: x.review, error: x.error, can: abilities(manifest), cannot: missing(manifest),
        options: !!(manifest.options_ui?.page ?? manifest.options_page), button: !!(manifest.action ?? manifest.browser_action), icon: api ? this.icon(api.api.browserAction, x) : null };
    });
  }

  options(win, id) {
    const x = this.get(id);
    if (!x?.on) return;
    const manifest = readManifest(this.folder(x));
    const page = manifest.options_ui?.page ?? manifest.options_page;
    if (page) win.open({ url: new URL(page, `chrome-extension://${id}/`).href });
  }
}
