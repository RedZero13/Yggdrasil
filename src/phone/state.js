// Everything the phone app remembers, and what can be done with it. Kept in the app's own folder, one file per kind.
import { ENGINES, parseCustomEngines, parseInput, hostOf, siteOf, TRACKING_NAMES } from '/shared/url.js';
import { DEFAULTS, isValid } from '/shared/settings.js';
import { History } from '/shared/history.js';
import { ask, tell, on, fromBase64, toBase64 } from './native.js';
import { Syncer, web } from '/shared/syncer.js';

export const boot = await ask('boot');
const hears = new Set();
/** Redraws whatever is on screen, once, after something changed. */
export const onChange = (then) => { hears.add(then); return () => hears.delete(then); };
let due = false;
export function changed() { if (due) return; due = true; queueMicrotask(() => { due = false; for (const then of [...hears]) then(); }); }

const files = [];
export function file(name, empty) {
  let data = empty;
  try { data = { ...empty, ...JSON.parse(boot.kept[name] ?? '{}') }; } catch { /* damaged; start again */ }
  let timer = 0;
  const f = {
    data,
    save() { timer ||= setTimeout(f.flush, 700); },
    flush() { if (!timer) return; clearTimeout(timer); timer = 0; tell('save', { name, text: JSON.stringify(f.data) }); },
  };
  files.push(f);
  return f;
}
// Android may stop the app at any moment once it's out of sight.
on('away', () => { for (const f of files) f.flush(); });

export const saved = file('saved', { bookmarks: [], later: [], tasks: [], note: '' });
const settingsFile = file('settings', {});
export const history = new History(file('history', {}));
export const tabsFile = file('tabs', { tabs: [], current: '' });
export const sites = file('sites', { off: [], icons: {}, desktop: [] });

export const settings = {
  store: settingsFile,
  get: (k) => settingsFile.data[k] ?? DEFAULTS[k],
  set(k, v) { if (!isValid(k, v)) return; settingsFile.data[k] = v; settingsFile.save(); apply(); sync.soon(); changed(); },
  all: () => ({ ...DEFAULTS, ...settingsFile.data }),
};
/** Settings that only a phone has. */
export const own = file('own', { safe: true, darken: false, zoom: 100, welcomed: false });
export function setOwn(k, v) { own.data[k] = v; own.save(); apply(); changed(); }

/** Tells the app's own code what it needs to know while pages load. */
export function apply() {
  tell('wishes', {
    shields: settings.get('shields.enabled'), off: sites.data.off, groups: [...['ads', 'trackers', 'annoyances'].filter((g) => settings.get(`shields.${g}`)), ...(settings.get('ai.show') ? [] : ['ai'])],
    https: settings.get('shields.https'), tracking: settings.get('shields.params') ? TRACKING_NAMES : '', theme: settings.get('look.theme'), safe: own.data.safe, danger: settings.get('shields.danger'), darken: own.data.darken, zoom: own.data.zoom,
  });
}

// ── Addresses ──

export const engines = () => [...ENGINES, ...parseCustomEngines(settings.get('search.custom'))];
export const engine = () => engines().find((e) => e.id === settings.get('search.engine')) ?? ENGINES[0];
export const resolve = (text) => parseInput(text, { engines: engines(), engineId: engine().id });
/** One of the app's own pages, which mean nothing outside it. */
export const isOurs = (url) => /^https:\/\/[\w.]+\.yggdrasil\.invalid(\/|$)/.test(url ?? '');
export const iconFor = (url) => sites.data.icons[hostOf(url)] ?? null;
export function keepIcon(host, icon) {
  const { icons } = sites.data;
  if (!host || icons[host] === icon) return;
  delete icons[host];
  icons[host] = icon;
  const names = Object.keys(icons);
  for (const old of names.slice(0, Math.max(0, names.length - 400))) delete icons[old];
  sites.save();
}
export const shieldsOff = (url) => !settings.get('shields.enabled') || sites.data.off.includes(siteOf(url));
export function setShields(url, up) {
  const site = siteOf(url);
  sites.data.off = sites.data.off.filter((s) => s !== site);
  if (!up) sites.data.off.push(site);
  sites.save(); apply(); changed();
}

// ── Things kept ──

export function keep() { saved.save(); sync.soon(); changed(); }
export const isMarked = (url) => saved.data.bookmarks.some((b) => b.url === url);
export function mark(url, title, home) {
  const old = saved.data.bookmarks.find((b) => b.url === url);
  if (old && home === undefined) saved.data.bookmarks = saved.data.bookmarks.filter((b) => b !== old);
  else if (old) old.home = home;
  else saved.data.bookmarks.unshift({ id: crypto.randomUUID(), url, title: (title || url).slice(0, 200), at: Date.now(), home: !!home });
  keep();
}
export function putOff(url, title) { saved.data.later = [{ id: crypto.randomUUID(), url, title: title || url, at: Date.now() }, ...saved.data.later.filter((x) => x.url !== url)]; keep(); }

// ── Sync ── The same code as on computers. Only where the code is locked away, and what sends the file, are the phone's own.

/** Requests go through the app, because a page may not ask a computer on the home network for anything. */
async function send(url, { method, headers, body }) {
  const r = await ask('http', { url, method, headers, ...(body && { body: toBase64(body) }) });
  return { status: r.status, ok: r.status >= 200 && r.status < 300, headers: { get: (k) => (k.toLowerCase() === 'etag' ? r.etag || null : null) }, arrayBuffer: async () => fromBase64(r.body).buffer };
}

class PhoneSync extends Syncer {
  type = 'phone';
  system = 'android';
  safe = true;
  get name() { return this.store.data.name || boot.device || 'Phone'; }
  async keep(secret) { this.store.data.locked = await ask('lock', { text: JSON.stringify(secret) }); this.store.save(); }
  async open() {
    const secret = JSON.parse(await ask('unlock', { text: this.store.data.locked }));
    this.keys = await this.keysFor(secret.code);
    this.place = this.placeAt(secret.web, send);
  }
  openTabs() { return tabsFile.data.tabs.filter((t) => !t.private && web(t.url) && !isOurs(t.url)).slice(0, 200).map((t) => ({ url: t.url, title: (t.title ?? '').slice(0, 200) })); }
  status() { return { on: this.isOn, busy: this.busy, problem: this.problem, last: this.store.data.last ?? null, name: this.name, others: this.others, host: this.store.data.place?.host ?? '' }; }
  tell() { changed(); }
}

/** What the apps that come with the finished product add, if they're here: menu, home, suggest, nameOf, answer, shares and takes. */
export const suite = {};
/** How an address is shown: a site's name, or the name of one of our apps. */
export const nameOf = (url) => suite.nameOf?.(url) ?? hostOf(url).replace(/^www\./, '');
export const sync = new PhoneSync({
  saved, settings, history, suite,
  passwords: { here: false }, // The phone's own password manager fills those in.
  savedChanged: () => { saved.save(); changed(); }, refreshAll: changed, broadcast: () => {}, applySettings: () => { apply(); },
}, file('sync', {}));
