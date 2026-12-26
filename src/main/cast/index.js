import { app, desktopCapturer, shell, systemPreferences } from 'electron';
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { look } from './find.js';
import { Chromecast } from './google.js';
import { facing, serve, source } from './serve.js';
import { Renderer } from './upnp.js';

const WORLD = 996;
// The video being watched: the one that plays, or the largest.
const VIDEO = `(() => { const v = [...document.querySelectorAll('video, audio')].filter((x) => x.currentSrc && x.readyState).sort((a, b) => (!b.paused - !a.paused) || b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0]; return v && { url: v.currentSrc, time: v.currentTime, live: v.duration === Infinity, area: v.clientWidth * v.clientHeight, playing: !v.paused, locked: !!v.mediaKeys }; })()`;
const LOOK = { width: 1920, height: 1080, rate: 30, bits: 6_000_000 };

/** Plays a page's video, a tab or the whole screen on a television. */
export class Cast {
  constructor(browser, { studio, fetch }) { Object.assign(this, { browser, studio, fetch, found: new Map(), now: null, where: {} }); }

  /** The Mac's own AirPlay, by way of a small player that comes with the app. */
  get airplay() { const at = process.env.YGG_AIRPLAY || path.join(path.dirname(app.getPath('exe')), 'Yggdrasil AirPlay'); return (process.platform === 'darwin' || process.env.YGG_AIRPLAY) && fs.existsSync(at) ? at : null; }

