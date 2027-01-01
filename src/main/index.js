import { app, protocol, nativeTheme, net, ipcMain, Menu, Notification, dialog, nativeImage, powerMonitor, session } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { Store } from './store.js';
import { History } from '../shared/history.js';
import { Sites } from './sites.js';
import { Shields } from './shields.js';
import { AddedLists } from './added-lists.js';
import { Sessions } from './sessions.js';
import { Downloads } from './downloads.js';
import { Commands, menuBar } from './commands.js';
import { Pages } from './pages.js';
import { Stay, startAtLogin } from './stay.js';
import { Watch } from './watch.js';
import { Suite, SUITE } from './suite.js';
import { Forms } from './forms.js';
import { Translate } from './translate.js';
import { Speech } from './speech.js';
import { Studio } from './studio.js';
import { Cast } from './cast/index.js';
import { Collections } from './collections.js';
import { Push } from './push/index.js';
import { Passkeys } from './passkeys/index.js';
import { Dangers } from './dangers.js';
import { EDITION, Updates, engineDate } from './updates.js';
import { Notes } from './notes.js';
import { Passwords, keychain } from './passwords.js';
import { Sync } from './sync.js';
import { generatePassword } from './vault.js';
import { Drm } from './drm.js';
import { Extensions } from './extensions.js';
import { Memory, savesItself } from './memory.js';
import { Window } from './window.js';
import { askReader, dressReader, serveReader, readerSource } from './reader.js';
import { DEFAULTS, isValid } from '../shared/settings.js';
import { Devices } from './devices.js';
import { Share } from './share.js';
import { ENGINES, parseCustomEngines, parseInput, searchUrl, stripTracking, hostOf, siteOf, domainList, isLocalHost, isThirdParty } from '../shared/url.js';
import { calculate } from '../shared/calc.js';
import { parseWhen, sayWhen } from '../shared/when.js';
import { Profiles } from './profiles.js';
import { WebApps } from './webapps.js';
import { toBookmarksHtml } from '../shared/bookmarks.js';
import { folderName } from '../shared/marks.js';
import { say, sayMenu, setLanguage, wordsOf } from './language.js';
import { locale, pickLanguage } from '../shared/language.js';
import { findBrowsers, merge, readBrowser, readFile } from './importer.js';

const ROOT = path.join(import.meta.dirname, '../..');
const mac = process.platform === 'darwin';
Suite.settings();

protocol.registerSchemesAsPrivileged([
  { scheme: 'ygg', privileges: { standard: true, secure: true, supportFetchAPI: true } },
  { scheme: 'ygg-reader', privileges: { standard: true, secure: true } },
  { scheme: 'ygg-desk', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }, // For a suite.
]);

if (process.env.YGG_PROFILE) app.setPath('userData', path.resolve(process.env.YGG_PROFILE));
const profiles = new Profiles(app.getPath('userData'));

// Chromium services that phone home or that we don't use.
const OFF = ['AutofillServerCommunication', 'OptimizationHints', 'MediaRouter', 'InterestFeedContentSuggestions', 'Translate'];
/** What pages could use to run Google's models through the engine. The browser itself has no use for them. */
let aiAtStart = false;
const AI = ['AIPromptAPI', 'AISummarizationAPI', 'AIWriterAPI', 'AIRewriterAPI', 'AIProofreadingAPI'];
for (const s of ['disable-domain-reliability', 'disable-background-networking', 'no-pings']) app.commandLine.appendSwitch(s);

// Before anything else touches a session: Chromium fetches spelling dictionaries from Google as soon as one exists.
app.on('session-created', (ses) => { ses.setSpellCheckerEnabled(false); ses.setSpellCheckerLanguages([]); });

