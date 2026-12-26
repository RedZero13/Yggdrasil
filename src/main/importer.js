import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { parseArcExport, parseArcSidebar } from '../shared/arc.js';
import { parsePasswords } from '../shared/csv.js';
import { parseBookmarksHtml } from '../shared/bookmarks.js';
import { unzip } from './crx.js';
import { chromiumKeys, openChromium, firefoxLogins } from './logins.js';

const run = promisify(execFile);
const HISTORY = 20_000;
const BIG = 300e6;

/** Chromium browsers: id, name, folder on a Mac, on Linux, on Windows (L is local app data, R roaming), and their name in the keychain. */
const CHROMIUM = [
  ['chrome', 'Google Chrome', 'Google/Chrome', 'google-chrome', 'L/Google/Chrome/User Data', 'Chrome'],
  ['brave', 'Brave', 'BraveSoftware/Brave-Browser', 'BraveSoftware/Brave-Browser', 'L/BraveSoftware/Brave-Browser/User Data', 'Brave'],
  ['opera', 'Opera', 'com.operasoftware.Opera', 'opera', 'R/Opera Software/Opera Stable', 'Opera'],
  ['operagx', 'Opera GX', 'com.operasoftware.OperaGX', null, 'R/Opera Software/Opera GX Stable', 'Opera'],
  ['edge', 'Microsoft Edge', 'Microsoft Edge', 'microsoft-edge', 'L/Microsoft/Edge/User Data', 'Microsoft Edge'],
  ['vivaldi', 'Vivaldi', 'Vivaldi', 'vivaldi', 'L/Vivaldi/User Data', 'Vivaldi'],
  ['arc', 'Arc', 'Arc/User Data', null, 'L/Packages/TheBrowserCompany.Arc_ttt1ap7aakyb4/LocalCache/Local/Arc/User Data', 'Arc'],
  ['chromium', 'Chromium', 'Chromium', 'chromium', 'L/Chromium/User Data', 'Chromium'],
];
const FIREFOX = [
  ['firefox', 'Firefox', 'Firefox', ['.mozilla/firefox', '.config/mozilla/firefox', 'snap/firefox/common/.mozilla/firefox'], 'R/Mozilla/Firefox'],
  ['zen', 'Zen', 'zen', ['.zen'], 'R/zen'],
  ['librewolf', 'LibreWolf', 'librewolf', ['.librewolf'], 'R/librewolf'],
];

const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
const has = (file) => fs.existsSync(file);
const web = (url) => /^https?:\/\//i.test(url ?? '');

function place(home, platform, onMac, onLinux, onWindows) {
  if (platform === 'darwin') return onMac && [path.join(home, 'Library/Application Support', onMac)];
  if (platform !== 'win32') return onLinux && [onLinux].flat().map((p) => path.join(home, p));
  const [root, ...rest] = (onWindows ?? '').split('/');
  return onWindows && [path.join((root === 'L' ? process.env.LOCALAPPDATA : process.env.APPDATA) ?? home, ...rest)];
}

