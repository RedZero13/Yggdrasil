import { systemPreferences, webContents, WebContentsView } from 'electron';
import { randomUUID } from 'node:crypto';
import path from 'node:path';

export const HELPER_PRELOAD = path.join(import.meta.dirname, '../preload/helper.cjs');
const IDLE = 60_000;

/** A page of the browser's own, out of sight, that hears a tab or the microphone, and films a tab. It only runs while something needs it. */
export class Studio {
  constructor() { this.takers = new Map(); this.turn = Promise.resolve(); }

  /** Only this page may hear or film, and only what was asked for a moment ago. */
  attach(ses) {
    ses.setPermissionRequestHandler((wc, permission, reply) => reply(this.owns(wc) && ['media', 'display-capture'].includes(permission)));
    ses.setDisplayMediaRequestHandler(({ frame }, reply) => {
      const { wanted } = this;
      this.wanted = null;
      try { reply(wanted && this.owns(frame && webContents.fromFrame(frame)) ? wanted.source ? { video: wanted.source, ...(!wanted.silent && process.platform !== 'linux' && { audio: 'loopback' }) } : { video: wanted.frame, audio: wanted.frame, enableLocalEcho: wanted.echo } : {}); } catch { /* It was refused, which Electron says by throwing. */ }
    });
  }
  owns(wc) { return !!wc && wc === this.view?.webContents; }

  page() {
    clearTimeout(this.idle);
    if (this.view && !this.view.webContents.isDestroyed()) return this.ready;
    this.view = new WebContentsView({ webPreferences: { preload: HELPER_PRELOAD, partition: 'ygg-ui', sandbox: true, backgroundThrottling: false, autoplayPolicy: 'no-user-gesture-required' } });
    const wc = this.view.webContents;
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    wc.on('will-navigate', (e) => e.preventDefault());
    wc.on('render-process-gone', () => { for (const [id, t] of [...this.takers]) { this.takers.delete(id); t.over?.(); } this.close(); });
    this.ready = new Promise((done) => { this.opened = done; });
    wc.loadURL('ygg://ui/studio.html');
    return this.ready;
  }
  close() { const { view } = this; this.view = null; if (view && !view.webContents.isDestroyed()) view.webContents.close(); }

  message(name, m) {
    if (name === 'ready') { this.opened?.(); return; }
    const taker = this.takers.get(m?.id);
    if (!taker) return;
    if (name === 'over') { this.takers.delete(m.id); this.rest(); taker.over?.(); } else if (name === 'sound' && m.data instanceof Float32Array) taker.sound?.(m.data); else if (name === 'film' && m.data instanceof ArrayBuffer) taker.film?.(Buffer.from(m.data));
  }

  /** @returns an id to stop it with. Throws Error('refused' | 'none' | 'silent' | …). */
  take(what, frame, look, taker) {
    const mine = this.turn.then(async () => { // One at a time, so what's wanted is never someone else's.
      if (frame === 'mic' && process.platform === 'darwin' && !(await systemPreferences.askForMediaAccess('microphone'))) throw new Error('refused');
      await this.page();
      const id = randomUUID();
      this.takers.set(id, taker);
      if (frame !== 'mic') this.wanted = frame.source ? frame : { frame, echo: what === 'listen' };
      const said = await this.view.webContents.executeJavaScript(`studio.${what}(${JSON.stringify(id)}, ${JSON.stringify(what === 'listen' ? (frame === 'mic' ? 'mic' : 'tab') : look)})`, true);
      this.wanted = null;
      if (said === true) return id;
      this.takers.delete(id);
      this.rest();
      throw new Error(said);
    });
    this.turn = mine.catch(() => {});
    return mine;
  }
  /** Starts one that was taken with `wait`. */
  begin(id) { this.view.webContents.send('helper', { begin: id }); }
  stop(id) {
    if (!this.takers.delete(id)) return;
    if (this.view && !this.view.webContents.isDestroyed()) this.view.webContents.send('helper', { stop: id });
    this.rest();
  }
  rest() { clearTimeout(this.idle); if (!this.takers.size) { this.idle = setTimeout(() => { if (!this.takers.size) this.close(); }, IDLE); this.idle.unref?.(); } }
}
