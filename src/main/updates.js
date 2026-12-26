import electron, { app } from 'electron';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.join(import.meta.dirname, '../..');

const FIRST = 60_000;
const EVERY = 4 * 3_600_000;

/**
 * Yggdrasil is built twice from the same code: `video` on castLabs' engine, the only one streaming services accept,
 * and `fixes` on the standard one, which gets Chromium's security fixes sooner. A profile works in both.
 */
export const EDITION = electron.components ? 'video' : 'fixes';
const ENGINES = JSON.parse(fs.readFileSync(path.join(ROOT, 'resources/engines.json'), 'utf8'));
/** When this engine came out, which is how recent its security fixes are. Null for one that isn't listed. */
export const engineDate = (engines = ENGINES, version = process.versions.electron) => Object.values(engines).find((e) => e.version === version)?.date ?? null;
const OLD = 60 * 86_400_000;

/** Why an update failed, for people. */
function reason(err) {
  const text = `${err?.code ?? ''} ${err?.message ?? ''}`;
  if (/\b404\b|LATEST_VERSION_NOT_FOUND|CHANNEL_FILE_NOT_FOUND|NO_PUBLISHED_VERSIONS/.test(text)) return 'No published version was found. The copy you have keeps working.';
  if (/net::ERR_|ENOTFOUND|ECONN|ETIMEDOUT|EAI_AGAIN/.test(text)) return 'Couldn’t reach the update server. Check your connection and try again.';
  return `Couldn’t update: ${err?.message?.split('\n')[0] || 'unknown error'}`;
}

/**
 * Downloads new versions in the background and installs them on quit.
 * electron-updater checks each download against the hash in the release manifest, and the publisher's
 * certificate on signed Windows and macOS builds.
 */
export class Updates {
  static edition = EDITION;
  constructor({ settings, onChange }) {
    Object.assign(this, { settings, onChange });
    this.status = { phase: 'idle', version: null, percent: 0, error: null };
    // Unpackaged runs have nothing to replace. Tests point this at a local server.
    this.config = app.isPackaged ? null : process.env.YGG_UPDATE_CONFIG;
    // A copy someone built for themselves has no place to update from.
    this.supported = !!this.config || (app.isPackaged && fs.existsSync(path.join(process.resourcesPath, 'app-update.yml')));
  }

  start() {
    if (!this.supported) return;
    const auto = () => { if (this.settings.get('updates.auto')) this.check(); };
    setTimeout(auto, FIRST);
    setInterval(auto, EVERY);
  }

  set(patch) {
    this.status = { ...this.status, ...patch };
    this.onChange(this.status);
  }

  async load() {
    if (this.updater) return this.updater;
    const { default: lib } = await import('electron-updater'); // Loaded late: it isn't needed to open a window.
    const u = (this.updater = lib.autoUpdater);
    u.logger = null;
    u.autoDownload = true;
    u.autoInstallOnAppQuit = true;
    if (this.config) { u.forceDevUpdateConfig = true; u.updateConfigPath = this.config; }
    this.version = u.currentVersion;
    this.follow();
    u.on('update-available', ({ version }) => { u.autoInstallOnAppQuit = true; this.set({ phase: 'downloading', version, percent: 0 }); });
    u.on('download-progress', ({ percent }) => this.set({ percent: Math.round(percent) }));
    u.on('update-downloaded', ({ version }) => this.set({ phase: 'ready', version, percent: 100 }));
    u.on('update-not-available', () => this.set({ phase: 'current' }));
    u.on('error', (err) => this.set({ phase: 'error', error: reason(err) }));
    return u;
  }

  /** Which edition to fetch. The other one counts as new even at the same version, but never an older version. */
  follow() {
    const u = this.updater;
    const want = this.settings.get('updates.channel');
    u.channel = want === 'fixes' ? 'fixes' : 'latest';
    u.allowDowngrade = false; // Setting a channel allows it, and a replayed old release must not bring back fixed holes.
    u.allowPrerelease = false;
    u.currentVersion = want === EDITION ? this.version : new this.version.constructor(`${this.version.version}-0`);
  }

  /** Another edition was chosen. What was downloaded of the last one, or still is, is no longer wanted. */
  async moved() {
    if (!this.supported) return;
    if (this.updater) this.updater.autoInstallOnAppQuit = false;
    this.found?.cancellationToken?.cancel();
    await this.running;
    if (this.updater) this.follow();
    this.set({ phase: 'idle', version: null });
    await this.check();
  }

  /** Whether this copy has gone so long without fixes that a person should be told. */
  old(now = Date.now()) { const date = engineDate(); return !!date && now - Date.parse(date) > OLD; }

  check() { return (this.running ??= this.look().finally(() => { this.running = null; })); }

  async look() {
    if (!this.supported || this.status.phase === 'ready') return;
    this.set({ phase: 'checking', error: null });
    try {
      const u = await this.load();
      this.found = await u.checkForUpdates();
      await this.found?.downloadPromise;
    } catch (err) { this.set({ phase: 'error', error: reason(err) }); }
  }

  /** While another profile is open its files are in use, so the update waits for the last one to quit. */
  alone(yes) { if (this.updater) this.updater.autoInstallOnAppQuit = yes && this.status.phase === 'ready'; }

  restart() {
    if (this.status.phase === 'ready') this.updater.quitAndInstall(true, true);
  }
}
