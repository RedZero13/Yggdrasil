// Wires Chromium sessions to the shields, permissions and downloads. Electron allows one listener
// per webRequest event, so everything that touches a request goes through the pipeline here.
import { app, session } from 'electron';
import path from 'node:path';
import { checkSpelling } from './spelling.js';
import { Suite } from './suite.js';
import { isThirdParty, sameSuite, stripTracking, upgradeHttps, hostOf } from '../shared/url.js';

const PAGE_PRELOAD = path.join(import.meta.dirname, '../preload/page.cjs');

const ALWAYS = new Set(['fullscreen', 'automatic-fullscreen', 'clipboard-sanitized-write', 'pointerLock', 'keyboardLock', 'screen-wake-lock', 'speaker-selection', 'window-management',
  'display-capture']); // Answered by picking what to share: see share.js.
export const ASKABLE = {
  camera: 'use your camera',
  microphone: 'use your microphone',
  'camera+microphone': 'use your camera and microphone',
  geolocation: 'know your location',
  mediaKeySystem: 'play protected video',
  notifications: 'show notifications',
  'clipboard-read': 'read your clipboard',
  openExternal: 'open another app',
  midi: 'use MIDI devices',
  fileSystem: 'edit files on your computer',
  'local-network-access': 'connect to devices on your network',
  'local-network': 'connect to devices on your network',
  'persistent-storage': 'keep data stored on this computer',
};

const permissionName = (permission, details) => {
  if (permission === 'geolocation-approximate') return 'geolocation';
  if (permission !== 'media') return permission;
  const kinds = details.mediaTypes ?? (details.mediaType ? [details.mediaType] : []);
  return [kinds.includes('video') && 'camera', kinds.includes('audio') && 'microphone'].filter(Boolean).join('+') || 'microphone';
};

export class Sessions {
  /** @param {{settings, shields, sites, stats, downloads, tabFor: (wc) => ({tab, win}|undefined), reads: (wc) => boolean}} deps */
  constructor(deps) {
    Object.assign(this, deps);
    this.known = new Map();
    this.judged = new Map();
    this.shields.ready.then(() => { this.filtersReady = true; });
    this.certificates = new Set(); // “host fingerprint” of local devices whose own certificate was accepted, until quit.
    this.insecure = new Set(); // Hosts the user agreed to visit without encryption, until quit.
  }

  get(partition) {
    let ses = this.known.get(partition);
    if (!ses) {
      ses = partition ? session.fromPartition(partition) : session.defaultSession;
      this.known.set(partition, ses);
      this.configure(ses, partition);
    }
    return ses;
  }

  configure(ses, partition) {
    const isPrivate = partition.startsWith('private-');
    ses.registerPreloadScript({ type: 'frame', filePath: PAGE_PRELOAD });

    ses.webRequest.onBeforeRequest((d, done) => {
      if (partition && partition === Suite.partition && /^(https?|wss?):/.test(d.url) && !Suite.reaches(d)) return done({ cancel: true });
      const answer = () => { try { done(this.beforeRequest(d) ?? this.guests(partition)?.before(d) ?? {}); } catch (err) { console.error(err); done({}); } };
      // Only the very first launch waits, while filters compile. Waiting on a kept promise would still cost every request a turn.
      if (this.filtersReady || d.resourceType === 'mainFrame') answer(); else this.shields.ready.then(answer);
    });
    ses.webRequest.onBeforeSendHeaders((d, done) => {
      const headers = d.requestHeaders;
      if (this.settings.get('privacy.gpc')) headers['Sec-GPC'] = '1';
      if (this.judge(d).cookies) for (const k of Object.keys(headers)) if (k.toLowerCase() === 'cookie') delete headers[k];
      this.guests(partition)?.request(d, headers);
      done({ requestHeaders: headers });
    });
    ses.webRequest.onHeadersReceived((d, done) => {
      const headers = d.responseHeaders ?? {};
      const { top, cookies } = this.judge(d);
      if (cookies) for (const k of Object.keys(headers)) if (k.toLowerCase() === 'set-cookie') delete headers[k];
      if ((d.resourceType === 'mainFrame' || d.resourceType === 'subFrame') && this.shields.activeFor(top)) {
        const csp = this.shields.csp(d, top);
        if (csp) headers['Content-Security-Policy'] = [...(headers['Content-Security-Policy'] ?? []), csp];
      }
      this.guests(partition)?.response(d, headers);
      done({ responseHeaders: headers });
    });

    ses.setPermissionRequestHandler((wc, permission, reply, details) => {
      if (ALWAYS.has(permission)) return reply(true);
      const what = permissionName(permission, details);
      const owner = wc && this.tabFor(wc);
      if (!ASKABLE[what] || !owner || (what === 'mediaKeySystem' && !this.settings.get('media.drm'))) return reply(false);
      const top = wc.getURL();
      // Embedded third parties don't get to ask in the site's name.
      if (details.requestingUrl && isThirdParty(details.requestingUrl, top)) return reply(false);
      return this.permit(owner, what, top, what === 'openExternal' ? details.externalURL : undefined).then(reply);
    });
    ses.setPermissionCheckHandler((wc, permission, origin, details) => {
      if (ALWAYS.has(permission)) return true;
      if (['usb', 'hid', 'serial'].includes(permission)) return this.devices.on && !isThirdParty(origin, wc?.getURL() || origin); // Picking one comes next: see devices.js.
      if (isPrivate) return false;
      const top = wc?.getURL() || origin;
      if (isThirdParty(origin, top)) return false;
      return this.sites.get(top).permissions?.[permissionName(permission, details)] === true;
    });
    this.devices.attach(ses);
    this.share.attach(ses);
    checkSpelling(ses, this.settings);
    this.passkeys.attach(ses);
    if (!isPrivate && partition !== Suite.partition) this.push.attach(ses, partition);
    ses.on('will-download', (e, item, wc) => (wc && this.reads(wc) || item.getURLChain().some((u) => this.dangers.check(u)) ? e.preventDefault() : this.downloads.track(item, isPrivate, wc && this.tabFor(wc)?.win)));
  }

