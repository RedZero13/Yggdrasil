import { app, nativeImage, shell } from 'electron';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { hostOf } from '../shared/url.js';
import { appFrom, bestIcon, hueOf, inScope } from '../shared/webapps.js';

const LIMIT = 5e6;
const MARK = 'world.terratalesmedia.yggdrasil.webapp.';
const HTTP = /^https?:/;

async function read(ses, url, limit = LIMIT) {
  const res = await ses.fetch(url, { signal: AbortSignal.timeout(10_000), credentials: 'same-origin' });
  if (!res.ok) throw new Error(`Answered ${res.status}`);
  const parts = [];
  let size = 0;
  for await (const part of res.body) { size += part.length; if (size > limit) throw new Error('Too large'); parts.push(part); }
  return Buffer.concat(parts);
}

/** Icon files for macOS and Windows. Both can simply hold PNGs. */
export function icns(pngs) {
  const types = { 128: 'ic07', 256: 'ic08', 512: 'ic09' };
  const parts = Object.entries(pngs).map(([size, png]) => { const head = Buffer.alloc(8); head.write(types[size], 'latin1'); head.writeUInt32BE(png.length + 8, 4); return Buffer.concat([head, png]); });
  const head = Buffer.alloc(8);
  head.write('icns', 'latin1');
  head.writeUInt32BE(8 + parts.reduce((n, p) => n + p.length, 0), 4);
  return Buffer.concat([head, ...parts]);
}
export function ico(png) {
  const head = Buffer.alloc(22);
  head.writeUInt16LE(1, 2); head.writeUInt16LE(1, 4); // One icon. Zero for width and height means 256.
  head.writeUInt16LE(1, 10); head.writeUInt16LE(32, 12); head.writeUInt32LE(png.length, 14); head.writeUInt32LE(22, 18);
  return Buffer.concat([head, png]);
}

/** Sites kept as apps: each opens in a window of its own, with its own icon and place in the system's list of apps. */
export class WebApps {
  constructor(browser, store) {
    this.browser = browser;
    this.store = store; // [{ id, name, url, scope, icon, hue, spaceId, bounds }]
    this.dir = path.join(app.getPath('userData'), 'yggdrasil', 'webapps');
  }

  get(id) { return this.store.data.find((a) => a.id === id); }
  at(url) { return this.store.data.find((a) => inScope(url, a.scope)); }
  list() { return this.store.data.map(({ id, name, url, icon }) => ({ id, name, url, icon, host: hostOf(url), shortcut: fs.existsSync(this.shortcutPath(this.get(id))) })); }
  changed() { this.store.save(); this.browser.broadcast('webapps', this.list()); this.browser.refreshAll(); }

  /** What installing the page in a tab would give. A site without a manifest still can be, under its title. */
  async details(tab, win) {
    const page = tab.url;
    const known = this.at(page);
    if (known) return { known: known.id, name: known.name };
    let manifest = null;
    if (tab.manifest) { try { manifest = JSON.parse((await read(tab.view.webContents.session, tab.manifest)).toString('utf8')); } catch { /* Made from the page instead. */ } }
    const found = appFrom(manifest, tab.manifest, { url: page, title: tab.title });
    let picture = null;
    for (const src of bestIcon(found.icons)) {
      try { const im = nativeImage.createFromBuffer(await read(tab.view.webContents.session, src)); if (!im.isEmpty()) { picture = im; break; } } catch { /* Try the next. */ }
    }
    picture ??= this.browser.icon(page) ? nativeImage.createFromDataURL(this.browser.icon(page)) : null;
    const icon = picture && !picture.isEmpty() ? picture.resize({ width: Math.min(256, picture.getSize().width), quality: 'best' }).toDataURL() : null;
    this.pending = { name: found.name, url: found.url, scope: found.scope, hue: hueOf(found.theme), icon, spaceId: win.spaceId };
    return { name: found.name, host: hostOf(found.url), icon, installable: found.installable };
  }

  install({ name, shortcut }) {
    const { pending } = this;
    if (!pending) return null;
    this.pending = null;
    const it = { id: randomBytes(4).toString('hex'), ...pending, name: String(name ?? '').replace(/\p{Cc}/gu, '').trim().slice(0, 60) || pending.name };
    this.store.data.push(it);
    if (shortcut) this.addShortcut(it.id);
    this.changed();
    return it.id;
  }

  open(id, url) {
    const it = this.get(id);
    if (!it) return false;
    let w = [...this.browser.windows].find((x) => x.webapp?.id === id);
    if (w) { if (w.win.isMinimized()) w.win.restore(); w.win.show(); w.win.focus(); } else w = this.browser.newWindow({ webapp: it });
    if (url && HTTP.test(url) && inScope(url, it.scope)) w.load(w.current, url);
    return true;
  }

