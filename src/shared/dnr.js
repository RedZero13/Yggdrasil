// Request rules that extensions declare, in the format Chrome calls declarativeNetRequest. Chromium keeps them for an
// extension but only applies them itself when the browser has no request handling of its own, and ours does.

const TYPES = { mainFrame: 'main_frame', subFrame: 'sub_frame', stylesheet: 'stylesheet', script: 'script', image: 'image', font: 'font', object: 'object', xhr: 'xmlhttprequest', ping: 'ping', cspReport: 'csp_report', media: 'media', webSocket: 'websocket' };
export const resourceType = (t) => TYPES[t] ?? 'other';
const ORDER = ['allow', 'allowAllRequests', 'block', 'upgradeScheme', 'redirect'];

const hostOf = (url) => { try { return new URL(url).hostname; } catch { return ''; } };
const within = (host, domains) => { for (let h = host; h; h = h.slice(h.indexOf('.') + 1)) { if (domains.has(h)) return true; if (!h.includes('.')) break; } return false; };
const set = (a) => (Array.isArray(a) && a.length ? new Set(a.map((d) => String(d).toLowerCase())) : null);

/** "||ads.example^*x|" as a regular expression. */
export function urlPattern(filter, sensitive) {
  let f = filter;
  let head = '';
  if (f.startsWith('||')) { head = '^[a-z][a-z0-9.+-]*:\\/\\/([^/?#]*\\.)?'; f = f.slice(2); } else if (f.startsWith('|')) { head = '^'; f = f.slice(1); }
  const end = f.endsWith('|') ? '$' : '';
  if (end) f = f.slice(0, -1);
  return new RegExp(head + f.replace(/[.+?${}()|[\]\\/]/g, '\\$&').replace(/\*+/g, '.*').replace(/\^/g, '(?:[^a-zA-Z0-9_.%-]|$)') + end, sensitive ? '' : 'i');
}

/** A word every address that matches must contain whole, so a rule is only looked at when it could apply. */
function tokenOf(filter) {
  let best = '';
  for (const m of filter.toLowerCase().matchAll(/[a-z0-9]{3,}/g)) {
    const before = filter[m.index - 1];
    const after = filter[m.index + m[0].length];
    if (before === undefined || before === '*' || after === undefined || after === '*') continue; // It could be part of a longer word.
    if (m[0].length > best.length && !['www', 'com', 'http', 'https'].includes(m[0])) best = m[0];
  }
  return best;
}

function read(rule) {
  const c = rule?.condition ?? {};
  const a = rule?.action ?? {};
  if (!Number.isInteger(rule?.id) || !(ORDER.includes(a.type) || a.type === 'modifyHeaders') || c.responseHeaders || c.excludedResponseHeaders) return null;
  let re = null;
  try {
    if (typeof c.regexFilter === 'string') { if (c.regexFilter.length > 2000) return null; re = new RegExp(c.regexFilter, c.isUrlFilterCaseSensitive ? '' : 'i'); } else if (typeof c.urlFilter === 'string' && c.urlFilter !== '*') re = urlPattern(c.urlFilter, c.isUrlFilterCaseSensitive);
  } catch { return null; }
  return { id: rule.id, priority: rule.priority ?? 1, action: a, re, literal: c.regexFilter === undefined ? c.urlFilter ?? '' : '',
    types: set(c.resourceTypes), notTypes: set(c.excludedResourceTypes) ?? (c.resourceTypes ? null : new Set(['main_frame'])),
    to: set(c.requestDomains), notTo: set(c.excludedRequestDomains), from: set(c.initiatorDomains ?? c.domains), notFrom: set(c.excludedInitiatorDomains ?? c.excludedDomains), top: set(c.topDomains), notTop: set(c.excludedTopDomains),
    methods: set(c.requestMethods), notMethods: set(c.excludedRequestMethods), party: c.domainType, tabs: Array.isArray(c.tabIds) ? new Set(c.tabIds) : null, notTabs: Array.isArray(c.excludedTabIds) ? new Set(c.excludedTabIds) : null };
}

const strength = (r) => r.priority * 8 - ORDER.indexOf(r.action.type); // Highest priority first, then the kindest action.

export class Rules {
  /** `may(url)` says whether the extension has been given that site; changing requests needs it, blocking doesn't. */
  constructor(rules, { thirdParty, may = () => true, base = '' }) {
    Object.assign(this, { thirdParty, may, base, size: 0 });
    this.byToken = new Map();
    this.byHost = new Map();
    this.rest = [];
    this.frames = []; // allowAllRequests
    const add = (map, key, r) => { const l = map.get(key); if (l) l.push(r); else map.set(key, [r]); };
    for (const raw of rules) {
      const r = read(raw);
      if (!r) continue;
      this.size++;
      if (r.action.type === 'allowAllRequests') this.frames.push(r);
      const token = r.literal && tokenOf(r.literal);
      if (token) add(this.byToken, token, r); else if (r.to) for (const d of r.to) add(this.byHost, d, r); else this.rest.push(r);
    }
  }

  fits(r, q) {
    if (r.types && !r.types.has(q.type) || r.notTypes?.has(q.type)) return false;
    if (r.tabs && !r.tabs.has(q.tab) || r.notTabs?.has(q.tab)) return false;
    if (r.methods && !r.methods.has(q.method) || r.notMethods?.has(q.method)) return false;
    if (r.to && !within(q.host, r.to) || r.notTo && within(q.host, r.notTo)) return false;
    if (r.from && !within(q.from, r.from) || r.notFrom && within(q.from, r.notFrom)) return false;
    if (r.top && !within(q.top, r.top) || r.notTop && within(q.top, r.notTop)) return false;
    if (r.party && (r.party === 'thirdParty') !== q.third) return false;
    return !r.re || r.re.test(q.url);
  }