  /** What was decided for a site before, or what the person says now. */
  permit({ tab, win }, what, top, target) {
    const saved = this.sites.get(top).permissions?.[what];
    if (saved !== undefined && !win.isPrivate) return Promise.resolve(saved);
    return new Promise((reply) => {
      win.ask({ tab, what, host: hostOf(top), text: ASKABLE[what], target, reply: (allow, remember) => {
        if (remember && !win.isPrivate) this.sites.set(top, { permissions: { ...this.sites.get(top).permissions, [what]: allow } });
        reply(allow);
      } });
    });
  }

  applySpelling() { for (const ses of this.known.values()) checkSpelling(ses, this.settings); }

  /** The address the user is looking at when this request is made. */
  topUrl(d) {
    if (d.resourceType === 'mainFrame') return d.url;
    let top;
    let own = false;
    try { top = d.frame?.top?.url; own = d.frame?.parent === null; } catch { /* frame is gone */ }
    // A page's first requests can arrive while its frame still says where it was before. Who asked is always current.
    if (own && /^https?:/.test(d.initiatorOrigin ?? '') && !top?.startsWith(`${d.initiatorOrigin}/`)) return `${d.initiatorOrigin}/`;
    if (top && /^https?:/.test(top)) return top;
    return (d.initiatorOrigin && d.initiatorOrigin !== 'null' && d.initiatorOrigin) || d.webContents?.getURL() || d.referrer || '';
  }

  /**
   * What the page's address and Shields mean for a request. Three listeners ask, so the answer is kept until the
   * response starts. A redirect keeps its id but changes its address, and is judged again.
   */
  judge(d) {
    const known = this.judged.get(d.id);
    if (known?.url === d.url) return known;
    const top = this.topUrl(d);
    const on = this.shields.activeFor(d.resourceType === 'mainFrame' ? d.url : top);
    const cookies = on && d.resourceType !== 'mainFrame' && this.settings.get('shields.cookies') && isThirdParty(d.url, top) && !sameSuite(d.url, top);
    const verdict = { url: d.url, top, on, cookies };
    this.judged.set(d.id, verdict);
    if (this.judged.size > 3000) for (const id of this.judged.keys()) { this.judged.delete(id); if (this.judged.size <= 2000) break; }
    return verdict;
  }

  beforeRequest(d) {
    if (!/^(https?|wss?):/.test(d.url)) return null;
    // Reading a watched page needs its words, not its pictures.
    if (d.webContents && this.reads(d.webContents) && ['image', 'media', 'font', 'ping'].includes(d.resourceType)) return { cancel: true };
    const owner = d.webContents && this.tabFor(d.webContents);
    const { top, on } = this.judge(d);

    const danger = this.dangers.check(d.url); // Before everything else, and also where Shields are off for the site.
    if (danger) {
      if (d.resourceType === 'mainFrame' && owner) owner.win.warn(owner.tab, d.url, danger);
      else this.stats.count('blocked', hostOf(d.url));
      return { cancel: true };
    }

    if (d.resourceType === 'mainFrame') {
      if (owner?.win.focusBlocks(d.url)) { owner.win.hold(owner.tab, d.url); return { cancel: true }; }
      if (d.method !== 'GET' || !on) return null;
      if (this.settings.get('shields.https') && !this.insecure.has(hostOf(d.url))) {
        const secure = upgradeHttps(d.url);
        if (secure) {
          if (owner) owner.tab.upgradedFrom = d.url;
          this.stats.count('https');
          return { redirectURL: secure };
        }
      }
      if (this.settings.get('shields.params')) {
        const clean = stripTracking(d.url);
        if (clean) { this.stats.count('params'); return { redirectURL: clean }; }
      }
      return null;
    }

    if (!on) return null;
    const verdict = this.shields.check(d, top);
    if (verdict) {
      this.stats.count('blocked', hostOf(d.url));
      if (owner) owner.win.countBlocked(owner.tab, hostOf(d.url));
    }
    return verdict;
  }

  applyWebRTC(wc) {
    wc.setWebRTCIPHandlingPolicy(this.settings.get('privacy.webrtc') ? 'default_public_interface_only' : 'default');
  }

  applyDns() {
    const servers = {
      quad9: 'https://dns.quad9.net/dns-query', mullvad: 'https://dns.mullvad.net/dns-query', cloudflare: 'https://cloudflare-dns.com/dns-query',
      custom: this.settings.get('privacy.dnsUrl'),
    };
    const mode = this.settings.get('privacy.dns');
    const server = servers[mode];
    if (mode === 'off' || mode === 'automatic') return app.configureHostResolver({ secureDnsMode: mode });
    if (!/^https:\/\/\S+$/.test(server)) return undefined; // Custom address still being typed.
    try { return app.configureHostResolver({ secureDnsMode: 'secure', secureDnsServers: [server] }); } catch (err) { return console.error(err); }
  }

  async clear(partitions) {
    await Promise.all(partitions.map((p) => {
      const ses = this.get(p);
      return Promise.all([ses.clearStorageData(), ses.clearCache(), ses.clearAuthCache(), ses.clearHostResolverCache()]);
    }));
  }
}
