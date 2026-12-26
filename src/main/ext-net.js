import fs from 'node:fs';
import path from 'node:path';
import { Rules, resourceType, sitePattern } from '../shared/dnr.js';
import { isThirdParty } from '../shared/url.js';

const MOST = 30_000; // Dynamic and session rules, as in Chrome.
const EXTRA = ['onSendHeaders', 'onResponseStarted', 'onBeforeRedirect', 'onCompleted', 'onErrorOccurred'];
const headerList = (h = {}) => Object.entries(h).flatMap(([name, v]) => [v].flat().map((value) => ({ name, value: String(value) })));

/** What extensions do with one session's requests: their rules, and telling those that watch. */
export class ExtensionNet {
  constructor(ses, api, dirFor) {
    Object.assign(this, { ses, api, dirFor });
    this.rules = new Map(); // extension id → [Rules, …]
    this.sites = new Map(); // extension id → may it see this address?
    this.session = new Map(); // Rules that last until quit
    this.watched = new Map(); // event → extension ids
    this.busy = false;
  }

  kept(id) { try { return JSON.parse(fs.readFileSync(path.join(this.dirFor(id), 'rules.json'), 'utf8')); } catch { return {}; } }

  /** Reads an extension's rules, when it's loaded and whenever it changes them. */
  read(x) {
    const { manifest, id, path: folder } = x;
    this.sites.set(id, sitePattern([...(manifest.host_permissions ?? []), ...(manifest.permissions ?? []).filter((p) => typeof p === 'string' && (p.includes('://') || p === '<all_urls>'))]));
    const { dynamic = [] } = this.kept(id);
    const on = this.setsOn(x);
    const files = (manifest.declarative_net_request?.rule_resources ?? []).filter((r) => on.includes(r.id));
    const all = [...(this.session.get(id) ?? []), ...dynamic];
    for (const f of files) {
      const at = path.resolve(folder, String(f.path).replace(/^\/+/, ''));
      if (!at.startsWith(path.resolve(folder) + path.sep)) continue;
      try { for (const r of JSON.parse(fs.readFileSync(at, 'utf8'))) all.push(r); } catch (err) { console.warn(`Rules of ${x.name}:`, err.message); }
    }
    const may = this.sites.get(id);
    if (all.length) this.rules.set(id, new Rules(all, { thirdParty: isThirdParty, may, base: `chrome-extension://${id}/` })); else this.rules.delete(id);
    this.update();
  }
  /** Ids of the rule files in use. Chromium's own answer leaves out those that start on. */
  setsOn(x) { return this.kept(x.id).on ?? (x.manifest.declarative_net_request?.rule_resources ?? []).filter((r) => r.enabled).map((r) => r.id); }

  change(x, { dynamic = [], session = [], enable = [], disable = [] }) {
    if (dynamic.length + session.length > MOST) throw new Error('Too many rules');
    this.session.set(x.id, session);
    const on = [...new Set([...this.setsOn(x).filter((r) => !disable.includes(r)), ...enable])];
    fs.mkdirSync(this.dirFor(x.id), { recursive: true });
    fs.writeFileSync(path.join(this.dirFor(x.id), 'rules.json'), JSON.stringify({ dynamic, on }));
    this.read(x);
  }
  drop(id) { this.rules.delete(id); this.sites.delete(id); for (const s of this.watched.values()) s.delete(id); this.update(); }
  update() { this.busy = this.rules.size > 0 || [...this.watched.values()].some((s) => s.size); }

  asked(d) {
    const frame = (() => { try { return d.frame; } catch { return null; } })(); // Gone already.
    const main = d.resourceType === 'mainFrame';
    const from = main ? '' : (d.resourceType === 'subFrame' ? frame?.parent?.url : frame?.url) || d.referrer || '';
    return { url: d.url, type: resourceType(d.resourceType), method: d.method, initiator: from, page: main ? '' : frame?.top?.url || from, tab: d.webContentsId ?? -1 };
  }

  before(d) {
    if (!this.busy || !/^(https?|wss?):/.test(d.url)) return null;
    const q = this.asked(d);
    this.tell('onBeforeRequest', d, q);
    let to = null;
    for (const r of this.rules.values()) {
      const out = r.before(q);
      if (out?.cancel) return { cancel: true };
      to ??= out;
    }
    return to && { redirectURL: to.redirectURL };
  }
  request(d, headers) {
    if (!this.busy) return;
    const q = this.asked(d);
    for (const r of this.rules.values()) r.headers(q, 'requestHeaders', headers);
    this.tell('onBeforeSendHeaders', d, q, { requestHeaders: headers });
  }
  response(d, headers) {
    if (!this.busy) return;
    const q = this.asked(d);
    for (const r of this.rules.values()) r.headers(q, 'responseHeaders', headers);
    this.tell('onHeadersReceived', d, q, { responseHeaders: headers });
  }

  watch(id, event) {
    if (!this.watched.has(event)) {
      this.watched.set(event, new Set());
      if (EXTRA.includes(event)) this.ses.webRequest[event]((d) => this.tell(event, d, this.asked(d), d)); // Each of these costs every request a little, so only once someone asks.
    }
    this.watched.get(event).add(id);
    this.update();
  }
  tell(event, d, q, more = {}) {
    const ids = this.watched.get(event);
    if (!ids?.size) return;
    let details;
    for (const id of ids) {
      const may = this.sites.get(id);
      if (!may?.(d.url) || (q.initiator && !may(q.initiator))) continue;
      details ??= { requestId: String(d.id), url: d.url, method: d.method, type: q.type, tabId: q.tab, frameId: q.type === 'main_frame' ? 0 : d.frame?.parent ? d.frame.routingId : 0, parentFrameId: -1, timeStamp: Date.now(), ...(q.initiator && { initiator: new URL(q.initiator).origin }),
        ...(more.requestHeaders && { requestHeaders: headerList(more.requestHeaders) }), ...(more.responseHeaders && { responseHeaders: headerList(more.responseHeaders) }),
        ...(d.statusCode && { statusCode: d.statusCode, statusLine: d.statusLine }), ...(d.fromCache !== undefined && { fromCache: d.fromCache }), ...(d.redirectURL && { redirectUrl: d.redirectURL }), ...(d.error && event === 'onErrorOccurred' && { error: d.error }) };
      this.api.ctx.router.sendEvent(id, `webRequest.${event}`, details);
    }
  }
}
