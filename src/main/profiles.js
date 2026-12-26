import { app, shell } from 'electron';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const FLAG = '--ygg-profile=';
const MAIN = 'main';
const NAME = 'Main';
const tidy = (name) => String(name ?? '').replace(/\p{Cc}/gu, '').trim().slice(0, 40);

/**
 * Profiles share nothing. Each has its own folder and runs as its own copy of the browser, so a page, an extension or
 * a crash in one can't reach another. Made before the app is ready, because the folder has to be chosen by then.
 */
export class Profiles {
  constructor(base, argv = process.argv) {
    this.base = base;
    this.file = path.join(base, 'profiles.json');
    const asked = argv.findLast((a) => a.startsWith(FLAG))?.slice(FLAG.length);
    const { list, last } = this.read();
    this.id = [asked, last].find((id) => list.some((p) => p.id === id)) ?? MAIN;
    if (this.id !== MAIN) app.setPath('userData', this.folder(this.id));
  }

  /** Read afresh each time, as every running profile can change it. */
  read() {
    let raw = {};
    try { raw = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch { /* Only one so far. */ }
    const list = (Array.isArray(raw.list) ? raw.list : []).filter((p) => p?.id === MAIN || /^[0-9a-f]{8}$/.test(p?.id)).map((p) => ({ id: p.id, name: tidy(p.name) || 'Profile', hue: Number.isFinite(p.hue) ? p.hue : null }));
    if (!list.some((p) => p.id === MAIN)) list.unshift({ id: MAIN, name: NAME, hue: null });
    return { list, last: raw.last };
  }

  write(data) {
    fs.mkdirSync(this.base, { recursive: true });
    const tmp = `${this.file}.${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }

  folder(id) { return id === MAIN ? this.base : path.join(this.base, 'Profiles', id); }
  pidFile(id) { return path.join(this.folder(id), 'yggdrasil', 'running'); }

  running(id) {
    try { process.kill(Number(fs.readFileSync(this.pidFile(id), 'utf8')) || NaN, 0); return true; } catch { return false; }
  }
  get othersRunning() { return this.read().list.some((p) => p.id !== this.id && this.running(p.id)); }

  /** This copy is the one in use, so it opens next time. */
  used() {
    const data = this.read();
    if (data.last !== this.id && (data.list.length > 1 || data.last)) this.write({ ...data, last: this.id });
  }
  started() {
    fs.mkdirSync(path.dirname(this.pidFile(this.id)), { recursive: true });
    fs.writeFileSync(this.pidFile(this.id), String(process.pid));
    this.used();
  }
  /** No longer in use, though Chromium still writes to the folder until the process has gone. */
  stopped() { const f = this.pidFile(this.id); try { fs.renameSync(f, `${f}-last`); } catch { /* Never started. */ } }
  async gone(id) {
    for (let i = 0; i < 100; i++) {
      try { process.kill(Number(fs.readFileSync(`${this.pidFile(id)}-last`, 'utf8')) || NaN, 0); } catch { return true; }
      await new Promise((r) => { setTimeout(r, 100); });
    }
    return false;
  }

  list() { return this.read().list.map((p) => ({ ...p, current: p.id === this.id, running: p.id === this.id || this.running(p.id) })); }
  get current() { return this.read().list.find((p) => p.id === this.id) ?? { id: this.id, name: NAME, hue: null }; }

  /** @param {{ settings?: object }} from Settings to start with. */
  add({ name, hue = null }, from = {}) {
    const data = this.read();
    if (!tidy(name) || data.list.length >= 30) return null;
    const p = { id: randomBytes(4).toString('hex'), name: tidy(name), hue: Number.isFinite(hue) ? hue : null };
    const dir = path.join(this.folder(p.id), 'yggdrasil');
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ ...from, ...(p.hue !== null && { 'look.hue': p.hue }) }), { mode: 0o600 });
    this.write({ ...data, list: [...data.list, p] });
    return p.id;
  }

  edit(id, { name }) {
    const data = this.read();
    const p = data.list.find((x) => x.id === id);
    if (!p || !tidy(name)) return false;
    p.name = tidy(name);
    this.write(data);
    return true;
  }

  /** Opens a profile, or brings its window forward: a second copy hands over to the first and leaves. */
  open(id, args = []) {
    if (!this.read().list.some((p) => p.id === id)) return false;
    const keep = process.argv.filter((a) => /^--(no-sandbox|no-proxy-server|host-resolver-rules=.*)$/.test(a)); // How this copy was started, for tests.
    const { CHROME_DESKTOP: _, ...env } = { ...process.env, YGG_PROFILE: this.base }; // On Linux, Electron sets that for itself, and a copy given it can’t start its sandbox.
    spawn(process.env.APPIMAGE ?? process.execPath, [...(app.isPackaged ? [] : [app.getAppPath()]), ...keep, FLAG + id, ...args], { detached: true, stdio: 'ignore', env }).unref();
    return true;
  }

  /** Moves a profile and everything in it to the bin. Never the main one, this one, or one that's open. */
  async remove(id) {
    const data = this.read();
    if (id === MAIN || id === this.id || !data.list.some((p) => p.id === id)) return 'This profile can’t be removed.';
    if (this.running(id) || !(await this.gone(id)) || this.running(id)) return 'Close that profile’s windows first.';
    if (fs.existsSync(this.folder(id))) { try { await shell.trashItem(this.folder(id)); } catch { return 'Its folder couldn’t be moved to the bin, so nothing was removed.'; } }
    this.write({ list: data.list.filter((p) => p.id !== id), last: data.last === id ? MAIN : data.last });
    return true;
  }
}
