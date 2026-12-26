/** The id in a Chrome Web Store address, or a bare id. */
export function storeId(text) {
  const s = String(text ?? '').trim();
  if (/^[a-p]{32}$/.test(s)) return s;
  try {
    const u = new URL(s);
    const old = u.hostname === 'chrome.google.com' && u.pathname.startsWith('/webstore/');
    if (u.hostname !== 'chromewebstore.google.com' && !old) return null;
    return u.pathname.match(/\/detail\/(?:[^/]+\/)?([a-p]{32})(?:\/|$)/)?.[1] ?? null;
  } catch { return null; }
}

const WORDS = {
  tabs: 'see your open tabs', history: 'read and change your history', bookmarks: 'read and change bookmarks', downloads: 'manage downloads', cookies: 'read and change cookies',
  nativeMessaging: 'talk to other apps on this computer', clipboardRead: 'read what you copy', geolocation: 'know your location', management: 'manage other extensions',
  proxy: 'change your proxy', privacy: 'change privacy settings', debugger: 'fully control pages', webNavigation: 'see which pages you visit', notifications: 'show notifications',
  webRequest: 'see the addresses that pages load', declarativeNetRequest: 'block parts of pages', sessions: 'see recently closed tabs', browsingData: 'clear browsing data',
};
const EVERYWHERE = /^(<all_urls>|\*:\/\/\*\/|https?:\/\/\*\/)/;

const hostsOf = (m) => [...new Set([...(m.host_permissions ?? []), ...(m.permissions ?? []).filter((p) => typeof p === 'string' && (p.includes('://') || p === '<all_urls>')), ...(m.content_scripts ?? []).flatMap((c) => c.matches ?? [])])];

/** What an extension will be able to do, most serious first. */
export function abilities(manifest) {
  const hosts = hostsOf(manifest);
  const sites = [...new Set(hosts.filter((h) => !EVERYWHERE.test(h)).map((h) => h.replace(/^[^:]+:\/\/(\*\.)?/, '').replace(/\/.*$/, '')))];
  const pages = hosts.some((h) => EVERYWHERE.test(h)) ? 'read and change everything on every site you visit'
    : sites.length ? `read and change everything on ${sites.length > 3 ? `${sites.slice(0, 3).join(', ')} and ${sites.length - 3} more sites` : sites.join(', ')}` : null;
  return [pages, ...(manifest.permissions ?? []).map((p) => WORDS[p])].filter(Boolean);
}

/** True if `next` can do something `old` couldn't, so the user has to agree again. */
export function wantsMore(old, next) {
  const had = new Set(abilities(old));
  return abilities(next).some((a) => !had.has(a));
}

const MISSING = { webRequestBlocking: 'block or change requests', userScripts: 'run user scripts', debugger: 'debug pages', tts: 'speak', readingList: 'use the reading list' };
/** Things it asks for that Yggdrasil can't give it. */
export const missing = (manifest) => [...new Set((manifest.permissions ?? []).map((p) => MISSING[p]).filter(Boolean))];

export function compareVersions(a, b) {
  const [x, y] = [a, b].map((v) => String(v).split('.').map(Number));
  for (let i = 0; i < 4; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
  return 0;
}