  async video(tab) {
    const wc = tab?.page ? null : tab?.view?.webContents;
    if (!wc) return null;
    const all = await Promise.all(wc.mainFrame.framesInSubtree.slice(0, 40).map((f) => (f === wc.mainFrame ? wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code: VIDEO }]) : f.executeJavaScript(VIDEO)).then((v) => v && { ...v, frame: f }, () => null)));
    const v = all.filter(Boolean).sort((a, b) => (b.playing - a.playing) || b.area - a.area)[0];
    return v && !v.locked && /^(?:https?|file):/.test(v.url) ? v : null;
  }

  // ── The list ──

  async open(win) {
    if (!this.browser.settings.get('cast.on')) { win.send('notice', { text: 'Casting is turned off in Settings.' }); return; }
    this.closeList();
    const tab = win.current;
    const page = !!tab.view && !tab.page;
    const mine = { win, tab, video: await this.video(tab), page };
    this.list = mine;
    this.found.clear();
    this.show(true);
    mine.stop = look((d) => { if (this.list === mine && this.found.size < 40) { this.found.set(d.id, d); this.show(); } }, { fetch: this.fetch, ...this.where });
    if (this.list !== mine) mine.stop();
  }
  show(first = false) {
    const { win, video, page } = this.list;
    win.send('cast', { first, list: { video: !!video, page, mac: process.platform === 'darwin' || !!process.env.YGG_AIRPLAY, airplay: !!video && !!this.airplay, items: [...this.found.values()].map(({ id, kind, name, about }) => ({ id, kind, name, about })).sort((a, b) => a.name.localeCompare(b.name)) } });
  }
  closeList() { this.list?.stop?.(); this.list = null; }

  async start(win, id, what) {
    const { list } = this;
    const device = this.found.get(id);
    this.closeList();
    if (!list || !device || !['video', 'tab', 'screen'].includes(what) || (what !== 'video' && device.kind === 'dlna') || (what === 'video' ? !list.video : what === 'tab' && !list.page)) return;
    await this.stop();
    const { tab, video } = list;
    const mine = { win, device, what, title: what === 'screen' ? 'My screen' : tab.title || 'Yggdrasil', state: { buffering: true } };
    this.now = mine;
    this.tell();
    const over = (why) => {
      if (mine.over) return;
      mine.over = true;
      mine.server?.close();
      mine.drop?.();
      if (this.now === mine) { this.now = null; this.tell(); if (why) win.send('notice', { text: why }); }
    };
    mine.end = over;
    try {
      const host = await facing(device.address, device.port ?? (Number(new URL(device.control).port) || 80));
      const from = what === 'video' ? source(video.url, (url, o) => tab.view.webContents.session.fetch(url, o)) : { ...await this.film(what, tab), type: 'video/webm' };
      if (!from.direct) mine.server = await serve(from, device.address);
      mine.drop = from.drop;
      if (mine.over) { mine.server?.close(); mine.drop?.(); return; }
      const player = device.kind === 'cast' ? new Chromecast(device) : new Renderer(device, this.fetch);
      mine.player = player;
      player.on('state', (s) => { mine.state = { ...s }; this.tell(); });
      player.on('close', (why) => over(why === 'ERROR' ? `${device.name} couldn’t play this. Try casting the tab instead.` : null));
      await player.start({ url: from.direct ?? mine.server.at(host), type: from.type, title: mine.title, live: what !== 'video' || video.live, time: video?.time });
      if (mine.over) { player.close(); return; }
      if (what === 'video') video.frame.executeJavaScript('for (const v of document.querySelectorAll("video, audio")) v.pause()').catch(() => {}); // Not twice at once.
      if (what === 'tab') tab.casting = mine;
      if (device.kind === 'dlna' && video.time > 5) player.seek(video.time);
    } catch (err) {
      console.warn('Casting:', err.message);
      mine.player?.close();
      over(err.message === 'screen' ? 'Yggdrasil isn’t allowed to record the screen. Allow it in the computer’s settings.' : err.message === 'unplayable' ? `${device.name} couldn’t play this. Try casting the tab instead.` : `Couldn’t connect to ${device.name}.`);
    }
  }

  /** How the server gets a live picture, once for each time the television asks. */
  async film(what, tab) {
    const take = (from, look, film) => this.studio.take('film', from, { ...LOOK, ...look }, { film, over: () => this.stop() });
    const live = (from) => async (send) => { const id = await take(from, {}, send); return () => this.studio.stop(id); };
    if (what === 'screen') {
      if (process.platform === 'darwin' && ['denied', 'restricted'].includes(systemPreferences.getMediaAccessStatus('screen'))) throw new Error('screen');
      const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } }).catch(() => []);
      if (!sources.length) throw new Error('screen');
      // The system may ask something first, and a television gives up waiting. So the picture is there before it's told to play.
      const [source] = sources;
      let to = null;
      let silent = false;
      const hold = () => take({ source, silent }, { wait: true }, (part) => to(part));
      const id = await hold().catch(() => { silent = true; return hold(); }).catch(() => { throw new Error('screen'); });
      let held = true;
      return {
        film: (send) => {
          if (!held) return live({ source, silent })(send);
          held = false;
          to = send;
          this.studio.begin(id);
          return () => this.studio.stop(id);
        },
        drop: () => { if (held) this.studio.stop(id); held = false; },
      };
    }
    return { film: live(tab.view.webContents.mainFrame) };
  }

  // ── While it plays ──

  tell() { this.browser.broadcast('casting', this.forUi()); }
  forUi() {
    const n = this.now;
    return n && { device: n.device.name, title: n.title, what: n.what, volume: n.device.kind === 'cast' ? n.state.volume ?? null : null, playing: !!n.state.playing, buffering: !!n.state.buffering, time: n.state.time ?? 0, at: n.state.at ?? Date.now(), duration: n.what === 'video' ? n.state.duration ?? null : null };
  }
  async control(what, value) {
    const n = this.now;
    if (!n) return;
    if (what === 'stop') { await this.stop(); return; }
    if (!n.player) return;
    if (what === 'toggle') await (n.state.playing ? n.player.pause() : n.player.play());
    if (what === 'seek' && n.what === 'video' && Number.isFinite(value)) await n.player.seek(Math.max(0, value));
    if (what === 'volume' && value >= 0 && value <= 1) await n.player.volume?.(value);
  }
  async stop() {
    const n = this.now;
    if (!n) return;
    const { player } = n;
    n.end();
    await player?.stop();
  }
  /** A tab that closes takes its picture with it. */
  gone(tab) { if (this.now?.what === 'tab' && tab.casting === this.now) this.stop(); }

  // ── AirPlay ──

  async airplayVideo(win) {
    const { list } = this;
    const at = this.airplay;
    this.closeList();
    if (!at || !list?.video) return;
    const { tab, video } = list;
    const from = source(video.url, (url, o) => tab.view.webContents.session.fetch(url, o));
    // The player passes the address on to the television, so it has to work from there too.
    const server = from.direct || from.file ? null : await serve(from, null);
    const { address } = Object.values((await import('node:os')).networkInterfaces()).flat().find((a) => a.family === 'IPv4' && !a.internal) ?? { address: '127.0.0.1' };
    this.player?.kill();
    const player = spawn(at, [from.direct ?? (from.file ? video.url : server.at(address)), tab.title || 'Yggdrasil', String(video.live ? 0 : video.time)], { stdio: ['pipe', 'ignore', 'pipe'] }); // It closes when this end does.
    this.player = player;
    player.stderr.on('data', (d) => console.warn('AirPlay:', String(d).trim().slice(0, 300)));
    player.on('error', () => { server?.close(); win.send('notice', { text: 'The AirPlay player couldn’t be opened.' }); });
    player.on('exit', () => { server?.close(); if (this.player === player) this.player = null; });
    video.frame.executeJavaScript('for (const v of document.querySelectorAll("video, audio")) v.pause()').catch(() => {});
  }
  /** macOS mirrors the screen itself. This opens the place where the television is chosen. */
  mirror() { this.closeList(); if (process.platform === 'darwin') shell.openExternal('x-apple.systempreferences:com.apple.Displays-Settings.extension').catch((err) => console.warn('AirPlay:', err.message)); }
  /** For services that only allow AirPlay from Safari. */
  safari() { const url = this.list?.tab?.url; this.closeList(); if (process.platform === 'darwin' && /^https?:/.test(url ?? '')) execFile('/usr/bin/open', ['-a', 'Safari', url], (err) => { if (err) console.warn('Safari:', err.message); }); }
  close() { this.closeList(); this.player?.kill(); return this.stop(); }
}
