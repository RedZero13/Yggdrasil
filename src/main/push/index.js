import { nativeImage, Notification } from 'electron';
import path from 'node:path';
import { createECDH, randomBytes, randomUUID } from 'node:crypto';
import { hostOf } from '../../shared/url.js';
import { say } from '../language.js';
import { open } from './open.js';
import { Service } from './service.js';

const MOST = 200; // sites
const b64 = (b) => Buffer.from(b).toString('base64url');
const text = (v, n) => String(v ?? '').slice(0, n);
const http = (u, base) => { try { const x = new URL(u, base); return /^https?:$/.test(x.protocol) ? x.href : null; } catch { return null; } };

/** Web push: a site can tell you something while none of its pages is open. Chromium's own needs Google, so this one is ours. */
export class Push {
  constructor(browser, store) {
    Object.assign(this, { browser, store, notes: new Map(), clicks: new Map(), quiet: new Map() });
    store.data.sites ??= []; // { id, scope, partition, endpoint, key, secret, public, auth, at }
    // No protocol is named: Mozilla's server doesn't answer to one, and a WebSocket has to give up then.
    this.service = new Service({ open: (url) => new WebSocket(url), memory: store.data, save: () => store.save() });
    this.service.on('message', (m) => this.arrive(m).catch((err) => console.warn('Push:', err.message)));
    this.service.on('lost', () => { store.data.sites = []; store.save(); this.tell(); }); // Sites ask again when they're next opened.
  }
  get on() { return this.browser.settings.get('push.on'); }
  get list() { return this.store.data.sites; }

  start() {
    const server = this.browser.settings.get('push.server').trim() || 'wss://push.services.mozilla.com/';
    if (this.store.data.server !== server) { if (this.store.data.server) this.service.down(); Object.assign(this.store.data, { server, uaid: undefined, sites: [] }); this.store.save(); }
    if (this.on && this.list.length) this.service.up().catch((err) => console.warn('Push:', err.message)); else this.service.down();
  }
  tell() { this.browser.broadcast('push', this.forUi()); }
  forUi() { const by = new Map(); for (const s of this.list) by.set(new URL(s.scope).host, s); return [...by].map(([host, s]) => ({ host, url: new URL(s.scope).origin, icon: this.browser.icon(new URL('/', s.scope).href) })); }
  find(scope, partition) { return this.list.find((s) => s.scope === scope && s.partition === partition); }
  allowed(s) { return this.browser.sites.get(s.scope).permissions?.notifications === true; }
  drop(which) {
    const gone = this.list.filter(which);
    if (!gone.length) return;
    this.store.data.sites = this.list.filter((s) => !gone.includes(s));
    this.store.save();
    for (const s of gone) this.service.unregister(s.id);
    if (!this.list.length) this.service.down();
    this.tell();
  }

  /** What a page or its service worker may do. `scope` has been checked against who asks. */
  async page({ partition, scope, owner }, m) {
    const mine = this.find(scope, partition);
    const shape = (s) => s && { endpoint: s.endpoint, key: s.key, public: s.public, auth: s.auth };
    if (m.do === 'state') return this.browser.sites.get(scope).permissions?.notifications === true ? 'granted' : this.browser.sites.get(scope).permissions?.notifications === false ? 'denied' : 'prompt';
    if (m.do === 'get') return shape(mine) ?? null;
    if (m.do === 'unsubscribe') { this.drop((s) => s === mine); return !!mine; }
    if (m.do !== 'subscribe') return null;
    const key = m.key ? text(m.key, 200).replace(/[^\w-]/g, '') : null;
    if (mine) return mine.key === key ? shape(mine) : { error: 'InvalidStateError' };
    if (partition.startsWith('private-') || this.list.length >= MOST) return { error: 'NotAllowedError' };
    if (!this.allowed({ scope }) && !(owner && await this.browser.sessions.permit(owner, 'notifications', scope))) return { error: 'NotAllowedError' };
    const me = createECDH('prime256v1');
    me.generateKeys();
    const s = { id: randomUUID(), scope, partition, key, secret: b64(me.getPrivateKey()), public: b64(me.getPublicKey()), auth: b64(randomBytes(16)), at: Date.now() };
    try { s.endpoint = await this.service.register(s.id, key); } catch (err) { console.warn('Push:', err.message); if (!this.list.length) this.service.down(); return { error: 'AbortError' }; }
    if (!this.browser.sites.get(scope).permissions?.notifications) this.browser.sites.set(scope, { permissions: { ...this.browser.sites.get(scope).permissions, notifications: true } }); // A message later can't ask.
    this.list.push(s);
    this.store.save();
    this.tell();
    return shape(s);
  }