  * near(q) {
    yield* this.rest;
    if (this.byHost.size) for (let h = q.host; h; h = h.slice(h.indexOf('.') + 1)) { yield* this.byHost.get(h) ?? []; if (!h.includes('.')) break; }
    if (this.byToken.size) for (const t of new Set(q.url.toLowerCase().match(/[a-z0-9]{3,}/g))) yield* this.byToken.get(t) ?? [];
  }

  /** Everything that applies to a request: `first`, the one that decides, and the header changes that survive it. */
  match({ url, type, method = 'get', initiator = '', page = '', tab = -1 }) {
    if (!this.size) return null;
    const q = { url: url.replace(/#.*$/, ''), type, method: method.toLowerCase(), host: hostOf(url), from: hostOf(initiator), top: hostOf(page || initiator), tab, third: !!initiator && this.thirdParty(url, initiator) };
    let first = null;
    const headers = [];
    const take = (r) => { if (!first || strength(r) > strength(first)) first = r; };
    for (const r of this.near(q)) {
      if (!this.fits(r, q)) continue;
      const needs = r.action.type === 'modifyHeaders' || r.action.type === 'redirect';
      if (needs && !(this.may(url) && (!initiator || type === 'main_frame' || this.may(initiator)))) continue;
      if (r.action.type === 'modifyHeaders') headers.push(r); else take(r);
    }
    if (type !== 'main_frame') for (const r of this.frames) for (const [u, t] of [[page, 'main_frame'], [initiator, 'sub_frame']]) if (u && this.fits(r, { ...q, url: u, host: hostOf(u), type: t, method: 'get' })) take(r);
    const allowed = first?.action.type.startsWith('allow') ? first.priority : -Infinity;
    const changes = headers.filter((r) => r.priority > allowed).sort((a, b) => b.priority - a.priority);
    return first || changes.length ? { first, changes } : null;
  }

  /** What to do with a request before it's sent: nothing, cancel it, or send it elsewhere. */
  before(q) {
    const r = this.match(q)?.first;
    if (!r) return null;
    if (r.action.type === 'block') return { cancel: true, rule: r };
    if (r.action.type === 'upgradeScheme') return /^http:/.test(q.url) ? { redirectURL: q.url.replace(/^http:/, 'https:'), rule: r } : null;
    if (r.action.type !== 'redirect') return null;
    const to = target(r, q.url, this.base);
    return to && to !== q.url ? { redirectURL: to, rule: r } : null;
  }

  /** Applies header changes in place. Returns true if there were any. */
  headers(q, which, headers) {
    const changes = this.match(q)?.changes.flatMap((r) => r.action[which] ?? []);
    if (!changes?.length) return false;
    const settled = new Set(); // The most important rule for a header wins. Appending can add up.
    for (const { header, operation, value } of changes) {
      const name = String(header).toLowerCase();
      const old = Object.keys(headers).find((k) => k.toLowerCase() === name);
      if (settled.has(name) && operation !== 'append') continue;
      const list = which === 'responseHeaders';
      if (operation === 'remove') { if (old) delete headers[old]; settled.add(name); } else if (operation === 'set') { if (old) delete headers[old]; headers[old ?? header] = list ? [String(value)] : String(value); settled.add(name); } else if (operation === 'append' && !(settled.has(name) && !old)) {
        if (list) headers[old ?? header] = [...(old ? [headers[old]].flat() : []), String(value)]; else headers[old ?? header] = old ? `${headers[old]}${name === 'cookie' ? '; ' : ', '}${value}` : String(value);
      }
    }
    return true;
  }
}

function target({ action: { redirect: to = {} }, re }, url, base) {
  try {
    if (to.url) return /^(https?|data|chrome-extension):/.test(to.url) ? to.url : null;
    if (to.extensionPath) return new URL(to.extensionPath, base).href;
    if (to.regexSubstitution && re) return url.replace(re, (...m) => to.regexSubstitution.replace(/\\(\d|\\)/g, (_x, n) => (n === '\\' ? '\\' : m[Number(n)] ?? '')));
    if (!to.transform) return null;
    const u = new URL(url);
    const t = to.transform;
    if (t.scheme) u.protocol = `${t.scheme}:`;
    for (const [k, p] of [['host', 'hostname'], ['port', 'port'], ['path', 'pathname'], ['query', 'search'], ['fragment', 'hash'], ['username', 'username'], ['password', 'password']]) if (t[k] !== undefined) u[p] = t[k];
    for (const k of t.queryTransform?.removeParams ?? []) u.searchParams.delete(k);
    for (const { key, value, replaceOnly } of t.queryTransform?.addOrReplaceParams ?? []) if (u.searchParams.has(key) || !replaceOnly) u.searchParams.set(key, value);
    return /^(https?|chrome-extension):/.test(u.protocol) ? u.href : null;
  } catch { return null; }
}

/** "*://*.example.com/*" and friends. */
export function sitePattern(patterns) {
  const tests = patterns.map((p) => {
    if (p === '<all_urls>') return /^(https?|wss?|ftp):/;
    const m = /^(\*|https?|wss?|file|ftp):\/\/(\*|(?:\*\.)?[^/*]*)(\/.*)$/.exec(p);
    if (!m) return null;
    const esc = (s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
    const host = m[2] === '*' ? '[^/]+' : m[2].startsWith('*.') ? `([^/]+\\.)?${esc(m[2].slice(2))}` : esc(m[2]);
    return new RegExp(`^${m[1] === '*' ? '(https?|wss?)' : m[1]}:\\/\\/${host}(:\\d+)?${esc(m[3]).replace(/\*/g, '.*')}$`, 'i');
  }).filter(Boolean);
  return (url) => tests.some((t) => t.test(url));
}
