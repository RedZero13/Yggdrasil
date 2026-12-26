import electron, { app } from 'electron';
import fs from 'node:fs';
import path from 'node:path';

const { components } = electron; // Only castLabs' Electron has it, so a named import would stop the standard one from starting.

/**
 * Protected video. Streaming services need Widevine, a closed-source module from Google. It isn't bundled, and
 * while the setting is off Chromium's component updater never starts, because it contacts Google at every
 * launch. The updater can only be switched at startup, so turning protected video on takes a restart.
 */
export class Drm {
  /** Call before the app is ready. */
  static prepare(on) { if (!on) app.commandLine.appendSwitch('disable-component-update'); }

  constructor({ settings, onChange }) {
    Object.assign(this, { settings, onChange, components }); // `components` only exists in castLabs' Electron.
    this.started = false; // Whether this run began with the setting on.
    this.phase = 'off'; // off, restart, busy, ready or error
  }

  get supported() { return !!this.components; }
  get on() { return this.supported && this.settings.get('media.drm'); }
  get status() { return { supported: this.supported, phase: this.phase }; }
  set(phase) { this.phase = phase; this.onChange(this.status); }

  start() {
    this.started = this.on;
    if (this.on) return this.install();
    fs.rm(path.join(app.getPath('userData'), 'WidevineCdm'), { recursive: true, force: true }, () => {});
    return null;
  }

  /** Follows the setting. */
  apply() {
    if (!this.on) this.set('off');
    else if (this.started) this.install();
    else this.set('restart');
  }

  async install() {
    const id = this.components.WIDEVINE_CDM_ID;
    const fresh = this.components.status()[id]?.status === 'not-installed';
    this.set('busy');
    try {
      this.components.updatesEnabled = true;
      await this.components.whenReady([id]);
      // The Linux sandbox can only load the module at startup.
      this.set(fresh && process.platform === 'linux' ? 'restart' : 'ready');
    } catch { this.set('error'); }
  }
}