  async arrive(m) {
    const s = this.list.find((x) => x.id === m.channelID);
    if (!s) { this.service.unregister(m.channelID); return; }
    if (!this.on) return;
    if (!this.allowed(s)) { this.drop((x) => x === s); return; }
    const data = open(m.data, m.headers, s);
    const before = this.shown;
    await this.run(s, 'push', { data: data && new Uint8Array(data) });
    // A site that hears from its server without saying so is running behind your back. Every browser has a limit for that.
    if (this.shown !== before) { this.quiet.delete(s.id); return; }
    const n = (this.quiet.get(s.id) ?? 0) + 1;
    this.quiet.set(s.id, n);
    if (n > 3) { this.quiet.delete(s.id); this.show(s, { title: hostOf(s.scope), options: { body: say('This site was updated in the background.') } }); }
  }

  /** Starts a site's service worker, hands it an event and waits until it's done with it. */
  async run(s, type, detail) {
    const { serviceWorkers } = this.browser.sessions.get(s.partition);
    let worker;
    try { worker = await serviceWorkers.startWorkerForScope(s.scope); } catch { this.drop((x) => x === s); return; } // Its service worker is gone, and so is what it asked for.
    this.listen(worker, s.partition);
    const task = worker.startTask();
    const id = randomUUID();
    try {
      await new Promise((done) => {
        const timer = setTimeout(done, 30_000);
        (this.running ??= new Map()).set(id, () => { clearTimeout(timer); done(); });
        worker.send('push:event', { id, type, ...detail });
      });
    } finally { this.running.delete(id); task.end(); }
  }

  /** Every service worker that starts can speak to us. What it says about itself isn't believed: its scope is known here. */
  attach(ses, partition) {
    const at = (f) => path.join(import.meta.dirname, '../../preload', f);
    ses.registerPreloadScript({ type: 'frame', filePath: at('push.cjs') });
    ses.registerPreloadScript({ type: 'service-worker', filePath: at('push.cjs') });
    ses.registerPreloadScript({ type: 'service-worker', filePath: at('worker.cjs') });
    ses.serviceWorkers.on('running-status-changed', ({ versionId, runningStatus }) => {
      if (runningStatus !== 'starting' && runningStatus !== 'running') return;
      const worker = ses.serviceWorkers.getWorkerFromVersionID(versionId);
      if (worker) this.listen(worker, partition);
    });
  }
  listen(worker, partition) {
    const { scope } = worker;
    if (!/^https?:/.test(scope) || (this.known ??= new WeakSet()).has(worker)) return;
    this.known.add(worker);
    worker.ipc.handle('push:do', (_e, m) => (this.on ? this.page({ partition, scope }, m ?? {}) : null));
    worker.ipc.on('push:done', (_e, id) => this.running?.get(id)?.());
    worker.ipc.handle('push:show', (_e, title, options) => { const s = { scope, partition }; if (!this.allowed(s)) return false; this.show(s, { title, options: options ?? {} }); return true; });
    worker.ipc.handle('push:notes', (_e, tag) => [...this.notes.values()].filter((n) => n.scope === scope && n.partition === partition && (!tag || n.options.tag === tag)).map(({ id, title, options }) => ({ id, title, options })));
    worker.ipc.on('push:close', (_e, id) => { const n = this.notes.get(id); if (n?.scope === scope) { n.native?.close(); this.notes.delete(id); } });
    worker.ipc.handle('push:open', (_e, url) => this.bring({ scope, partition }, url, true));
    worker.ipc.handle('push:focus', (_e, url) => this.bring({ scope, partition }, url, false));
  }

