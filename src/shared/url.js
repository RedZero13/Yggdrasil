// Pure URL logic: address-bar parsing, tracking-parameter removal, HTTPS upgrades, site identity.
import { parse } from 'tldts';
import { ENGINES } from './engines.js';

export { ENGINES };

/** Custom engines are written one per line in settings: `bang Name https://…%s` */
export function parseCustomEngines(text = '') {
  return text.split('\n').flatMap((line) => {
    const m = line.trim().match(/^(\S+)\s+(.+?)\s+(https?:\/\/\S*%s\S*)$/);
    return m ? [{ id: `custom:${m[1]}`, bang: m[1].replace(/^!/, ''), name: m[2], url: m[3] }] : [];
  });
}

export const searchUrl = (engine, query) => engine.url.replace('%s', () => encodeURIComponent(query));

const LOCAL_TLDS = /(^|\.)(localhost|local|test|internal|lan|home\.arpa|onion|example|invalid)$/;

/** Hosts where TLS usually can't exist, so HTTPS upgrades would only break them. */
export function isLocalHost(host) {
  const h = host.replace(/^\[|\]$/g, '').replace(/\.$/, '');
  return LOCAL_TLDS.test(h) || !!parse(h, { detectIp: true }).isIp || !h.includes('.');
}

/** Turn whatever was typed into a destination. */
export function parseInput(raw, { engines = ENGINES, engineId = 'duckduckgo' } = {}) {
  const text = raw.trim();
  if (!text) return null;
  const fallback = engines.find((e) => e.id === engineId) ?? engines[0];
  const search = (engine, query) => ({ type: 'search', engine, query, url: searchUrl(engine, query) });

  const bang = text.match(/^!(\S+)\s+(.+)$/) ?? text.match(/^(.+)\s+!(\S+)$/)?.toSpliced(1, 2, text.split(/\s+/).at(-1).slice(1), text.replace(/\s+!\S+$/, ''));
  if (bang) {
    const engine = engines.find((e) => e.bang === bang[1]);
    if (engine) return search(engine, bang[2]);
  }
  if (/^(https?|file|view-source):/i.test(text)) {
    try { return { type: 'url', url: new URL(text).href }; } catch { return search(fallback, text); }
  }
  if (text === 'about:blank') return { type: 'url', url: text };
  if (/\s/.test(text)) return search(fallback, text);

  // Bare host, optionally with port and path. Anything else (javascript:, mailto:, words) is a search.
  const m = text.match(/^(\[[0-9a-f:]+\]|[^\s/:?#@]+)(:\d{1,5})?([/?#].*)?$/i);
  if (m) {
    const info = parse(m[1]);
    const local = m[1] === 'localhost' || info.isIp || (LOCAL_TLDS.test(m[1]) && m[1].includes('.')) || (m[2] && !m[1].includes('.'));
    if (local || (info.domain && (info.isIcann || info.isPrivate))) {
      // "1.5" parses as a host in the URL standard; nobody means that.
      if (!/^\d+(\.\d+)?$/.test(m[1])) {
        try { return { type: 'url', url: new URL(`${local ? 'http' : 'https'}://${text}`).href }; } catch { /* search */ }
      }
    }
  }
  return search(fallback, text);
}

const TRACKING = new Set(('fbclid gclid gclsrc dclid gbraid wbraid msclkid yclid twclid ttclid igshid igsh li_fat_id mc_eid mc_cid '
  + 'mkt_tok _hsenc _hsmi __hssc __hstc __hsfp hsCtaTracking vero_id vero_conv oly_anon_id oly_enc_id rb_clickid s_cid '
  + 'wickedid _openstat epik srsltid ml_subscriber ml_subscriber_hash guccounter guce_referrer guce_referrer_sig').split(' '));
/** The same names as one pattern, for the phone app's own code. */
export const TRACKING_NAMES = `utm_.*|${[...TRACKING].join('|')}`;

/** Returns a cleaned URL, or null when there was nothing to remove. */
export function stripTracking(href) {
  if (!href.includes('?')) return null;
  let url;
  try { url = new URL(href); } catch { return null; }
  // Edit the raw query so untouched parameters keep their exact encoding.
  const parts = url.search.slice(1).split('&');
  const kept = parts.filter((p) => {
    const name = p.split('=')[0];
    return !(TRACKING.has(name) || /^utm_/i.test(name));
  });
  if (kept.length === parts.length) return null;
  url.search = kept.length ? `?${kept.join('&')}` : '';
  return url.href;
}

/** Returns the https:// version, or null when the URL should be left alone. */
export function upgradeHttps(href) {
  if (!href.startsWith('http://')) return null;
  let url;
  try { url = new URL(href); } catch { return null; }
  if (url.port || isLocalHost(url.hostname)) return null;
  url.protocol = 'https:';
  return url.href;
}

export function hostOf(href) {
  try { return new URL(href).hostname; } catch { return ''; }
}

/** Registrable domain (example.co.uk), falling back to the host for IPs and local names. */
export function siteOf(href) {
  const host = hostOf(href);
  return host && (parse(host, { allowPrivateDomains: true }).domain ?? host);
}

export function isThirdParty(url, topUrl) {
  const a = siteOf(url);
  const b = siteOf(topUrl);
  return !!a && !!b && a !== b;
}

/**
 * Office and document suites spread one product over several domains. A workbook in SharePoint, for example, is drawn
 * by officeapps.live.com and signed in by microsoftonline.com. Inside a suite, those count as the same site for cookies.
 */
const SUITES = [
  ['sharepoint.com', 'officeapps.live.com', 'office.com', 'office.net', 'microsoftonline.com', 'onedrive.live.com', 'live.com', 'microsoft365.com', 'cloud.microsoft', 'svc.ms', 'teams.microsoft.com'],
  ['docs.google.com', 'drive.google.com', 'googleusercontent.com', 'accounts.google.com', 'apis.google.com', 'clients6.google.com'],
];
const under = (host, list) => list.some((d) => host === d || host.endsWith(`.${d}`));
export function sameSuite(url, topUrl) {
  const [a, b] = [hostOf(url), hostOf(topUrl)];
  return SUITES.some((s) => under(a, s) && under(b, s));
}

/** Does `href` fall under one of these domains (or a subdomain)? */
export function matchesDomain(href, domains) {
  const host = hostOf(href);
  return !!host && domains.some((d) => host === d || host.endsWith(`.${d}`));
}

export const domainList = (text = '') => text.split(/[\s,]+/).map((d) => d.trim().toLowerCase().replace(/^(https?:\/\/)?(www\.)?/, '').replace(/\/.*$/, '')).filter(Boolean);