/** Memory a process is responsible for. Resident size counts Chromium's shared pages once per process, inflating totals. */
function memoryOf({ pid, memory }) {
  if (memory.privateBytes) return memory.privateBytes * 1024; // Windows
  if (process.platform === 'linux') {
    try { return Number(fs.readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8').match(/^Pss:\s+(\d+)/m)[1]) * 1024; } catch { /* not readable */ }
  }
  return memory.workingSetSize * 1024;
}

DEFAULTS['updates.channel'] = Updates.edition; // A copy keeps to the edition it was downloaded as, until told otherwise.

class Settings {
  constructor(store) { this.store = store; }
  get(key) { return Object.hasOwn(this.store.data, key) && isValid(key, this.store.data[key]) ? this.store.data[key] : DEFAULTS[key]; }
  all() { return Object.fromEntries(Object.keys(DEFAULTS).map((k) => [k, this.get(k)])); }
  set(key, value) {
    if (!isValid(key, value)) return false;
    if (JSON.stringify(value) === JSON.stringify(DEFAULTS[key])) delete this.store.data[key];
    else this.store.data[key] = value;
    this.store.save();
    return true;
  }
}

/** Counts per day, kept for a week. Hosts are totals for today only. */
class Stats {
  constructor(store) { this.store = store; }
  today() {
    const day = new Date().toLocaleDateString('sv');
    if (this.store.data.day !== day) this.store.data = { total: this.store.data.total ?? 0, day, blocked: 0, https: 0, params: 0, hosts: {} };
    return this.store.data;
  }
  count(kind, host) {
    const d = this.today();
    d[kind]++;
    if (kind === 'blocked') { d.total++; const s = siteOf(`https://${host}`) || host; d.hosts[s] = (d.hosts[s] ?? 0) + 1; }
    this.store.save();
  }
}

class Browser {
  constructor() {
    const dir = app.getPath('userData');
    const store = (name, fallback) => (this.stores[name] = new Store(path.join(dir, 'yggdrasil', `${name}.json`), fallback));
    this.stores = {};
    this.settings = new Settings(store('settings', {}));
    this.stats = new Stats(store('stats', {}));
    this.sites = new Sites(store('sites', {}));
    this.history = new History(store('history', {}));
    this.icons = store('icons', {});
    this.session = store('session', { spaces: [{ id: 'main', name: 'Personal', hue: null, isolated: false }], windows: [] });
    this.saved = store('saved', { bookmarks: [], later: [], tasks: [], note: '', collections: [] });
    this.collections = new Collections(this);
    this.saved.data.snoozed ??= [];
    this.commands = new Commands(this);
    this.pages = new Pages(this);
    this.suite = new Suite(this, { store, dir: path.join(dir, 'yggdrasil') });
    this.watch = new Watch(this, store('watch', {}));
    this.stay = new Stay(this, store('stay', {}));
    this.webapps = new WebApps(this, store('webapps', []));
    this.profiles = profiles;
    this.profile = null;
    this.windows = new Set();
    this.memory = new Memory(this);
    this.tabsByContents = new Map();
    this.closedWindows = []; // { at, saved }, until quit
    this.focus = null;
    this.downloads = new Downloads(store('downloads', []), this.settings, () => { this.broadcast('downloads', this.downloads.list()); const p = this.downloads.progress(); for (const w of this.windows) if (!w.win.isDestroyed()) w.win.setProgressBar(p); });
    this.added = new AddedLists(store('lists', []), path.join(dir, 'yggdrasil', 'lists'));
    this.shields = new Shields({ settings: this.settings, sites: this.sites, added: this.added, bundled: path.join(ROOT, 'resources/filters'), cache: path.join(dir, 'yggdrasil', 'filters') });
    this.dangers = new Dangers({ settings: this.settings, bundled: path.join(ROOT, 'resources/filters'), cache: path.join(dir, 'yggdrasil', 'filters') });
    this.shields.on('failed', () => this.broadcast('notice', { text: 'Your filters couldn’t be loaded, so blocking may be off. Check Settings, Shields.' }));
    this.updates = new Updates({ settings: this.settings, onChange: (status) => {
      this.broadcast('updates', status);
      if (status.phase === 'ready' && !this.toldUpdate) {
        this.toldUpdate = true;
        this.broadcast('notice', { text: `Version ${status.version} is ready`, action: { label: 'Restart', command: 'app.restart' } });
      }
    } });
    this.passwords = new Passwords(this, store('passwords', {}), store('never', []));
    this.translate = new Translate(this, { store: store('translate', { always: [], never: [] }), dir: path.join(dir, 'yggdrasil', 'languages'), list: path.join(ROOT, 'resources/languages.json'), languages: app.getPreferredSystemLanguages(), download: (url) => net.fetch(url, { credentials: 'omit' }) });
    this.studio = new Studio();
    this.cast = new Cast(this, { studio: this.studio, fetch: (url, o) => globalThis.fetch(url, { redirect: 'error', signal: AbortSignal.timeout(6000), ...o }) }); // Straight to the television, past any proxy.
    this.speech = new Speech(this, { dir: path.join(dir, 'yggdrasil', 'speech'), list: path.join(ROOT, 'resources/speech.json'), studio: this.studio, languages: app.getPreferredSystemLanguages(), download: (url, signal) => net.fetch(url, { credentials: 'omit', signal }) });
    this.forms = new Forms(this, this.passwords.vault);
    this.notes = new Notes(this, store('notes', {}));
    this.sync = new Sync(this, store('sync', {}), { keychain, dir: path.join(dir, 'yggdrasil', 'sync'), onStatus: (s) => this.broadcast('sync', s) });
    this.drm = new Drm({ settings: this.settings, onChange: (status) => {
      this.broadcast('drm', status);
      if (status.phase === 'restart') this.broadcast('notice', { text: 'Restart Yggdrasil to play protected video', action: { label: 'Restart', command: 'app.relaunch' } });
      if (status.phase === 'error') this.broadcast('notice', { text: 'Couldn’t download Widevine. Try again in Settings, Privacy.' });
    } });
    this.extensions = new Extensions(this, store('extensions', []));
    this.tabFor = (wc) => this.tabsByContents.get(wc.id);
    this.share = new Share(this.tabFor);
    this.devices = new Devices(this.tabFor, this.settings);
    this.passkeys = new Passkeys(this);
    this.push = new Push(this, store('push', {}));
    this.sessions = new Sessions({ passkeys: this.passkeys, push: this.push, settings: this.settings, share: this.share, devices: this.devices, shields: this.shields, dangers: this.dangers, sites: this.sites, stats: this.stats, downloads: this.downloads, tabFor: this.tabFor, guests: (partition) => this.extensions.requests(partition), reads: (wc) => this.watch.readers.has(wc.id) });
    const get = this.sessions.get.bind(this.sessions);
    this.sessions.get = (partition) => {
      const isNew = !this.sessions.known.has(partition);
      const ses = get(partition);
      if (isNew && partition !== Suite.partition) this.extensions.session(partition, ses).catch((err) => console.error('Extensions:', err));
      if (isNew) serveReader(ses);
      if (isNew && (partition === Suite.partition || partition.startsWith('private-'))) this.suite.serve(ses, partition.startsWith('private-'));
      return ses;
    };
  }

  start() {
    // Drop the "Electron" and app tokens: a rare user agent is itself a fingerprint.
    app.userAgentFallback = app.userAgentFallback.replace(/ (Electron|Yggdrasil|yggdrasil)\/\S+/g, '').replace(/Chrome\/(\d+)\.\S+/, 'Chrome/$1.0.0.0');
    this.serveUi();
    this.drm.start();
    this.applySettings();
    setLanguage(this.settings.get('look.language'));
    this.setMenu();
    nativeTheme.on('updated', () => this.broadcast('theme', this.dark()));

    this.nameProfile();
    const args = [...early.splice(0), ...process.argv.slice(1)];
    this.keepSession = true; // Until a normal window opens, last time's tabs stay as they were.
    // Started with the computer, nothing opens. Without a site to keep running, there'd be nothing to start for.
    const quiet = this.stay.needed && (args.includes('--quiet') || (mac && app.getLoginItemSettings().wasOpenedAtLogin));
    // Started from a web app's own icon, only that app opens.
    if (args.some((a) => HTTP.test(a) || isFile(a)) || !this.webapps.get(appIn(args)) && !quiet) this.normalWindow();
    this.started = true;
    if (this.windows.size || !quiet) openLinks(this, args);
    this.stay.start();
    this.push.start();
    setTimeout(() => this.stay.check(), quiet ? 0 : 4000);
    this.profiles.started();

    setInterval(() => this.sleepIdle(), 60_000);
    this.memory.start();
    setInterval(() => this.remind(), 10_000);
    setTimeout(() => this.remind(), 4000);
    this.watch.start();
    const refresh = () => this.shields.refresh((url) => net.fetch(url)).catch((err) => console.warn('Filter update failed:', err.message));
    setTimeout(refresh, 20_000);
    setInterval(refresh, 6 * 3_600_000);
    const watchOut = () => this.dangers.refresh((url) => net.fetch(url)).catch((err) => console.warn('List of dangerous sites:', err.message));
    setTimeout(watchOut, 15_000);
    setInterval(watchOut, 3_600_000);
    this.updates.start();
    if (this.updates.old()) setTimeout(() => this.broadcast('notice', { text: 'This copy is more than two months behind on security fixes.', action: { label: 'Update', command: 'app.update' } }), 5000);
    this.passwords.start();
    this.notes.start();
    this.sync.start();
    this.extensions.start();
    this.suite.start();
    powerMonitor.on('suspend', () => this.flush());
    powerMonitor.on('resume', () => setTimeout(() => this.push.service.wake(), 3000));
  }

  serveUi() {
    const ses = session.fromPartition('ygg-ui');
    const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.webp': 'image/webp' };
    ses.protocol.handle('ygg', async (req) => {
      const { hostname, pathname } = new URL(req.url);
      if (pathname === '/picture' && fs.existsSync(this.picture)) return new Response(fs.readFileSync(this.picture), { headers: { 'Content-Type': 'image/jpeg' } });
      const mine = SUITE && /^\/suite\/(ui|shared)\//.test(pathname);
      const base = mine ? SUITE : path.join(ROOT, pathname.startsWith('/shared/') ? 'src' : 'src/ui');
      const file = path.join(base, path.normalize(mine ? pathname.slice(6) : pathname));
      if (hostname !== 'ui' || !file.startsWith(base + path.sep) || !types[path.extname(file)]) return new Response('Not found', { status: 404 });
      const res = await net.fetch(pathToFileURL(file).href);
      return new Response(res.body, { headers: {
        'Content-Type': types[path.extname(file)],
        'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'",
      } });
    });
    this.studio.attach(ses);
    ses.webRequest.onBeforeRequest((d, done) => done({ cancel: !/^(ygg|devtools|data):/.test(d.url) }));
  }

  // ── Windows and spaces ────────────────────────────────────────────────

  newWindow({ isPrivate = false, url = null, saved = null, webapp = null, tab = null } = {}) {
    if (!isPrivate && !webapp) this.keepSession = false;
    const w = new Window(this, { isPrivate, saved, webapp, tab });
    this.windows.add(w);
    this.lastWindow = w;
    if (url) w.load(w.current, url);
    return w;
  }

  /** A window for ordinary browsing: the last one used, or last time's, or a new one. */
  normalWindow() {
    const open = [...this.windows].filter((w) => w.plain);
    if (open.length) return open.includes(this.lastWindow) ? this.lastWindow : open[0];
    const saved = this.keepSession && this.settings.get('tabs.restore') ? this.session.data.windows : [];
    if (!saved.length) return this.newWindow();
    return saved.map((x) => this.newWindow({ saved: x })).at(-1);
  }

  /** Moves a tab to another window, or one of its own. The page keeps running: a video plays on and typing stays. */
  handOver(tab, from, { to = null, before = null, at = null } = {}) {
    if (!from.plain || from.get(tab?.id) !== tab || to === from || (to && !to.plain) || (!to && from.tabs.length < 2)) return;
    const { width, height } = from.win.getNormalBounds();
    from.letGo(tab);
    if (to) { to.takeIn(tab, before); to.win.focus(); } else this.newWindow({ tab, saved: { bounds: { width, height, ...at }, spaceId: tab.spaceId } });
  }

  /** Several tabs to another window, or one of their own, in their order. */
  handOverAll(tabs, from, { to = null, before = null, at = null } = {}) {
    if (!to && tabs.length >= from.tabs.length) return; // They have a window of their own already.
    const [first, ...rest] = tabs;
    this.handOver(first, from, { to, before, at });
    const w = this.tabsByContents.get(first.view?.webContents.id)?.win ?? [...this.windows].find((x) => x.get(first.id));
    if (w && w !== from) for (const t of rest) this.handOver(t, from, { to: w, before });
  }

  windowClosing(w) {
    if (w.plain && !this.quitting && w.tabs.some((t) => t.url && !t.page) && [...this.windows].filter((x) => x.plain).length > 1) { this.closedWindows.push({ at: Date.now(), saved: w.serialize() }); this.closedWindows.splice(0, this.closedWindows.length - 10); }
    // Closing the last normal window should bring its tabs back next time.
    if (w.plain && [...this.windows].filter((x) => x.plain).length === 1) { this.saveSession(true); this.keepSession = true; }
  }

  windowClosed(w) {
    this.windows.delete(w);
    if (w.isPrivate) { this.sessions.clear([w.privatePartition]); this.sessions.known.delete(w.privatePartition); }
    else if (!this.keepSession) this.saveSession();
    if (this.lastWindow === w) this.lastWindow = [...this.windows][0];
  }

  get spaces() { return this.session.data.spaces; }
  partitionOf(spaceId) { return this.spaces.find((s) => s.id === spaceId)?.isolated ? `persist:space-${spaceId}` : ''; }

  saveSession(now) {
    if (this.keepSession && !now) return;
    const write = () => {
      this.sessionTimer = null;
      if (this.keepSession && !now) return;
      const open = [...this.windows].filter((w) => !w.win.isDestroyed()); // One that is just closing can't be asked where it was.
      if (this.windows.size && !open.length) return;
      this.session.data.windows = this.settings.get('tabs.restore') ? open.filter((w) => w.plain).map((w) => w.serialize()) : [];
      this.session.save();
    };
    if (now) { clearTimeout(this.sessionTimer); write(); } else this.sessionTimer ??= setTimeout(write, 1000);
  }

  broadcast(name, data) { for (const w of this.windows) w.send(name, data); }
  refreshAll() { for (const w of this.windows) w.changed(); }

  /** Tells the person something happened, outside the page. Held until a focus session ends. */
  notify(note) {
    if (this.focus) { (this.heldNotes ??= []).push(note); return; }
    this.stay.badge();
    if (!this.settings.get('notify.system')) return;
    if (process.env.YGG_TEST) { (this.notified ??= []).push(note); return; }
    if (!Notification.isSupported()) return;
    const n = new Notification({ title: say(note.title), body: say(note.body), silent: !this.settings.get('notify.sound') });
    const keep = (this.shownNotes ??= new Set()); // A collected notification can't be clicked.
    keep.add(n);
    setTimeout(() => keep.delete(n), 3_600_000);
    n.on('click', () => { keep.delete(n); this.openNote(note); });
    n.show();
  }

  openNote({ url, spaceId, item, page }) {
    const w = this.normalWindow();
    if (w.win.isMinimized()) w.win.restore();
    w.win.show();
    w.win.focus();
    if (item) this.watch.mark(item);
    if (page) w.show(page);
    else if (url) w.open({ url, spaceId: this.spaces.some((s) => s.id === spaceId) ? spaceId : w.spaceId });
  }

  // ── Reminders and snoozed tabs ────────────────────────────────────────

  remind(now = Date.now()) {
    const { data } = this.saved;
    let any = false;
    for (const t of data.tasks) {
      if (!t.due || t.due > now || t.told || t.done) continue;
      t.told = any = true;
      this.notify({ title: t.text, body: `Due ${sayWhen(t.due).toLowerCase()}`, page: 'home' });
    }
    const back = data.snoozed.filter((s) => s.until <= now);
    const w = back.length && [...this.windows].find((x) => x.plain);
    if (w) {
      any = true;
      data.snoozed = data.snoozed.filter((s) => !back.includes(s));
      for (const s of back) {
        const spaceId = this.spaces.some((x) => x.id === s.spaceId) ? s.spaceId : w.spaceId;
        w.open({ url: s.url, spaceId, background: true, after: null });
        this.notify({ title: s.title, body: 'Your snoozed tab is back', url: null });
      }
    }
    if (any) this.savedChanged();
  }

  snooze(w, id, until) {
    const t = w.get(id);
    const url = t && (readerSource(t.url) ?? t.url);
    if (!t || t.page || w.isPrivate || !/^https?:/.test(url) || !(until > Date.now())) return false;
    this.saved.data.snoozed.push({ id: randomUUID(), url, title: t.title || url, spaceId: t.spaceId, until });
    w.close(id);
    w.closed.pop(); // It isn't closed, it's coming back.
    this.savedChanged();
    w.send('notice', { text: `Back ${sayWhen(until).toLowerCase()}.` });
    return true;
  }

  /** This profile's name, once there's more than one. */
  nameProfile() {
    const { list } = this.profiles.read();
    const name = list.length > 1 ? this.profiles.current.name : null;
    if (this.profile !== name) { this.profile = name; this.refreshAll(); }
  }
  title() { return [this.profile, 'Yggdrasil'].filter(Boolean).join(' · '); }

  // ── Settings ──────────────────────────────────────────────────────────

  /** The interface's language, for pages of the browser's own that set it on themselves. */
  lang() { return pickLanguage(this.settings.get('look.language'), app.getPreferredSystemLanguages()); }
  dark() {
    const t = this.settings.get('look.theme');
    return t === 'system' ? nativeTheme.shouldUseDarkColors : t === 'dark';
  }

  setSetting(key, value) {
    if (!this.settings.set(key, value)) return false;
    this.broadcast('settings', this.settings.all());
    this.applySettings(key);
    return true;
  }

  dressReader(wc) { dressReader(wc, (k) => this.settings.get(k), () => ({ dark: this.dark(), hue: this.settings.get('look.hue') })).catch((err) => console.warn('Reading mode:', err.message)); }

  scale() { return this.settings.get('look.scale') / 100; }
  pictureAt() { try { return fs.statSync(this.picture).mtimeMs; } catch { return 0; } }
  get picture() { return path.join(app.getPath('userData'), 'yggdrasil', 'picture.jpg'); }

  applySettings(key = '') {
    if (key === 'look.scale') for (const w of this.windows) { w.ui.webContents.setZoomFactor(this.scale()); }
    if (key === 'keys.map') this.setMenu();
    if (key === 'passwords.where') this.passwords.moved();
    if (key) this.sync.soon();
    if (!key || key === 'look.theme') nativeTheme.themeSource = this.settings.get('look.theme');
    if (!key || key.startsWith('privacy.dns')) this.sessions.applyDns();
    if (key.startsWith('reader.') || key === 'look.hue' || key === 'look.theme') for (const { tab } of this.tabsByContents.values()) if (tab.view && readerSource(tab.url)) this.dressReader(tab.view.webContents);
    if (key === 'media.drm') this.drm.apply();
    if (key === 'look.language') { setLanguage(this.settings.get(key)); this.setMenu(); setTimeout(() => { for (const w of this.windows) w.ui.webContents.reload(); }, 50); } // Drawn again, from the English, once the answer is back.
    if (key === 'forms.spelling' || key === 'forms.languages') this.sessions.applySpelling();
    if (key === 'stay.login') { if (process.env.YGG_TEST) this.atLogin = this.settings.get(key); else startAtLogin(this.settings.get(key)); }
    if (key.startsWith('translate.')) { if (!this.settings.get('translate.on')) { for (const { tab, win } of this.tabsByContents.values()) if (tab.translated) this.translate.stop(tab, win); this.translate.close(); } this.refreshAll(); }
    if (key.startsWith('push.')) { this.push.start(); this.stay.check(); }
    if (key.startsWith('speech.')) for (const w of this.windows) this.speech.draw(w);
    if (key === 'ai.show' && this.settings.get(key) !== aiAtStart) this.broadcast('notice', { text: 'Sites follow when they’re reloaded. The engine’s own AI functions need a restart.', action: { label: 'Restart', command: 'app.relaunch' } });
    if (key === 'updates.channel') this.updates.moved();
    if (key === 'look.radius') for (const { tab } of this.tabsByContents.values()) tab.view?.setBorderRadius(this.settings.get('look.radius'));
    if (key === 'privacy.webrtc') for (const { tab } of this.tabsByContents.values()) if (tab.view) this.sessions.applyWebRTC(tab.view.webContents);
    if (['shields.ads', 'shields.trackers', 'shields.annoyances', 'shields.custom', 'ai.show'].includes(key)) {
      clearTimeout(this.rebuildTimer);
      this.rebuildTimer = setTimeout(() => this.shields.rebuild(), key === 'shields.custom' ? 1200 : 0);
    }
    if (key === 'shields.enabled' || key.startsWith('focus.')) this.refreshAll();
  }

  engines() { return [...ENGINES, ...parseCustomEngines(this.settings.get('search.custom'))]; }
  /** Those a suite adds only answer to their shortcut, after a person's own. */
  finders() { return [...parseCustomEngines(this.settings.get('search.custom')), ...ENGINES, ...this.suite.finders()]; }
  engine() { const all = this.engines(); return all.find((e) => e.id === this.settings.get('search.engine')) ?? all[0]; }
  searchFor(q) { return searchUrl(this.engine(), q); }
  clean(url) { return stripTracking(url) ?? url; }
  resolve(text) { return parseInput(text, { engines: this.finders(), engineId: this.engine().id }); }
  focusSites(text) { return this.focusCache?.text === text ? this.focusCache.list : (this.focusCache = { text, list: domainList(text) }).list; }

  // ── Coming from another browser ───────────────────────────────────────

  /** Adds what was read elsewhere to what's here, replacing nothing. Returns how many of each were new. */
  async bring({ bookmarks, history, passwords, extensions, problems = [] }) {
    const out = { problems: [...problems] };
    if (bookmarks) {
      const have = new Set(this.bookmarks.map((x) => x.url));
      const fresh = bookmarks.filter((x) => !have.has(x.url) && have.add(x.url));
      this.bookmarks.push(...fresh.map((x) => ({ id: randomUUID(), url: x.url, title: str(x.title, 300), ...(x.folder && { folder: str(x.folder, 300) }), at: x.at || Date.now(), home: false })));
      this.savedChanged();
      out.bookmarks = fresh.length;
    }
    if (history) {
      if (this.settings.get('privacy.history')) out.history = this.history.absorb(history);
      else out.problems.push('History is turned off in Settings, so none was added.');
    }
    if (passwords && !this.passwords.here) out.problems.push('Your passwords live in another manager, so none were added here. Import them there instead.');
    else if (passwords) {
      const state = await this.passwords.vault.open();
      if (state === 'open') out.passwords = this.passwords.vault.import(passwords);
      else out.problems.push(state === 'locked' ? 'Unlock your passwords in the Library first, then import them again.' : 'Set a master password in the Library first, then import your passwords again.');
    }
    if (extensions) out.extensions = extensions.filter((x) => !this.extensions.get(x.id));
    return out;
  }

  // ── Icons, bookmarks, home ────────────────────────────────────────────

  icon(url) { return this.icons.data[hostOf(url)] ?? null; }

  async loadIcon(tab, urls, ses, win) {
    const url = urls.find((u) => /\.svg(\?|$)/.test(u)) ?? urls[0];
    const host = hostOf(tab.url);
    if (!url) return;
    try {
      let icon = url;
      if (!url.startsWith('data:')) {
        const res = await ses.fetch(url, { signal: AbortSignal.timeout(10_000) });
        const type = res.headers.get('content-type')?.split(';')[0] ?? '';
        if (!res.ok || (type && !type.startsWith('image/'))) return;
        const bytes = Buffer.from(await res.arrayBuffer());
        icon = `data:${type || 'image/x-icon'};base64,${bytes.toString('base64')}`;
      }
      if (icon.length > 90_000 || !icon.startsWith('data:image/')) return;
      if (hostOf(tab.url) === host) tab.icon = icon;
      if (!win.isPrivate && this.settings.get('privacy.history')) {
        delete this.icons.data[host];
        this.icons.data[host] = icon;
        const hosts = Object.keys(this.icons.data);
        for (const h of hosts.slice(0, Math.max(0, hosts.length - 400))) delete this.icons.data[h];
        this.icons.save();
      }
    } catch { /* No icon is fine. */ }
  }

  get bookmarks() { return this.saved.data.bookmarks; }
  isBookmarked(url) { return !!url && this.bookmarks.some((b) => b.url === url); }

  savedChanged() { this.saved.save(); this.sync.soon(); this.broadcast('saved', this.savedForUi()); }
  savedForUi() {
    const icon = (x) => ({ ...x, icon: this.icon(x.url) });
    const { bookmarks, later, tasks, note, snoozed } = this.saved.data;
    return { bookmarks: bookmarks.map(icon), later: later.map(icon), tasks, note, snoozed: snoozed.map(icon), collections: this.collections.list.map((c) => ({ ...c, items: c.items.map(icon) })), suite: this.suite.keeps() };
  }

  /** Every page in this world, in a folder named after today. */
  bookmarkAll(w, tabs = w.inSpace()) {
    if (w.isPrivate) return;
    const folder = say(`Tabs, ${new Date().toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric' })}`);
    const fresh = tabs.filter((t) => !t.page && HTTP.test(t.url) && !this.isBookmarked(t.url));
    for (const t of fresh) this.bookmarks.push({ id: randomUUID(), url: t.url, title: t.title || t.url, folder, at: Date.now(), home: false });
    w.send('notice', { text: fresh.length ? `${fresh.length} ${fresh.length === 1 ? 'tab' : 'tabs'} bookmarked.` : 'These are all bookmarked already.' });
    this.savedChanged();
    this.refreshAll();
  }

  async openFile(w) {
    const { canceled, filePaths } = await dialog.showOpenDialog(w.win, { properties: ['openFile', 'multiSelections'] });
    if (!canceled) openLinks(this, filePaths);
  }

  toggleBookmark(w) {
    const t = w.current;
    const url = readerSource(t.url) ?? t.url;
    if (t.page || !/^https?:/.test(url)) return;
    if (this.isBookmarked(url)) this.saved.data.bookmarks = this.bookmarks.filter((b) => b.url !== url);
    else this.bookmarks.unshift({ id: randomUUID(), url, title: t.title || url, at: Date.now(), home: false });
    w.send('notice', { text: this.isBookmarked(url) ? 'Bookmarked.' : 'Bookmark removed.' });
    this.savedChanged();
    this.refreshAll();
  }

  saveLater(url, title) {
    if (!/^https?:/.test(url)) return;
    this.saved.data.later = [{ id: randomUUID(), url: this.clean(url), title: title?.trim() || url, at: Date.now() }, ...this.saved.data.later.filter((x) => x.url !== url)];
    this.savedChanged();
  }

  saveCurrentLater(w) {
    const t = w.current;
    if (t.page) return;
    this.saveLater(readerSource(t.url) ?? t.url, t.title);
    w.send('notice', { text: 'Saved for later.' });
  }

  // ── Efficiency and focus ──────────────────────────────────────────────

  sleepIdle(now = Date.now()) {
    const minutes = this.settings.get('efficiency.sleep') / (this.settings.get('efficiency.battery') && powerMonitor.isOnBatteryPower() ? 2 : 1);
    if (minutes) for (const [w, t] of this.sleepy()) if (now - t.at > minutes * 60_000) w.sleep(t.id);
    const limit = this.settings.get('efficiency.limit') * 1e9;
    if (!limit) return;
    const { total, tabs } = this.usage();
    const cost = new Map(tabs.map((t) => [t.id, t.bytes]));
    let over = total - limit;
    for (const [w, t] of this.sleepy().sort((a, b) => a[1].at - b[1].at)) {
      if (over <= 0) break;
      if (w.sleep(t.id)) over -= cost.get(t.id) ?? 0;
    }
  }

  /** Tabs that can sleep without anyone losing anything. */
  sleepy() {
    const awake = domainList(this.settings.get('efficiency.awake'));
    return [...this.windows].flatMap((w) => w.tabs.filter((t) => t.view && !t.page && !t.pinned && !t.audible && (!t.dirty || savesItself(hostOf(t.url))) && !t.loading && !w.visibleIds().includes(t.id) && !w.asks.some((a) => a.tab === t)
      && !t.view.webContents.isDevToolsOpened() && !awake.some((d) => hostOf(t.url).endsWith(d)) && !this.stay.has(t.url)).map((t) => [w, t]));
  }

  sleepOthers() { return this.sleepy().filter(([w, t]) => w.sleep(t.id)).length; }

  /** Everything running, for the task manager. */
  processes() {
    const owners = new Map();
    for (const { tab, win } of this.tabsByContents.values()) {
      const pid = tab.view?.webContents.getOSProcessId();
      if (pid) owners.set(pid, [...(owners.get(pid) ?? []), { id: tab.id, title: tab.title || tab.url, icon: tab.icon, url: tab.url, active: win.visibleIds().includes(tab.id) }]);
    }
    const uis = new Set([...this.windows].map((w) => w.ui.webContents.getOSProcessId()));
    const names = { Browser: 'Yggdrasil', GPU: 'Graphics', Zygote: 'Process starter' };
    return app.getAppMetrics().map((m) => ({ pid: m.pid, bytes: memoryOf(m), cpu: m.cpu.percentCPUUsage, tabs: owners.get(m.pid) ?? [],
      name: uis.has(m.pid) ? 'Windows, Home and Settings' : names[m.type] ?? (m.type === 'Utility' ? (m.name ?? m.serviceName ?? 'Helper').replace(/ Service$/, '') : 'Background page') }));
  }

  usage() {
    const byPid = new Map(app.getAppMetrics().map((m) => [m.pid, memoryOf(m)]));
    const total = [...byPid.values()].reduce((a, b) => a + b, 0);
    const tabs = [];
    const shared = new Map();
    for (const { tab } of this.tabsByContents.values()) {
      const pid = tab.view?.webContents.getOSProcessId();
      if (pid) shared.set(pid, [...(shared.get(pid) ?? []), tab.id]);
    }
    for (const [pid, ids] of shared) for (const id of ids) tabs.push({ id, bytes: (byPid.get(pid) ?? 0) / ids.length });
    return { total, tabs };
  }

  toggleFocus(minutes = this.settings.get('focus.minutes')) {
    clearTimeout(this.focusTimer);
    if (this.focus) this.focus = null;
    else {
      this.focus = { until: Date.now() + minutes * 60_000, minutes };
      this.focusTimer = setTimeout(() => {
        this.focus = null;
        this.refreshAll();
        this.releaseHeld();
        this.broadcast('notice', { text: 'Focus session finished.' });
        this.tellHeld();
      }, minutes * 60_000);
    }
    this.refreshAll();
    if (!this.focus) { this.releaseHeld(); this.tellHeld(); }
  }

  tellHeld() {
    const held = this.heldNotes ?? [];
    this.heldNotes = [];
    if (held.length > 3) this.notify({ title: 'While you were focused', body: `${held.length} updates came in`, page: 'updates' });
    else held.forEach((n) => this.notify(n));
  }

  makeDefault() {
    for (const scheme of ['http', 'https']) app.setAsDefaultProtocolClient(scheme);
    return app.isDefaultProtocolClient('https');
  }

  releaseHeld() { for (const w of this.windows) w.release(); }

  // ── Command bar ───────────────────────────────────────────────────────

  suggest(w, raw) {
    const text = raw.trim();
    if (text.startsWith('>')) return this.matchCommands(text.slice(1), 40);
    if (text.startsWith('+')) {
      const { text: task, due } = parseWhen(text.slice(1));
      return [{ kind: 'task', title: task || 'Type a task, and when: call Sam tomorrow 3pm', sub: due ? `Remind me ${sayWhen(due).toLowerCase()}` : 'Add task', run: { task: text.slice(1).trim() } }];
    }
    const icon = (url) => this.icon(url);
    const low = text.toLowerCase();
    if (text.startsWith('@')) return this.findTabs(w, text.slice(1), 40);
    const has = (s) => low.split(/\s+/).every((word) => s.toLowerCase().includes(word));
    const tabs = this.findTabs(w, text, 4);
    const past = w.isPrivate ? [] : this.history.search(text, 8);
    const seen = new Set();
    const places = [
      ...(text ? this.bookmarks.filter((b) => has(`${b.title} ${b.url}`)).slice(0, 4).map((b) => ({ kind: 'bookmark', title: b.title, sub: b.url, icon: icon(b.url), run: { url: b.url } })) : []),
      ...past.map((h) => ({ kind: 'history', title: h.title || h.url, sub: h.url, icon: icon(h.url), run: { url: h.url } })),
    ].filter((p) => !seen.has(p.run.url) && seen.add(p.run.url)).slice(0, text ? 6 : 5);
    if (!text) return [...tabs, ...places];

    const go = this.resolve(text);
    const primary = go.type === 'url'
      ? { kind: 'url', title: go.url.replace(/^https:\/\//, '').replace(/\/$/, ''), sub: 'Go to address', icon: icon(go.url), run: { url: go.url } }
      : { kind: 'search', title: go.query, sub: `Search ${go.engine.name}`, run: { url: go.url } };
    const sum = calculate(text);
    // A site you already go to wins over a search when you start typing its name.
    const best = go.type === 'search' && past[0]?.prefix && past[0].visits > 1 ? [places.find((p) => p.run.url === past[0].url)].filter(Boolean) : [];
    return [
      ...(sum === null ? [] : [{ kind: 'sum', title: sum.toLocaleString('en', { maximumFractionDigits: 10 }), sub: 'Copy result', run: { copy: String(sum) } }]),
      ...best, primary, ...tabs, ...places.filter((p) => !best.includes(p) && p.run.url !== primary.run.url), ...this.matchCommands(text, 3), ...this.suite.suggest(text, 3),
    ];
  }

  /** What the search engine would suggest. Asked only if someone turned that on, and never with anything that looks like an address. */
  async searchHints(w, raw) {
    const text = raw.trim();
    const engine = this.engine();
    if (w.isPrivate || !engine.hints || !this.settings.get('search.hints') || text.length < 2 || text.length > 100 || /^[>+@!]/.test(text) || this.resolve(text).type === 'url' || /:\/\/|@\S+\./.test(text)) return [];
    try {
      const res = await net.fetch(engine.hints.replace('%s', () => encodeURIComponent(text)), { credentials: 'omit', signal: AbortSignal.timeout(3000) });
      const [, words] = await res.json();
      return words.filter((q) => typeof q === 'string' && q.toLowerCase() !== text.toLowerCase()).slice(0, 4).map((q) => ({ kind: 'search', title: q.slice(0, 200), sub: engine.name, run: { url: searchUrl(engine, q) } }));
    } catch { return []; }
  }

  findTabs(w, text, limit) {
    const words = text.toLowerCase().split(/\s+/).filter(Boolean);
    return w.tabs.filter((t) => t.id !== w.active && !t.page && words.every((q) => `${t.title} ${t.url}`.toLowerCase().includes(q)))
      .sort((a, b) => (b.spaceId === w.spaceId) - (a.spaceId === w.spaceId) || b.at - a.at)
      .slice(0, limit).map((t) => ({ kind: 'tab', title: t.title || t.url, sub: Suite.at(t.url)?.name ?? hostOf(t.url), icon: t.icon, asleep: t.asleep, run: { tab: t.id } }));
  }

  matchCommands(text, limit) {
    const words = text.toLowerCase().split(/\s+/).filter(Boolean);
    return this.commands.list().filter((c) => !/^bar\./.test(c.id) && words.every((q) => `${c.title} ${say(c.title)}`.toLowerCase().split(/\s+/).some((t) => t.startsWith(q))))
      .slice(0, limit).map((c) => ({ kind: 'command', title: c.title, key: c.key, run: { command: c.id } }));
  }

  // ── Leaving ───────────────────────────────────────────────────────────

  partitions() { return ['', ...this.spaces.filter((s) => s.isolated).map((s) => `persist:space-${s.id}`)]; }

  async clearData({ since = 0, history = false, site = false, suite = false }) {
    if (suite && Suite.partition) await this.sessions.clear([Suite.partition]);
    if (history) { this.closedWindows = []; for (const w of this.windows) if (!w.isPrivate) w.closed = []; this.history.clear(since); if (!since) { this.icons.data = {}; this.icons.save(); } }
    if (site) { this.push.drop(() => true); await this.sessions.clear(this.partitions()); }
  }

  settle() { for (const s of Object.values(this.stores)) if (s !== this.sync.store) s.flush(); }
  flush() { this.suite.flush?.(); for (const s of Object.values(this.stores)) s.flush(); }

  quit() {
    if (!this.keepSession) { this.saveSession(true); this.keepSession = true; }
    app.quit();
  }

  restartToUpdate() {
    if (!this.keepSession) { this.saveSession(true); this.keepSession = true; }
    if (this.profiles.othersRunning) { this.broadcast('notice', { text: 'Close your other profiles first, then restart to update.' }); return; }
    this.updates.restart();
  }

  relaunch() {
    this.profiles.used();
    delete process.env.CHROME_DESKTOP; // Electron sets it on Linux, and the next copy’s sandbox can’t start with it.
    app.relaunch(process.env.APPIMAGE ? { execPath: process.env.APPIMAGE } : undefined);
    this.quit();
  }

  /** A page tried to play protected video while that's turned off. */
  wantsDrm(tab, win) {
    const { url } = tab;
    if (this.drm.on || tab.askedDrm === hostOf(url) || (!win.isPrivate && this.sites.get(url).permissions?.mediaKeySystem === false)) return;
    tab.askedDrm = hostOf(url);
    if (!this.drm.supported) { // The standard engine. The other build is one update away.
      if (this.updates.supported) win.send('notice', { text: `${hostOf(url)} needs protected video, which this build leaves out for faster security fixes.`, action: { label: 'Switch build', command: 'app.video' } });
      return;
    }
    win.ask({ tab, what: 'mediaKeySystem', host: hostOf(url), text: 'play protected video', target: 'This downloads Widevine, a closed-source player module made by Google.', reply: async (yes, remember) => {
      if (remember && !win.isPrivate) this.sites.set(url, { permissions: { ...this.sites.get(url).permissions, mediaKeySystem: yes } });
      if (!yes) return;
      this.setSetting('media.drm', true); // Shows the restart notice.
    } });
  }

  /** Someone asked to quit, so it has to end, even if a window won't close. Unless they chose to stay with a page. */
  seeOut() {
    clearInterval(this.leaving);
    let waited = 0;
    this.leaving = setInterval(() => {
      if (!this.quitting || this.ending) { clearInterval(this.leaving); return; }
      if ([...this.windows].some((w) => w.checking || w.asking)) { waited = 0; return; } // It's their turn.
      if (++waited < 12) return;
      clearInterval(this.leaving);
      console.warn(`Quitting took too long with ${this.windows.size} windows open, so it was ended.`);
      this.finish().finally(() => this.end());
    }, 500);
  }

  /** macOS's own print window holds the whole app, and even this kind of ending waits for it. By now everything is written down. */
  end() {
    setTimeout(() => process.kill(process.pid, 'SIGKILL'), 2000);
    setTimeout(() => app.exit(0), 500);
    for (const ses of this.sessions.known.values()) { ses.flushStorageData(); ses.cookies.flushStore().catch(() => {}); } // So nobody is signed out by it.
  }

  /** Everything that's done before the end, once, and not for ever. What people have made is written down either way. */
  finish() {
    const most = this.settings.get('privacy.clear') ? 60_000 : 10_000; // Clearing what they browsed is a promise, so it gets longer.
    let late;
    this.ending ??= Promise.race([this.shutdown(), new Promise((r) => { late = setTimeout(() => { console.warn('Part of the browser did not finish in time.'); this.flush(); r(); }, most); })]).catch(console.error).finally(() => clearTimeout(late));
    return this.ending;
  }

  async shutdown() {
    const sure = async (what) => { try { await what(); } catch (err) { console.error(err); } }; // One part failing must not keep the others from being done.
    const clear = this.settings.get('privacy.clear');
    if (clear) { // First, and written down at once, before anything that can take long or fail.
      this.session.data.windows = [];
      this.session.save();
      this.downloads.store.data = [];
      this.downloads.store.save();
      this.stats.today().hosts = {};
      this.stats.store?.save();
      await this.clearData({ history: true });
      this.flush();
    }
    await sure(() => this.speech.stopAll());
    await sure(() => this.cast.close());
    await sure(() => this.suite.quit());
    await sure(() => { this.profiles.stopped(); this.updates.alone(!this.profiles.othersRunning); });
    if (clear) await sure(() => this.clearData({ site: true }));
    this.flush();
  }

  setMenu() {
    if (!mac) return Menu.setApplicationMenu(null);
    const run = (id) => this.commands.run(id, this.lastWindow ?? this.normalWindow());
    return Menu.setApplicationMenu(Menu.buildFromTemplate(sayMenu(menuBar(this.commands, run))));
  }
}

// ── What the interface may ask for ──────────────────────────────────────

const HTTP = /^https?:\/\//;

/** Links another app sent before the browser was ready. macOS does this when a clicked link starts it. */
const early = [];
const isFile = (a) => { try { return path.isAbsolute(a) && fs.statSync(a).isFile(); } catch { return false; } };
const appIn = (args) => args.findLast((a) => a.startsWith('--ygg-app='))?.slice(10);
/** Opens the links and files among some arguments, the first in front. Returns the window used. */
function openLinks(b, args) {
  const links = args.filter((a) => HTTP.test(a) || isFile(a));
  if (!b?.started) { early.push(...links); return null; }
  if (b.webapps.open(appIn(args)) && !links.length) return null;
  const w = !b.windows.size || b.lastWindow?.webapp ? b.normalWindow() : b.lastWindow ?? b.newWindow();
  links.forEach((a, i) => {
    if (HTTP.test(a)) w.open({ url: a, background: i > 0 });
    else if (!b.suite.open(w, a) && /\.(x?html?|pdf|svg|txt|jpe?g|png|webp|gif)$/i.test(a)) w.open({ url: pathToFileURL(a).href, background: i > 0 });
  });
  return w;
}
const str = (v, max = 5000) => String(v ?? '').slice(0, max);
/** A drag can carry several tabs: their ids, with commas between. */
const several = (ids) => str(ids, 100_000).split(',').filter(Boolean);

const api = (b) => ({
  ...b.suite.api(),
  drawn: (w) => { w.drawn = true; if (w.loaded) w.appear(); },
  boot: (w) => ({
    state: w.state(), settings: b.settings.all(), dark: b.dark(), saved: b.savedForUi(), downloads: b.downloads.list(), engines: b.engines().map(({ id, name, bang }) => ({ id, name, bang })),
    commands: b.commands.list(), version: app.getVersion(), chrome: process.versions.chrome, updates: { ...b.updates.status, supported: b.updates.supported, edition: EDITION, engineDate: engineDate() }, drm: b.drm.status,
    watch: b.watch.forUi(), casting: b.cast.forUi(), speech: b.speech.forUi(), webapps: b.webapps.list(), suite: b.suite.boot(), picture: b.pictureAt(), scale: b.scale(), language: pickLanguage('system', app.getPreferredSystemLanguages()),
  }),
  words: (_w, lang) => { const words = wordsOf(lang); return words && { ...words, ...b.suite.words?.[lang] }; },
  layout: (w, l) => { if (Array.isArray(l?.panes)) w.setLayout({ panes: l.panes.slice(0, 2), overlay: !!l.overlay, panel: l.panel ?? null }); },
  focusPage: (w) => w.focusContent(),
  command: async (w, id) => { await b.commands.run(str(id), w); }, // Some return windows, which can't be sent.
  commands: () => b.commands.list(),
  capture: (w, on) => { w.capturing = !!on; },
  engines: () => b.engines().map(({ id, name, bang }) => ({ id, name, bang })),
  suggest: (w, text) => b.suggest(w, str(text)),
  /** Open whatever the command bar resolved. */
  go: (w, url, newTab) => {
    const target = str(url, 100_000);
    if (!/^(https?|file|view-source):/.test(target) && target !== 'about:blank') return;
    if (newTab && w.current?.page !== 'home') w.open({ url: target }); else w.load(w.current, target);
  },
  input: (w, text) => { const r = b.resolve(str(text)); if (r) w.load(w.current, r.url); },
  activate: (w, id) => w.activate(id),
  close: (w, id) => w.close(id),
  sleep: (w, id) => w.sleep(id),
  reopen: (w, i) => w.reopen(i),
  move: (w, id, before, space) => {
    const ids = several(id);
    if (ids.includes(before)) return;
    const from = w.get(ids[0]) ? w : [...b.windows].find((x) => x.get(ids[0]));
    if (from === w) for (const x of ids) w.move(x, before, space); else if (from) b.handOverAll(ids.map((x) => from.get(x)).filter(Boolean), from, { to: w, before });
  },
  /** Dragged out of its window and let go somewhere else on the screen. */
  tearOff: (w, id, x, y) => {
    const { x: l, y: t, width, height } = w.win.getBounds();
    if (![x, y].every(Number.isFinite) || (x >= l && x <= l + width && y >= t && y <= t + height)) return;
    b.handOverAll(several(id).map((x) => w.get(x)).filter(Boolean), w, { at: { x: Math.round(x - 120), y: Math.round(Math.max(0, y - 20)) } });
  },
  trailMenu: (w, way, at) => w.trailMenu(way === 'back' ? 'back' : 'forward', at),
  marksMenu: (w, o) => w.marksMenu({ path: typeof o?.path === 'string' ? o.path : null, from: Number(o?.from) || 0, at: o?.at }),
  markMenu: (w, id) => w.markMenu(id),
  /** Puts a bookmark before another, or last. */
  moveMark: (_w, id, before) => {
    const list = b.bookmarks;
    const x = list.find((y) => y.id === id);
    const next = list.find((y) => y.id === before);
    if (!x || x === next) return;
    list.splice(list.indexOf(x), 1);
    if (next) { x.folder = next.folder; list.splice(list.indexOf(next), 0, x); } else { delete x.folder; list.push(x); }
    b.savedChanged();
  },
  markTab: (w, ids) => several(ids).forEach((id) => { const t = w.get(id); const url = t && (readerSource(t.url) ?? t.url); if (!HTTP.test(url ?? '') || t.page || b.isBookmarked(url)) return; b.bookmarks.push({ id: randomUUID(), url, title: t.title || url, at: Date.now(), home: false }); b.savedChanged(); b.refreshAll(); }),
  tabMenu: (w, id) => w.tabMenu(id),
  pick: (w, ids) => w.pick([ids].flat().map((x) => str(x, 60))),
  tabsDo: (w, what) => { if (['close', 'group', 'bookmark'].includes(what)) w.together(what, w.chosen()); },
  groupMenu: (w, id) => w.groupMenu(id),
  group: (w, ids, into, look) => w.group([ids].flat().flatMap(several), into, { name: str(look?.name, 40) }),
  editGroup: (w, id, { name, hue, folded }) => w.editGroup(id, { ...(name !== undefined && { name: str(name, 40) }), ...(Number.isFinite(hue) && { hue }), ...(folded !== undefined && { folded: !!folded }) }),
  ungroup: (w, id) => w.ungroup(id),
  closeGroup: (w, id) => w.inGroup(id).forEach((t) => w.close(t.id)),
  nameWindow: (w, name) => w.rename(str(name, 60).trim()),
  snooze: (w, id, until) => b.snooze(w, id ?? w.active, Number(until)),
  wakeSnoozed: (w, id, open) => { const s = b.saved.data.snoozed.find((x) => x.id === id); b.saved.data.snoozed = b.saved.data.snoozed.filter((x) => x.id !== id); if (s && open) w.open({ url: s.url, spaceId: b.spaces.some((x) => x.id === s.spaceId) ? s.spaceId : w.spaceId }); b.savedChanged(); },
  readWhen: (_w, text) => parseWhen(str(text, 200)).due,

  watchPage: (w, o) => {
    const t = w.current;
    const url = readerSource(t.url) ?? t.url;
    if (w.isPrivate || t.page) return null;
    return b.watch.add({ url, title: t.title, spaceId: t.spaceId, every: o?.every, when: o?.when, text: str(o?.text, 200), selector: str(o?.selector, 2000), about: str(o?.about, 200) });
  },
  watchAddress: (w, address) => { const r = b.resolve(str(address)); return r?.type === 'url' && !w.isPrivate ? b.watch.add({ url: r.url, title: hostOf(r.url), spaceId: w.spaceId }) : null; },
  followAddress: (_w, address) => { const r = b.resolve(str(address)); return r?.type === 'url' ? b.watch.follow({ url: r.url }) : 'That isn’t a web address.'; },
  editWatch: (_w, id, patch) => b.watch.edit(id, patch ?? {}),
  removeWatch: (_w, id) => b.watch.remove(id),
  checkWatch: (_w, id) => b.watch.check(id),
  markUpdate: (_w, id, read) => b.watch.mark(id, read !== false),
  dropUpdate: (_w, id) => b.watch.drop(id),

  processes: () => b.processes(),
  endTab: (w, id) => { const o = [...b.windows].find((x) => x.get(id)); (o ?? w).close(id); },
  sleepTab: (_w, id) => [...b.windows].some((x) => x.sleep(id)),
  sleepOthers: () => b.sleepOthers(),
  choosePicture: async (w) => {
    const { canceled, filePaths } = await dialog.showOpenDialog(w.win, { filters: [{ name: say('Pictures'), extensions: ['jpg', 'jpeg', 'png'] }], properties: ['openFile'] });
    if (canceled) return false;
    let image = nativeImage.createFromPath(filePaths[0]);
    if (image.isEmpty()) return null;
    if (image.getSize().width > 2560) image = image.resize({ width: 2560, quality: 'best' });
    fs.mkdirSync(path.dirname(b.picture), { recursive: true });
    fs.writeFileSync(b.picture, image.toJPEG(86), { mode: 0o600 });
    b.broadcast('picture', b.pictureAt());
    b.setSetting('home.scene', 'picture');
    return true;
  },
  split: (w, id) => w.toggleSplit(id),
  proceedDanger: (w) => { const t = w.current; if (t.error?.kind !== 'danger') return; b.dangers.trusted.add(t.error.listed); w.load(t, t.error.url); },
  proceedCertificate: (w) => { const t = w.current; if (t.error?.kind !== 'certificate' || !t.badCert || hostOf(t.error.url) !== t.badCert.host) return; b.sessions.certificates.add(`${t.badCert.host} ${t.badCert.print}`); w.load(t, t.error.url); },
  proceedInsecure: (w) => { const t = w.current; if (t.error?.kind !== 'insecure') return; b.sessions.insecure.add(hostOf(t.error.url)); w.load(t, t.error.url); },
  answer: (w, id, allow, remember, typed) => w.answer(id, allow, remember, typed),
  useDevice: (w, id, choice) => b.devices.answer(w, id, choice),
  forgetDevices: (w) => { const { origin } = new URL(w.siteInfo().url); b.devices.forget(b.sessions.get(w.partition(w.current)), (g) => g.origin === origin); w.reload(); },
  shareWith: (w, id, choice) => b.share.answer(w, id, choice),
  searchHints: (w, text) => b.searchHints(w, str(text)),
  find: (w, text, opts) => { const wc = w.current?.view?.webContents; if (!wc) return; if (typeof text === 'string' && text) wc.findInPage(str(text), { forward: opts?.forward !== false, findNext: !!opts?.fresh }); else wc.stopFindInPage('clearSelection'); },
  focusSession: (_w, minutes) => b.toggleFocus(Number.isFinite(minutes) ? Math.min(240, Math.max(1, minutes)) : undefined),

  site: (w) => { const s = w.siteInfo(); return { ...s, devices: b.devices.of(b.sessions.get(w.partition(w.current)), s.url) }; },
  stay: () => b.stay.forUi(),
  stopStay: (_w, host) => b.stay.remove(str(host, 300)),
  toggleStay: (w) => b.stay.toggle(w.current, w),
  setSite: (w, patch) => {
    const { url } = w.siteInfo();
    const next = {};
    if (typeof patch.on === 'boolean') next.shields = patch.on ? undefined : false;
    if (typeof patch.css === 'string') next.css = str(patch.css, 100_000) || undefined;
    if (patch.permissions === null) next.permissions = undefined;
    b.sites.set(url, next);
    if ('on' in patch || 'css' in patch) w.reload();
    w.changed();
  },
  clearSite: async (w) => {
    const t = w.current;
    const ses = b.sessions.get(w.partition(t));
    const { site } = w.siteInfo();
    for (const c of await ses.cookies.get({})) {
      const domain = c.domain.replace(/^\./, '');
      if (domain === site || domain.endsWith(`.${site}`)) await ses.cookies.remove(`http${c.secure ? 's' : ''}://${domain}${c.path}`, c.name);
    }
    await ses.clearStorageData({ origin: new URL(w.siteInfo().url).origin });
    w.reload();
  },

  set: (_w, key, value) => b.setSetting(str(key), value),
  readerDo: (w, what, arg) => { const wc = w.current?.view?.webContents; return ['place', 'contents', 'go', 'spoken'].includes(what) && wc ? askReader(wc, what, what === 'spoken' ? str(arg) : Number(arg) || 0) : null; },
  exportSettings: async (w) => {
    const r = await dialog.showSaveDialog(w.win, { defaultPath: 'yggdrasil-settings.json' });
    if (!r.canceled) fs.writeFileSync(r.filePath, JSON.stringify(b.settings.store.data, null, 2));
  },
  importSettings: async (w) => {
    const r = await dialog.showOpenDialog(w.win, { filters: [{ name: say('Settings'), extensions: ['json'] }], properties: ['openFile'] });
    if (r.canceled) return 0;
    let data;
    try { data = JSON.parse(fs.readFileSync(r.filePaths[0], 'utf8')); } catch { return -1; }
    return Object.entries(data ?? {}).filter(([k, v]) => b.setSetting(k, v)).length;
  },
  checkUpdates: () => b.updates.check(),
  refreshFilters: () => b.shields.refresh((url) => net.fetch(url), { force: true }).then(() => true, () => false),
  filtersUpdated: () => b.shields.updated,
  filterLists: () => b.added.all(),
  /** @returns the list, null when cancelled, or a message saying why it wasn't added */
  addFilterList: async (w, { text, url, file } = {}) => {
    try {
      let from = { text: String(text ?? '') };
      if (url) from = await b.added.download(str(url), (u) => net.fetch(u, { signal: AbortSignal.timeout(60_000) }));
      if (file) {
        const r = await dialog.showOpenDialog(w.win, { filters: [{ name: say('Filter lists'), extensions: ['txt'] }], properties: ['openFile'] });
        if (r.canceled) return null;
        from = { text: fs.readFileSync(r.filePaths[0], 'utf8'), name: path.basename(r.filePaths[0]) };
      }
      const list = b.added.add(from.text, from);
      b.shields.rebuild();
      return list;
    } catch (err) { return err.message; }
  },
  turnFilterList: (_w, id, on) => { b.added.turn(str(id), on); b.shields.rebuild(); },
  removeFilterList: (_w, id) => { b.added.remove(str(id)); b.shields.rebuild(); },
  clearData: (_w, o) => b.clearData({ since: Number(o?.since) || 0, history: !!o?.history, site: !!o?.site }),

  retryDrm: () => b.drm.install(),
  extensions: () => b.extensions.forUi(),
  addExtension: (w, text) => b.extensions.install(w, str(text)),
  addExtensionFolder: (w) => b.extensions.addFolder(w),
  setExtension: (_w, id, patch) => b.extensions.set(str(id), patch ?? {}),
  removeExtension: (_w, id) => b.extensions.remove(str(id)),
  extensionOptions: (w, id) => b.extensions.options(w, str(id)),
  extensionClick: (w, id, rect) => b.extensions.click(w, str(id), Object.fromEntries(['x', 'y', 'width', 'height'].map((k) => [k, Math.round(Number(rect?.[k]) * b.scale())]))),
  closePanel: (w) => w.closePanel(),
  updateExtensions: () => b.extensions.update({ force: true }).catch((err) => { console.warn(err.message); return -1; }),
  translateOptions: (w) => b.translate.options(w),
  translate: (w, from, to) => { b.translate.start(w.current, w, { from: str(from), to: str(to) }); return true; },
  untranslate: (w) => b.translate.stop(w.current, w),
  rememberLanguage: (_w, language, what) => b.translate.remember(str(language), what),
  forgetLanguages: () => b.translate.forget(),
  addCollection: (w, o) => (w.isPrivate ? null : b.collections.add(o?.tabs ? w : null, null, o?.tabs ? w.pagesOf(w.inSpace()) : [])),
  editCollection: (_w, id, patch) => b.collections.edit(id, patch ?? {}),
  editCollected: (_w, id, item, patch) => b.collections.editItem(id, item, patch ?? {}),
  removeCollection: (w, id) => b.collections.remove(w, id),
  openCollection: (w, id) => b.collections.open(w, id),
  copyCollection: (w, id) => b.collections.copy(w, id),
  push: () => b.push.forUi(),
  dropPush: (_w, host) => b.push.drop((s) => new URL(s.scope).host === host),
  passkeyChoose: (w, how) => b.passkeys.choose(w, how),
  passkeyAccount: (w, id) => b.passkeys.picked(w, id),
  castTo: (w, id, what) => { b.cast.start(w, str(id, 200), what); },
  castDo: (_w, what, value) => b.cast.control(what, value),
  castClose: () => b.cast.closeList(),
  airplayVideo: (w) => b.cast.airplayVideo(w),
  airplayMirror: () => b.cast.mirror(),
  airplaySafari: () => b.cast.safari(),
  stopSpeech: () => b.speech.stop(),
  speechKept: () => b.speech.kept(),
  forgetSpeech: () => b.speech.forget(),
  forms: () => b.forms.list(),
  formOptions: (w) => b.forms.options(w),
  fillForm: (w, id) => b.forms.fill(w, id),
  saveForm: (_w, kind, entry) => b.forms.save(kind, entry),
  removeForm: (_w, kind, id) => b.forms.remove(kind, id),
  resumeForm: () => b.forms.resume(),
  unlockVault: (_w, password) => b.passwords.vault.unlock(str(password)),
  notes: (_w, query) => b.notes.list(str(query)),
  readNote: (_w, id) => b.notes.read(id),
  saveNote: (_w, entry) => b.notes.save(entry),
  removeNote: (_w, id) => b.notes.remove(id),
  restoreNote: (_w, id) => b.notes.restore(id),
  eraseNotes: (_w, id) => b.notes.erase(id),
  pinNote: (_w, id, on) => b.notes.pin(id, on === true),
  copyNote: (_w, id) => b.notes.copy(id),
  exportNotes: (w) => b.notes.export(w),
  lockNotes: () => b.notes.vault.lock(),
  unlockNotes: async (_w, password) => { const ok = await b.notes.vault.unlock(str(password)); if (ok) await b.notes.resume(); return ok; },
  setNotesPassword: async (_w, next, current) => { const r = await b.notes.vault.setPassword(next, current); if (r === 'ok') await b.notes.resume(); return r; },
  removeNotesPassword: (_w, current) => b.notes.vault.removePassword(current),
  logins: (w) => b.passwords.accounts(w),
  fillLogin: (w, id) => b.passwords.fill(w, id),
  suggestLogin: (w) => b.passwords.suggest(w),
  answerLogin: (w, tabId, what) => b.passwords.answer(w, tabId, what),
  passwords: () => b.passwords.list(),
  password: (_w, id) => b.passwords.secret(id),
  checkLeaks: () => b.passwords.checkLeaks((url, options) => net.fetch(url, options)),
  copyPassword: (_w, id) => b.passwords.copy(id),
  savePassword: (_w, entry) => b.passwords.save(entry),
  removePassword: (_w, id) => { if (b.passwords.store.isOpen) b.passwords.store.remove(id); },
  allowPassword: (_w, origin) => { if (b.passwords.store.isOpen) b.passwords.store.allow(origin); },
  newPassword: () => generatePassword(),
  importPasswords: (w) => b.passwords.import(w),
  exportPasswords: (w) => b.passwords.export(w),
  unlock: (_w, password) => b.passwords.store.unlock(str(password)),
  lock: () => b.passwords.lock(),
  setMaster: (_w, next, current) => b.passwords.vault.setPassword(next, current),
  removeMaster: (_w, current) => b.passwords.vault.removePassword(current),

  addSpace: (w, { name, hue, isolated, kind }) => {
    const space = { id: randomUUID().slice(0, 8), name: str(name, 40).trim() || 'World', hue: Number.isFinite(hue) ? hue : null, isolated: !!isolated, ...(b.suite.kinds().includes(kind) && { kind }) };
    b.spaces.push(space);
    b.refreshAll();
    if (!w.isPrivate) w.setSpace(space.id);
  },
  editSpace: (_w, id, { name, hue, kind }) => {
    const s = b.spaces.find((x) => x.id === id);
    if (!s) return;
    if (name !== undefined) s.name = str(name, 40).trim() || s.name;
    if (hue !== undefined) s.hue = Number.isFinite(hue) ? hue : null;
    if (kind !== undefined) { if (b.suite.kinds().includes(kind)) s.kind = kind; else delete s.kind; }
    b.refreshAll();
  },
  removeSpace: async (_w, id) => {
    if (b.spaces.length < 2) return;
    const s = b.spaces.find((x) => x.id === id);
    if (!s) return;
    const home = b.spaces.find((x) => x.id !== id).id;
    for (const w of b.windows) {
      if (w.isPrivate) continue;
      if (w.spaceId === id) w.setSpace(home);
      for (const t of w.inSpace(id)) w.close(t.id);
    }
    b.session.data.spaces = b.spaces.filter((x) => x.id !== id);
    b.watch.forgetSpace(id);
    if (s.isolated) await b.sessions.clear([`persist:space-${id}`]);
    b.refreshAll();
  },
  space: (w, id) => w.setSpace(id),

  history: (_w, text) => b.history.recent(str(text)).map((h) => ({ ...h, icon: b.icon(h.url) })),
  forgetHistory: (_w, url) => b.history.remove(str(url, 100_000)),
  download: (w, id, what) => { const d = b.downloads.list().find((x) => x.id === id); return (what === 'app' || what === 'open') && d?.state === 'completed' && b.suite.open(w, d.path) ? null : b.downloads.act(id, what); },
  usage: () => b.usage(),
  stats: () => { const { total, blocked, https, params, hosts } = b.stats.today(); return { total, blocked, https, params, hosts: Object.entries(hosts).sort((x, y) => y[1] - x[1]).slice(0, 5) }; },

  addTask: (_w, text) => { const { text: t, due } = parseWhen(str(text, 500)); if (t) { b.saved.data.tasks.push({ id: randomUUID(), text: t, due, done: false }); b.savedChanged(); } },
  task: (_w, id, patch) => {
    const { data } = b.saved;
    if (patch === null) data.tasks = data.tasks.filter((t) => t.id !== id);
    else { const t = data.tasks.find((x) => x.id === id); if (t && typeof patch.done === 'boolean') t.done = patch.done; if (t && 'due' in patch) { t.due = Number.isFinite(patch.due) ? patch.due : null; t.told = false; } }
    b.savedChanged();
  },
  clearDone: () => { b.saved.data.tasks = b.saved.data.tasks.filter((t) => !t.done); b.savedChanged(); },
  note: (_w, text) => { b.saved.data.note = str(text, 500_000); b.saved.save(); b.sync.soon(); },
  forgetLater: (_w, id) => { b.saved.data.later = b.saved.data.later.filter((x) => x.id !== id); b.savedChanged(); },
  addBookmark: (_w, { text, title, home }) => {
    const r = b.resolve(str(text));
    if (r?.type !== 'url' || !HTTP.test(r.url)) return false;
    const existing = b.bookmarks.find((x) => x.url === r.url);
    if (existing) existing.home = !!home || existing.home;
    else b.bookmarks.unshift({ id: randomUUID(), url: r.url, title: str(title, 200).trim() || hostOf(r.url).replace(/^www\./, ''), at: Date.now(), home: !!home });
    b.savedChanged();
    b.refreshAll();
    return true;
  },
  bookmark: (_w, id, patch) => {
    if (patch === null) b.saved.data.bookmarks = b.bookmarks.filter((x) => x.id !== id);
    else {
      const x = b.bookmarks.find((y) => y.id === id);
      if (x && typeof patch.home === 'boolean') x.home = patch.home;
      if (x && typeof patch.title === 'string') x.title = str(patch.title, 200).trim() || x.title;
      if (x && typeof patch.folder === 'string') { const f = folderName(patch.folder); if (f) x.folder = f; else delete x.folder; }
      if (x && typeof patch.url === 'string') { const r = b.resolve(str(patch.url)); if (r?.type === 'url' && HTTP.test(r.url)) x.url = r.url; else return false; }
    }
    b.savedChanged();
    b.refreshAll();
  },
  sync: () => b.sync.status(),
  startSync: (_w, o) => b.sync.setUp({ ...o }),
  stopSync: (_w, everywhere) => b.sync.stop(everywhere === true).then(() => '', () => 'Couldn’t reach the shared file, so the other devices weren’t told. Try again when you’re online.'),
  syncNow: () => b.sync.now(),
  syncInvite: () => (b.sync.isOn ? b.sync.invite() : null),
  nameDevice: (_w, name) => { b.sync.store.data.name = str(name, 60).trim(); b.sync.store.save(); b.sync.soon(500); b.sync.tell(); },
  forgetDevice: (_w, id) => b.sync.forget(str(id)).catch(() => {}),
  syncFolder: async (w) => { const r = await dialog.showOpenDialog(w.win, { title: say('Choose a folder your devices share'), properties: ['openDirectory', 'createDirectory'] }); return r.filePaths[0] ?? null; },
  profiles: () => b.profiles.list(),
  addProfile: (_w, p) => { const id = b.profiles.add(p ?? {}, p?.settings ? b.settings.store.data : {}); if (id) { b.profiles.open(id); b.nameProfile(); } return id; },
  editProfile: (_w, id, patch) => { const ok = b.profiles.edit(id, patch ?? {}); b.nameProfile(); return ok; },
  openProfile: (_w, id) => b.profiles.open(id),
  removeProfile: async (_w, id) => { const r = await b.profiles.remove(id); b.nameProfile(); return r; },

  appDetails: (w) => { const t = w.current; return !w.plain || t.page || !HTTP.test(t.url) ? null : b.webapps.details(t, w); },
  installApp: (_w, o) => { const id = b.webapps.install(o ?? {}); if (id) b.webapps.open(id); return id; },
  openApp: (_w, id) => b.webapps.open(id),
  removeApp: (_w, id) => b.webapps.remove(id),
  appShortcut: (_w, id, on) => { if (on) return b.webapps.addShortcut(id); const it = b.webapps.get(id); if (it) b.webapps.dropShortcut(it); return true; },

  browsers: () => findBrowsers().map(({ id, name, profile, kind }) => ({ id, name, profile, kind })),
  importFrom: async (_w, id, want) => {
    const source = findBrowsers().find((x) => x.id === id);
    return source ? b.bring(await readBrowser(source, Array.isArray(want) ? want : [])) : null;
  },
  importFiles: async (w) => {
    const r = await dialog.showOpenDialog(w.win, { filters: [{ name: say('Browser exports'), extensions: ['html', 'htm', 'csv', 'json', 'zip', 'md'] }], properties: ['openFile', 'multiSelections'] });
    if (r.canceled) return null;
    const data = merge(r.filePaths.map((f) => { try { return readFile(f); } catch { return null; } }));
    return b.bring(data ?? { problems: ['Nothing in that file could be read. Choose bookmarks (HTML), passwords (CSV) or Safari’s export (ZIP).'] });
  },
  exportBookmarks: async (w) => {
    const r = await dialog.showSaveDialog(w.win, { defaultPath: 'bookmarks.html' });
    if (!r.canceled) fs.writeFileSync(r.filePath, toBookmarksHtml(b.bookmarks));
  },

  minimize: (w) => w.win.minimize(),
  maximize: (w) => (w.win.isMaximized() ? w.win.unmaximize() : w.win.maximize()),
  closeWindow: (w) => w.win.close(),
});

// ── Startup ─────────────────────────────────────────────────────────────

if (!app.requestSingleInstanceLock()) app.quit();
else {
  // Read before Chromium starts its GPU process and its component updater.
  let raw = {};
  try { raw = JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'yggdrasil', 'settings.json'), 'utf8')) ?? {}; } catch { /* first launch */ }
  if (raw['efficiency.gpu'] === false) app.disableHardwareAcceleration();
  Drm.prepare(raw['media.drm'] === true);
  aiAtStart = raw['ai.show'] === true;
  app.commandLine.appendSwitch('disable-features', [...OFF, ...(aiAtStart ? [] : AI)].join());
  if (!aiAtStart) app.commandLine.appendSwitch('disable-blink-features', AI.join());

  let browser;
  // Containers running as root can't use Chromium's sandbox and must opt out explicitly.
  if (!app.commandLine.hasSwitch('no-sandbox')) app.enableSandbox();

  app.whenReady().then(() => {
    browser = new Browser();
    const methods = api(browser);
    const owner = (e) => [...browser.windows].find((w) => w.ui.webContents === e.sender && e.senderFrame?.url.startsWith('ygg://ui/'));

    ipcMain.handle('ui', (e, method, args) => {
      const w = owner(e);
      if (!w || !Object.hasOwn(methods, method)) throw new Error('Not allowed');
      return methods[method](w, ...args);
    });

    // Page frames. Every argument here is untrusted; the frame's real address comes from Chromium.
    const frameUrls = (e) => {
      const url = e.senderFrame?.url ?? '';
      return { url, top: e.senderFrame?.top?.url || url };
    };
    const bootFor = async (e, claimed) => {
      const { tabsByContents, shields, settings, sites } = browser;
      const tab = tabsByContents.get(e.sender.id);
      if (!tab && !browser.stay.hostOfContents(e.sender)) return null;
      // The frame may not have committed yet, so take its word for its own address. It only affects that frame.
      const url = str(claimed, 100_000);
      const top = e.senderFrame === e.sender.mainFrame ? url : frameUrls(e).top;
      if (!HTTP.test(top)) return null;
      const on = shields.activeFor(top);
      if (on) await shields.ready; // First launch only. Blocks this page's renderer, not the browser.
      return {
        harden: { seed: on && settings.get('shields.fingerprint') ? shields.noiseSeed(top) : null, gpc: settings.get('privacy.gpc') },
        drm: !browser.drm.on,
        ...(on ? shields.cosmetics(url, null) : null), css: url === top ? sites.get(top).css : undefined, cosmetic: on, swipe: (mac || !!process.env.YGG_SWIPE) && url === top && !!tab && settings.get('tabs.swipe'), standalone: !!tab?.win.webapp, speech: url === top && !!tab && settings.get('speech.sites'), phones: !!tab && browser.passkeys.on, notes: sites.get(top).permissions?.notifications === true,
      };
    };
    ipcMain.on('page:boot', (e, claimed) => {
      bootFor(e, claimed).catch((err) => { console.error(err); return null; }).then((reply) => { e.returnValue = reply; });
    });
    ipcMain.handle('page:features', (e, claimed, dom) => {
      const { url, top } = frameUrls(e);
      if (!browser.tabsByContents.has(e.sender.id) || !browser.shields.activeFor(top)) return '';
      const list = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string').slice(0, 5000) : []);
      return browser.shields.cosmetics(url || str(claimed), { classes: list(dom?.classes), ids: list(dom?.ids), hrefs: list(dom?.hrefs) })?.styles ?? '';
    });
    ipcMain.on('page:note-clicked', (e) => {
      const o = browser.tabsByContents.get(e.sender.id);
      const kept = browser.stay.list.find((s) => s.host === browser.stay.hostOfContents(e.sender));
      if (kept) browser.stay.reveal(kept);
      else if (o) { if (o.win.win.isMinimized()) o.win.win.restore(); o.win.win.show(); o.win.win.focus(); o.win.activate(o.tab.id); }
    });
    // The browser's own helper pages: the studio, and captions.
    ipcMain.on('helper', (e, name, data) => {
      if (!e.senderFrame?.url.startsWith('ygg://ui/')) return;
      if (browser.studio.owns(e.sender)) { browser.studio.message(name, data); return; }
      const w = browser.speech.captionsOf(e.sender);
      if (!w) return;
      if (name === 'ready') browser.speech.draw(w);
      if (name === 'captions-off') { browser.speech.captionsOff(w); w.focusContent(); }
      if (name === 'captions-place') browser.setSetting('speech.place', browser.settings.get('speech.place') === 'top' ? 'bottom' : 'top');
    });
    ipcMain.handle('page:push', (e, scope, m) => {
      const owner = browser.tabsByContents.get(e.sender.id);
      const at = e.senderFrame === e.sender.mainFrame && URL.canParse(scope) ? new URL(scope) : null;
      if (!owner || !browser.push.on || !at || at.origin !== e.senderFrame.origin || !m) return null;
      return browser.push.page({ partition: owner.win.partition(owner.tab), scope: at.href, owner }, m);
    });
    ipcMain.handle('page:passkey', (e, kind, o) => {
      const owner = browser.tabsByContents.get(e.sender.id);
      if (!owner || !e.senderFrame || !o || typeof o !== 'object') return { native: true };
      return browser.passkeys.start(owner, e.senderFrame, kind, o).catch((err) => { console.warn('Passkey:', err.message); return { native: true }; });
    });
    ipcMain.on('page:passkey-stop', (e) => { if (browser.passkeys.now?.tab.view?.webContents === e.sender) browser.passkeys.stop(); });
    ipcMain.on('page:speech', (e, m) => {
      const o = browser.tabsByContents.get(e.sender.id);
      if (!o || e.senderFrame !== e.sender.mainFrame || !Number.isInteger(m?.id)) return; // Embedded pages can't listen in the site's name.
      if (m.do === 'start') browser.speech.site(o, e.sender, { id: m.id, lang: str(m.lang, 40), continuous: !!m.continuous, interim: !!m.interim }).catch(console.error);
      else browser.speech.siteStop(e.sender, m.id, m.do === 'abort');
    });
    ipcMain.on('page:dirty', (e) => { const o = browser.tabsByContents.get(e.sender.id); if (o) o.tab.dirty = true; });

    ipcMain.on('page:swipe', (e, way) => {
      const o = browser.tabsByContents.get(e.sender.id);
      if (!o || e.senderFrame !== e.sender.mainFrame || o.win.active !== o.tab.id || !browser.settings.get('tabs.swipe')) return;
      if (way === 'back') o.win.back(); else if (way === 'forward') o.win.forward();
    });

    ipcMain.on('page:manifest', (e, href) => {
      const o = browser.tabsByContents.get(e.sender.id);
      if (!o || e.senderFrame !== e.sender.mainFrame || !HTTP.test(href) || str(href).length > 2000 || !/^(https:|http:\/\/(localhost|127\.0\.0\.1)[:/])/.test(o.tab.url)) return;
      o.tab.manifest = href;
      o.win.changed();
    });
    ipcMain.on('page:drm', (e) => { const o = browser.tabsByContents.get(e.sender.id); if (o) browser.wantsDrm(o.tab, o.win); });
    ipcMain.on('page:form', (e, form) => { browser.passwords.formChanged(e, form).catch(console.error); });
    ipcMain.on('page:fields', (e, m) => browser.forms.found(e, m ?? {}));
    ipcMain.on('page:fields-sent', (e, m) => { browser.forms.sent(e, m ?? {}).catch(console.error); });
    ipcMain.on('page:login', (e, login) => browser.passwords.submitted(e, login));

    browser.start();
    if (process.env.YGG_TEST) Object.assign(globalThis, { yggBrowser: browser, yggApi: methods });
  });

  app.on('second-instance', (_e, argv) => {
    const w = openLinks(browser, argv.slice(1));
    if (!w) return;
    if (w.win.isMinimized()) w.win.restore();
    w.win.focus();
  });
  app.on('open-file', (e, file) => { e.preventDefault(); openLinks(browser, [file]); });
  app.on('open-url', (e, url) => { e.preventDefault(); openLinks(browser, [url]); });
  app.on('activate', () => { if (browser?.started && !browser.windows.size) browser.normalWindow(); });
  app.on('window-all-closed', () => { if (browser?.stay.needed) browser.stay.check(); else if (!mac) app.quit(); });
  app.on('web-contents-created', (_e, wc) => wc.on('will-attach-webview', (ev) => ev.preventDefault()));
  // Routers and test servers on this network sign for themselves. Only those can be let through, one certificate at a time, until quit.
  app.on('certificate-error', (e, wc, url, _err, cert, done) => {
    e.preventDefault();
    const host = hostOf(url);
    const tab = browser?.tabFor(wc)?.tab;
    if (tab) tab.badCert = isLocalHost(host) ? { host, print: cert.fingerprint } : null;
    done(isLocalHost(host) && !!browser?.sessions.certificates.has(`${host} ${cert.fingerprint}`));
  });
  // A site that wants proof of who you are from a certificate on this computer. Never sent without asking.
  app.on('select-client-certificate', (e, wc, url, list, reply) => {
    e.preventDefault();
    const owner = wc && browser?.tabFor(wc);
    if (!owner || !list.length) { reply(); return; }
    const some = list.slice(0, 8);
    dialog.showMessageBox(owner.win.win, { type: 'question', message: say(`${hostOf(url)} asks for a certificate`), detail: say('It would tell the site who you are.'), buttons: [...some.map((c) => `${c.subjectName} (${c.issuerName})`), say('Don’t send one')], defaultId: some.length, cancelId: some.length })
      .then(({ response }) => reply(some[response])).catch(() => reply());
  });

  // Electron would put a box about it over everything, and hold every window until it's answered. One thing that went wrong mustn't stop the rest.
  process.on('uncaughtException', (err) => console.error('Went wrong in the main process:', err));

  let done = false;
  // A site, or the way to it, that asks for a name and password itself: routers, printers, company proxies.
  app.on('login', (e, wc, details, auth, reply) => {
    const owner = wc && browser?.tabFor(wc);
    if (!owner || !(auth.isProxy || !isThirdParty(details.url, owner.tab.going ?? owner.tab.url))) return;
    e.preventDefault();
    const host = auth.isProxy ? `${auth.host}:${auth.port}` : hostOf(details.url);
    const open = !auth.isProxy && details.url.startsWith('http:') && !isLocalHost(hostOf(details.url));
    owner.win.ask({ tab: owner.tab, what: 'login', host, target: details.url, once: true, form: true, yes: 'Sign in', no: 'Cancel',
      text: auth.isProxy ? 'is a proxy on this network, and asks for a name and password.' : `asks for a name and password.${open ? ' This connection isn’t encrypted, so others on the network could read them.' : ''}`,
      reply: (yes, _remember, typed) => (yes ? reply(String(typed?.user ?? ''), String(typed?.password ?? '')) : reply()) });
  });
  app.on('before-quit', () => { if (browser) { browser.quitting = true; browser.seeOut(); } });
  app.on('before-quit', () => { if (browser && !browser.keepSession) { browser.saveSession(true); browser.keepSession = true; } });
  app.on('will-quit', (e) => {
    if (done || !browser) return;
    e.preventDefault();
    done = true;
    // Asking again before Electron has finished being told no is ignored, and after a signal to quit that left it running for good.
    browser.finish().finally(() => { setTimeout(() => app.quit(), 0); setTimeout(() => browser.end(), 3000); });
  });
}