  /** Shows a site's notification. In a focus session it waits, like everything else. */
  async show({ scope, partition }, { title, options }) {
    this.shown = (this.shown ?? 0) + 1;
    const o = { body: text(options.body, 1000), tag: text(options.tag, 200), icon: http(options.icon, scope), silent: !!options.silent, data: options.data, actions: Array.isArray(options.actions) ? options.actions.slice(0, 2).map((a) => ({ action: text(a?.action, 100), title: text(a?.title, 100) })) : [] };
    const n = { id: randomUUID(), scope, partition, title: text(title, 300), options: o };
    if (o.tag) for (const x of this.notes.values()) if (x.scope === scope && x.partition === partition && x.options.tag === o.tag) { x.native?.close(); this.notes.delete(x.id); }
    this.notes.set(n.id, n);
    if (this.notes.size > 200) this.notes.delete(this.notes.keys().next().value);
    const { browser } = this;
    if (browser.focus) { browser.notify({ title: n.title, body: `${hostOf(scope)}${o.body ? `: ${o.body}` : ''}`, url: new URL('/', scope).href }); return; }
    if (process.env.YGG_TEST) { (browser.notified ??= []).push({ title: n.title, body: o.body, host: hostOf(scope), id: n.id }); return; }
    if (!Notification.isSupported()) return;
    const icon = o.icon && await browser.sessions.get(partition).fetch(o.icon, { signal: AbortSignal.timeout(4000) }).then(async (r) => { const i = nativeImage.createFromBuffer(Buffer.from(await r.arrayBuffer())); return i.isEmpty() ? null : i; }).catch(() => null);
    const native = new Notification({ title: n.title, body: process.platform === 'darwin' ? o.body : `${o.body}\n${hostOf(scope)}`.trim(), subtitle: hostOf(scope), ...(icon && { icon }), silent: o.silent, actions: o.actions.map((a) => ({ type: 'button', text: a.title })) });
    n.native = native;
    native.on('click', () => this.click(n.id, ''));
    native.on('action', (e, i) => this.click(n.id, o.actions[e?.actionIndex ?? i]?.action ?? ''));
    native.on('close', () => { if (this.notes.get(n.id) === n && !n.clicked) this.run(n, 'notificationclose', { note: { id: n.id, title: n.title, options: o } }).catch(() => {}); this.notes.delete(n.id); });
    native.show();
  }
  async click(id, action) {
    const n = this.notes.get(id);
    if (!n) return;
    n.clicked = true;
    const key = `${n.partition} ${n.scope}`;
    this.clicks.set(key, Date.now()); // While it handles this, the site may open one page or bring one forward.
    await this.run(n, 'notificationclick', { action, note: { id, title: n.title, options: n.options } }).catch((err) => console.warn('Push:', err.message));
    this.clicks.delete(key);
    n.native?.close();
    this.notes.delete(id);
  }
  bring({ scope, partition }, url, fresh) {
    const key = `${partition} ${scope}`;
    if (Date.now() - (this.clicks.get(key) ?? 0) > 10_000) return false;
    const to = http(url, scope);
    if (!to) return false;
    this.clicks.delete(key);
    const { browser } = this;
    const at = (o) => !o.win.isPrivate && o.tab.view && o.win.partition(o.tab) === partition && o.tab.url.replace(/#.*$/, '') === to.replace(/#.*$/, '');
    const o = [...browser.tabsByContents.values()].find(at);
    if (!o && !fresh) return false;
    const w = o?.win ?? browser.normalWindow();
    if (w.win.isMinimized()) w.win.restore();
    w.win.show();
    w.win.focus();
    if (o) w.activate(o.tab.id); else w.open({ url: to, spaceId: browser.spaces.find((s) => browser.partitionOf(s.id) === partition)?.id ?? w.spaceId });
    return true;
  }
}