/** The browsers on this computer and their profiles, without opening anything private. */
export function findBrowsers(home = os.homedir(), platform = process.platform) {
  const out = [];
  for (const [id, name, onMac, onLinux, onWindows, keychain] of CHROMIUM) {
    for (const root of place(home, platform, onMac, onLinux && `.config/${onLinux}`, onWindows) || []) {
      const names = readJson(path.join(root, 'Local State'))?.profile?.info_cache ?? {};
      for (const dir of new Set([...Object.keys(names), 'Default', '.'])) {
        const folder = path.join(root, dir);
        if (path.relative(root, folder).startsWith('..') || !(has(path.join(folder, 'Bookmarks')) || has(path.join(folder, 'History')))) continue;
        out.push({ id: `${id}:${dir}`, kind: 'chromium', browser: id, name, profile: String(names[dir]?.name ?? ''), dir: folder, keychain });
      }
    }
  }
  for (const [id, name, onMac, onLinux, onWindows] of FIREFOX) {
    for (const root of place(home, platform, onMac, onLinux, onWindows) || []) {
      let ini;
      try { ini = fs.readFileSync(path.join(root, 'profiles.ini'), 'utf8'); } catch { continue; }
      for (const part of ini.split(/^\[Profile\d+\]/m).slice(1)) {
        const get = (k) => part.split(/^\[/m)[0].match(new RegExp(`^${k}=(.*)$`, 'm'))?.[1].trim();
        const folder = get('IsRelative') === '0' ? get('Path') : path.join(root, get('Path') ?? '');
        if (folder && has(path.join(folder, 'places.sqlite'))) out.push({ id: `${id}:${path.basename(folder)}`, kind: 'firefox', browser: id, name, profile: get('Name') ?? '', dir: folder });
      }
    }
  }
  // Only worth naming a profile when there's a choice.
  for (const x of out) if (out.filter((y) => y.browser === x.browser).length < 2) x.profile = '';
  return out;
}

/** Runs `fn` on a private copy of a database, since the browser that owns it may have it locked. The copy is deleted. */
async function withCopy(file, fn) {
  if (!has(file)) return [];
  if (fs.statSync(file).size > BIG) throw new Error('is too large to read');
  const { DatabaseSync } = await import('node:sqlite'); // Loaded late: nothing else needs it.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ygg-import-')); // Readable only by this user.
  try {
    const copy = path.join(dir, 'copy');
    fs.copyFileSync(file, copy);
    if (has(`${file}-wal`)) fs.copyFileSync(`${file}-wal`, `${copy}-wal`);
    const db = new DatabaseSync(copy);
    try { return fn((sql, ...args) => db.prepare(sql).all(...args)); } finally { db.close(); }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

// ── Chromium ──

const since1601 = (t) => Math.max(0, Number(t) / 1000 - 11_644_473_600_000);
const BIGINT = 'CAST(%s AS TEXT)'; // These times are past what a JavaScript number holds exactly.

function chromiumBookmarks(dir) {
  const { roots } = readJson(path.join(dir, 'Bookmarks')) ?? {};
  const out = [];
  const walk = (node, folder) => {
    if (node.type === 'url') { if (web(node.url)) out.push({ url: node.url, title: node.name || node.url, folder, at: since1601(node.date_added ?? 0) }); return; }
    for (const c of node.children ?? []) walk(c, c.type === 'folder' ? [folder, c.name].filter(Boolean).join(' / ') : folder);
  };
  // The bar's own bookmarks go in no folder, as they're the ones used most.
  for (const [key, node] of Object.entries(roots ?? {})) if (node?.children) walk(node, key === 'bookmark_bar' ? '' : node.name ?? '');
  return out;
}

/** Arc's spaces are kept beside its profiles, and belong to all of them. */
const arcSpaces = (dir) => parseArcSidebar(readJson(path.join(dir, '../../StorableSidebar.json'))) ?? [];

const chromiumHistory = (dir) => withCopy(path.join(dir, 'History'), (all) => all(`SELECT url, title, visit_count AS n, ${BIGINT.replace('%s', 'last_visit_time')} AS at FROM urls WHERE hidden = 0 AND url LIKE 'http%' ORDER BY last_visit_time DESC LIMIT ${HISTORY}`)
  .map((r) => ({ url: r.url, title: r.title, n: r.n, at: since1601(r.at) })));

async function secret(source, platform) {
  const service = `${source.keychain} Safe Storage`;
  // macOS itself asks the user before it hands this over.
  if (platform === 'darwin') return (await run('/usr/bin/security', ['find-generic-password', '-w', '-s', service], { timeout: 120_000 })).stdout.trim();
  return run('secret-tool', ['lookup', 'application', source.browser], { timeout: 60_000 }).then((r) => r.stdout.trim(), () => '');
}

async function chromiumPasswords(source, { platform = process.platform, ask = secret } = {}) {
  // Windows ties these to the browser that saved them. We don't try to get round that.
  if (platform === 'win32') throw new Error(`${source.name} doesn’t let other apps read its passwords on Windows. Export them from its password settings, then choose the file below.`);
  const rows = await withCopy(path.join(source.dir, 'Login Data'), (all) => all('SELECT origin_url AS url, username_value AS user, password_value AS box FROM logins WHERE blacklisted_by_user = 0'));
  if (!rows.length) return { items: [], failed: 0 };
  let word;
  try { word = await ask(source, platform); } catch { throw new Error(`Passwords weren’t imported, because access to ${source.name}’s key in your keychain wasn’t allowed.`); }
  const keys = chromiumKeys(word, platform);
  const items = [];
  let failed = 0;
  for (const { url, user, box } of rows) {
    if (!web(url)) continue; // Apps and sign-in dialogs.
    const pass = openChromium(Buffer.from(box), keys);
    if (pass) items.push({ url, user, pass }); else failed++;
  }
  return { items, failed };
}

/** Extensions from the Chrome Web Store that were turned on. */
function chromiumExtensions(dir) {
  const found = new Map();
  for (const file of ['Preferences', 'Secure Preferences']) {
    for (const [id, x] of Object.entries(readJson(path.join(dir, file))?.extensions?.settings ?? {})) {
      const on = x.state === undefined ? !x.disable_reasons?.length : x.state === 1;
      if (!/^[a-p]{32}$/.test(id) || !x.from_webstore || x.was_installed_by_default || !on) continue;
      const version = x.path && !path.isAbsolute(x.path) && !x.path.includes('..') ? x.path : null;
      const manifest = x.manifest ?? (version && readJson(path.join(dir, 'Extensions', version, 'manifest.json')));
      const key = manifest?.name?.match(/^__MSG_(\w+)__$/)?.[1];
      const words = key && version && readJson(path.join(dir, 'Extensions', version, '_locales', manifest.default_locale ?? 'en', 'messages.json'));
      const name = key ? Object.entries(words || {}).find(([k]) => k.toLowerCase() === key.toLowerCase())?.[1]?.message : manifest?.name;
      if (name && !manifest.theme) found.set(id, String(name).slice(0, 80));
    }
  }
  return [...found].map(([id, name]) => ({ id, name }));
}

// ── Firefox ──

const TAGS = 4;
const ROOTS = { menu________: 'Bookmarks menu', toolbar_____: '', unfiled_____: 'Other bookmarks', mobile______: 'Mobile bookmarks' };
const firefoxBookmarks = (dir) => withCopy(path.join(dir, 'places.sqlite'), (all) => {
  const rows = all(`SELECT b.id, b.type, b.parent, b.title, b.guid, ${BIGINT.replace('%s', 'b.dateAdded')} AS at, p.url FROM moz_bookmarks b LEFT JOIN moz_places p ON p.id = b.fk ORDER BY b.parent, b.position`);
  const byId = new Map(rows.map((r) => [r.id, r]));
  const folder = (id, depth = 0) => {
    const f = byId.get(id);
    if (!f || depth > 50 || f.guid in ROOTS) return ROOTS[f?.guid] ?? '';
    return [folder(f.parent, depth + 1), f.title].filter(Boolean).join(' / ');
  };
  const tagged = (r) => byId.get(byId.get(r.parent)?.parent)?.id === TAGS || byId.get(r.parent)?.guid === 'tags________';
  return rows.filter((r) => r.type === 1 && web(r.url) && !tagged(r)).map((r) => ({ url: r.url, title: r.title || r.url, folder: folder(r.parent), at: Number(r.at) / 1000 }));
});
const firefoxHistory = (dir) => withCopy(path.join(dir, 'places.sqlite'), (all) => all(`SELECT url, title, visit_count AS n, ${BIGINT.replace('%s', 'last_visit_date')} AS at FROM moz_places WHERE visit_count > 0 AND hidden = 0 AND url LIKE 'http%' ORDER BY last_visit_date DESC LIMIT ${HISTORY}`)
  .map((r) => ({ url: r.url, title: r.title ?? '', n: r.n, at: Number(r.at) / 1000 })));

async function firefoxPasswords(source) {
  const logins = readJson(path.join(source.dir, 'logins.json'))?.logins ?? [];
  if (!logins.length) return { items: [], failed: 0 };
  const keys = await withCopy(path.join(source.dir, 'key4.db'), (all) => ({ meta: all("SELECT item1, item2 FROM metaData WHERE id = 'password'")[0], sealed: all('SELECT a11, a102 FROM nssPrivate') }));
  return firefoxLogins(logins, keys);
}

/** Reads the chosen kinds of data. Each kind fails by itself, with a reason. */
export async function readBrowser(source, want, options) {
  const out = { problems: [] };
  const fox = source.kind === 'firefox';
  const jobs = {
    bookmarks: () => (fox ? firefoxBookmarks(source.dir) : [...chromiumBookmarks(source.dir), ...(source.browser === 'arc' ? arcSpaces(source.dir) : [])]),
    history: () => (fox ? firefoxHistory : chromiumHistory)(source.dir),
    passwords: () => (fox ? firefoxPasswords : chromiumPasswords)(source, options),
    extensions: () => (fox ? [] : chromiumExtensions(source.dir)),
  };
  for (const [kind, read] of Object.entries(jobs)) {
    if (!want.includes(kind)) continue;
    try { out[kind] = await read(); } catch (err) { out.problems.push(/[.]$/.test(err.message) ? err.message : `${source.name}’s ${kind} couldn’t be read. ${err.message}`); }
  }
  if (out.passwords) {
    const { items, failed } = out.passwords;
    out.passwords = items;
    if (failed) out.problems.push(`${failed} ${failed === 1 ? 'password' : 'passwords'} couldn’t be read. Export them from ${source.name} and choose the file below.`);
  }
  return out;
}

// ── Files ──

/** Safari's history file. Apple describes it under “Importing data exported from Safari”. */
function parseHistory(json) {
  const list = Array.isArray(json?.history) ? json.history : null;
  return list?.filter((x) => web(x.url) && !x.latest_visit_was_load_failure).map((x) => ({ url: x.url, title: String(x.title ?? ''), n: Number(x.visits_count) || 1, at: Number(x.time_usec ?? 0) / 1000 })) ?? null;
}

/** Works out what a file is from what's in it. Safari's export is a zip of the others. */
export function readFile(file) {
  if (fs.statSync(file).size > BIG) return null;
  const bytes = fs.readFileSync(file);
  if (bytes.readUInt32BE?.(0) === 0x504b0304) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ygg-import-'));
    try {
      unzip(bytes, dir);
      const all = fs.readdirSync(dir, { recursive: true }).map((f) => path.join(dir, f)).filter((f) => /\.(html?|csv|json)$/i.test(f) && fs.statSync(f).isFile());
      return merge(all.map(readFile));
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }
  const text = bytes.toString('utf8');
  if (/"payment_cards"/.test(text.slice(0, 2000))) return null; // Safari exports these too. There's nowhere safe to keep them.
  if (/^\s*[[{]/.test(text)) {
    let json;
    try { json = JSON.parse(text); } catch { return null; }
    const arc = parseArcSidebar(json);
    if (arc) return { bookmarks: arc };
    const history = parseHistory(json);
    return history && { history };
  }
  if (/<DT>|NETSCAPE-Bookmark/i.test(text)) return { bookmarks: parseBookmarksHtml(text) };
  const arc = /\.md$/i.test(file) && parseArcExport(text);
  if (arc) return { bookmarks: arc };
  const passwords = parsePasswords(text);
  return passwords && { passwords };
}
export function merge(parts) {
  const known = parts.filter(Boolean);
  if (!known.length) return null;
  const out = {};
  for (const p of known) for (const [k, v] of Object.entries(p)) (out[k] ??= []).push(...v);
  return out;
}