  remove(id) {
    const it = this.get(id);
    if (!it) return;
    for (const w of this.browser.windows) if (w.webapp?.id === id) w.win.close();
    this.dropShortcut(it);
    this.store.data = this.store.data.filter((a) => a !== it);
    this.changed();
  }

  // ── In the system's list of apps ──

  shortcutPath(it) {
    const safe = it.name.replace(/[/\\:*?"<>|]/g, ' ').replace(/^\.+/, '').replace(/[. ]+$/, '').trim() || 'Web app';
    const home = process.env.YGG_TEST_HOME ?? os.homedir();
    if (process.platform === 'darwin') return path.join(home, 'Applications', 'Yggdrasil Apps', `${safe}.app`);
    if (process.platform === 'win32') return path.join(app.getPath('appData'), 'Microsoft/Windows/Start Menu/Programs/Yggdrasil Apps', `${safe}.lnk`);
    return path.join(home, '.local/share/applications', `yggdrasil-${it.id}.desktop`);
  }

  addShortcut(id) {
    const it = this.get(id);
    if (!it) return false;
    const target = this.shortcutPath(it);
    const args = [...(app.isPackaged ? [] : [app.getAppPath()]), ...(this.browser.profiles.id === 'main' ? [] : [`--ygg-profile=${this.browser.profiles.id}`]), `--ygg-app=${it.id}`];
    const exe = process.env.APPIMAGE ?? process.execPath;
    const png = (size) => (it.icon ? nativeImage.createFromDataURL(it.icon) : nativeImage.createFromPath(path.join(import.meta.dirname, '../../resources/icon.png'))).resize({ width: size, height: size, quality: 'best' }).toPNG();
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      if (fs.existsSync(target) && process.platform !== 'linux') return false; // Another app of the same name.
      if (process.platform === 'darwin') this.writeMacApp(target, it, exe, args, png);
      else if (process.platform === 'win32') {
        const icon = path.join(this.dir, `${it.id}.ico`);
        fs.writeFileSync(icon, ico(png(256)));
        fs.mkdirSync(path.dirname(target), { recursive: true });
        shell.writeShortcutLink(target, 'create', { target: exe, args: args.map((a) => `"${a}"`).join(' '), icon, iconIndex: 0, description: it.name });
      } else {
        const icon = path.join(this.dir, `${it.id}.png`);
        fs.writeFileSync(icon, png(256));
        // Percent signs start field codes, and these characters need escaping inside quotes.
        const quote = (s) => `"${s.replace(/["`$\\]/g, '\\$&').replaceAll('\\', '\\\\').replaceAll('%', '%%')}"`;
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, `[Desktop Entry]\nType=Application\nName=${it.name.replaceAll('\\', '\\\\')}\nExec=${[exe, ...args].map(quote).join(' ')}\nIcon=${icon.replaceAll('\\', '\\\\')}\nTerminal=false\nCategories=Network;\n`);
      }
      this.browser.broadcast('webapps', this.list());
      return true;
    } catch (err) { console.warn('Web app shortcut:', err.message); return false; }
  }

  /** A small app that starts Yggdrasil at this site. Made here, so macOS doesn't treat it as a download. */
  writeMacApp(target, it, exe, args, png) {
    const xml = (s) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
    const sh = (s) => `'${s.replaceAll("'", "'\\''")}'`;
    const at = (...p) => path.join(target, 'Contents', ...p);
    fs.mkdirSync(at('MacOS'), { recursive: true });
    fs.mkdirSync(at('Resources'), { recursive: true });
    const info = { CFBundleName: it.name, CFBundleDisplayName: it.name, CFBundleIdentifier: MARK + it.id, CFBundleExecutable: 'open', CFBundleIconFile: 'icon', CFBundlePackageType: 'APPL', CFBundleShortVersionString: '1.0', LSMinimumSystemVersion: '12.0' };
    fs.writeFileSync(at('Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>\n${Object.entries(info).map(([k, v]) => `<key>${k}</key><string>${xml(v)}</string>`).join('\n')}\n<key>LSUIElement</key><true/>\n</dict></plist>\n`);
    fs.writeFileSync(at('MacOS', 'open'), `#!/bin/sh\nexec ${[exe, ...args].map(sh).join(' ')} >/dev/null 2>&1 &\n`, { mode: 0o755 });
    fs.writeFileSync(at('Resources', 'icon.icns'), icns({ 256: png(256), 512: png(512) }));
  }

  dropShortcut(it) {
    const target = this.shortcutPath(it);
    try {
      if (process.platform === 'darwin') { if (fs.readFileSync(path.join(target, 'Contents/Info.plist'), 'utf8').includes(MARK + it.id)) fs.rmSync(target, { recursive: true }); } // Only one we made for this site.
      else fs.rmSync(target, { force: true });
    } catch { /* Already gone. */ }
    for (const ext of ['png', 'ico']) fs.rmSync(path.join(this.dir, `${it.id}.${ext}`), { force: true });
    this.browser.broadcast('webapps', this.list());
  }
}
