// Turns the filter lists into the rules that WebKit takes. On an iPhone or iPad the system does the blocking, before a
// page's own code runs, and never tells the app what a page asked for. So everything has to be decided beforehand.
// Used when the app is built, and again in the app when newer lists arrive.

const TRUE = new Set(['true', 'env_safari', 'env_mobile', 'cap_user_stylesheet', 'ext_ublock']);
const TOP = { 'url-filter': '.*', 'resource-type': ['document'], 'load-context': ['top-frame'] };
/** What rules may name with google.*, as WebKit has no way to say "any ending". */
const ENDINGS = 'com net org io co info tv me to in co.in co.uk uk de fr es it nl be at ch pl pt se no dk fi ie cz hu ro gr ru ua com.tr com.br com.ar com.mx mx ca com.au co.nz co.jp jp co.kr com.sg co.id com.my com.ph co.th com.vn com.hk com.tw co.za com.sa ae'.split(' ');
const KINDS = { script: 'script', image: 'image', stylesheet: 'style-sheet', css: 'style-sheet', xmlhttprequest: 'fetch', xhr: 'fetch', media: 'media', font: 'font', other: 'other', object: 'other', 'object-subrequest': 'other', websocket: 'websocket', ping: 'ping', beacon: 'ping', popup: 'popup', popunder: 'popup', subdocument: 'frame', frame: 'frame' };
const EVERY = ['script', 'image', 'style-sheet', 'fetch', 'media', 'font', 'other', 'websocket', 'ping', 'frame'];
/** Selectors that only a script could follow. */
const BEYOND = /:(-abp|has-text|matches-|upward|remove|style|xpath|min-text|others|watch-attr|contains|if|nth-ancestor|spath|shadow)/;
/** Ordinary enough that they can share one rule. A single bad selector would lose the others with it. */
const PLAIN = /^[\w\s.#>+~*="'()[\]^$|:/%-]+$/;
const PSEUDO = /:(?!(not|is|where|first-child|last-child|nth-child|nth-of-type|first-of-type|last-of-type|only-child|empty|root)\b)/;

/** Lines for this kind of browser only, without comments. */
export function* linesOf(text) {
  const inside = []; // Whether each !#if around this line holds.
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    if (line[0] === '!') {
      if (line.startsWith('!#if')) inside.push(line.slice(4).split('||').some((part) => part.split('&&').every((x) => { const t = x.replace(/[\s()]/g, ''); return t[0] === '!' ? !TRUE.has(t.slice(1)) : TRUE.has(t); })));
      else if (line.startsWith('!#else') && inside.length) inside.push(!inside.pop());
      else if (line.startsWith('!#endif')) inside.pop();
      continue;
    }
    if (inside.includes(false) || line[0] === '[' || /^#(\s|$)/.test(line)) continue;
    yield line;
  }
}

const ascii = (s) => { for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) > 126 || s.charCodeAt(i) < 32) return false; return true; };
/** Names as WebKit wants them: lower case, and with a star to take in what's below. */
function sites(names) {
  const out = [];
  for (const name of names) {
    if (!name || name[0] === '/' || name.includes('>>')) return null; // A pattern for addresses, or a rule for frames in frames.
    let n = name.toLowerCase();
    if (!ascii(n)) { try { n = new URL(`https://${n}`).hostname; } catch { return null; } }
    if (n.endsWith('.*')) for (const e of ENDINGS) out.push(`*${n.slice(0, -1)}${e}`); else if (/^[a-z0-9._-]+$/.test(n)) out.push(`*${n}`); else return null;
  }
  return out;
}

const HOST = /^[a-z0-9_-]+(\.[a-z0-9_-]+)+$/;
const START = '^[^:]+://+([^:/]+\\.)?';
const quote = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&').replaceAll('\\/', '/');

/** An address pattern in WebKit's small kind of regular expression, or null if it can't be said in one. */
export function pattern(text) {
  if (text.length > 2 && text[0] === '/' && text.endsWith('/')) {
    const s = text.slice(1, -1).replaceAll('\\/', '/').replaceAll('\\d', '[0-9]').replaceAll('\\w', '[a-zA-Z0-9_]');
    return !ascii(s) || /[|{}]|\\[a-zA-Z0-9]|\(\?|[*+?]\?|\[[^\]]*\[/.test(s) ? null : s;
  }
  let s = text; let from = ''; let end = '';
  if (s.startsWith('||')) { from = START; s = s.slice(2); } else if (s[0] === '|') { from = '^'; s = s.slice(1); }
  if (s.endsWith('|')) { end = '$'; s = s.slice(0, -1); }
  s = s.replace(/^\*+/, () => { from = ''; return ''; }).replace(/\*+$/, () => { end = ''; return ''; });
  if (!ascii(s)) return null;
  if (!s) return from || end ? null : '.*';
  const last = s.endsWith('^') && !end; // It also stands for the end of the address, which a host alone never is.
  if (last) s = s.slice(0, -1);
  const body = s.split(/(\*+|\^)/).map((p) => (p === '^' ? '[^a-zA-Z0-9_.%-]' : p[0] === '*' ? '.*' : quote(p))).join('');
  return from + body + (last ? (HOST.test(s) && from === START ? '[/:]' : '([^a-zA-Z0-9_.%-].*)?$') : end);
}

/** Where the options start. Some options hold patterns of their own, with a $ in them, so it's the first that could be it. */
function optionsAt(s) {
  if (s[0] === '/' && s.endsWith('/') && s.length > 1 && !/\/\$[a-z0-9~_-]+(=|,)/i.test(s)) return -1;
  return s.search(/\$~?[a-z0-9_-]+(=|,|$)/i);
}

/** One network rule: { rules, allowed, important }, { plain } or { open } for sites to leave be, or null if WebKit can't do it. */
export function network(line) {
  const allowed = line.startsWith('@@');
  let text = allowed ? line.slice(2) : line;
  const kinds = new Set(); const not = new Set();
  let third; let only = []; let except = []; let important = false; let exact = false; let page = false;
  const cut = optionsAt(text);
  if (cut >= 0) {
    const options = text.slice(cut + 1).split(/,(?=~?[a-z0-9_-]+(?:=|,|$))/);
    text = text.slice(0, cut);
    for (const o of options) {
      const [name] = o.split('=', 1);
      const value = o.slice(name.length + 1);
      if (['third-party', '3p', '~first-party', '~1p'].includes(name)) third = true;
      else if (['~third-party', '~3p', 'first-party', '1p'].includes(name)) third = false;
      else if (name === 'important') important = true;
      else if (name === 'match-case') exact = true;
      else if (name === 'domain' || name === 'from') { const all = value.split('|').filter(Boolean); only = all.filter((d) => d[0] !== '~'); except = all.filter((d) => d[0] === '~').map((d) => d.slice(1)); } else if (['generichide', 'ghide', 'elemhide', 'ehide'].includes(name)) {
        const host = /^\|\|([a-z0-9._-]+)[\^/|]*$/i.exec(text)?.[1];
        return allowed && host ? { [name[0] === 'g' ? 'plain' : 'bare']: host } : null;
      } else if (name === 'all') { for (const k of EVERY) kinds.add(k); kinds.add('popup'); } else if (['document', 'doc'].includes(name)) page = true;
      else if (['redirect', 'rewrite', 'empty', 'mp4'].includes(name) || /^_+$/.test(name)) { /* Blocked all the same. */ } else {
        const kind = KINDS[name.replace(/^~/, '')];
        if (!kind) return null; // Something newer, or that only a script can do.
        (name[0] === '~' ? not : kinds).add(kind);
      }
    }
  }
  if (page && !kinds.size) { // A whole site to leave be, or a page to stop, which the list of dangerous sites does.
    const host = /^\|\|([a-z0-9._-]+)[\^/|]*$/i.exec(text)?.[1];
    return allowed && host ? { open: host } : null;
  }
  if (!text && !only.length) return null;
  const filter = pattern(exact || text[0] === '/' ? text : text.toLowerCase());
  if (!filter || filter.length > 900) return null;
  const trigger = { 'url-filter': filter };
  if (exact) trigger['url-filter-is-case-sensitive'] = true;
  if (third !== undefined) trigger['load-type'] = [third ? 'third-party' : 'first-party'];
  if (only.length) {
    // WebKit takes sites to include or to leave out, not both. Leaving the rule out is safer than blocking too much.
    if (except.some((e) => only.some((o) => e.endsWith(`.${o}`) || o.endsWith('.*')))) return null;
    const on = sites(only); if (!on) return null; trigger['if-domain'] = on;
  } else if (except.length) { const off = sites(except); if (!off) return null; trigger['unless-domain'] = off; }
  const action = { type: allowed ? 'ignore-previous-rules' : 'block' };
  const types = kinds.size ? [...kinds].filter((k) => !not.has(k)) : not.size ? EVERY.filter((k) => !not.has(k)) : null;
  const rules = [];
  if (!types) rules.push({ trigger, action });
  else {
    const rest = types.filter((k) => k !== 'frame');
    if (rest.length) rules.push({ trigger: { ...trigger, 'resource-type': rest }, action });
    if (types.includes('frame')) rules.push({ trigger: { ...trigger, 'resource-type': ['document'], 'load-context': ['child-frame'] }, action });
  }
  return { rules, allowed, important };
}

const HIDES = /^([^#]*)#(@?)#(.+)$/;
const isHiding = (line) => /#@?[?$%]?#[^\s]/.test(line) && !/^(\|\||@@)/.test(line);

/**
 * All the lists at once, as what one allows another blocks.
 * @param texts the lists by group, such as { ads, trackers }
 * @returns { rules: { 'ads-block': [...], 'ads-hide': [...] }, scripts: { on, off } }
 */
export function contentRules(texts) {
  const broken = new Set();
  const lists = Object.entries(texts).map(([group, text]) => {
    const net = []; const hide = [];
    for (const line of linesOf(text)) {
      if (isHiding(line)) hide.push(line);
      else if (line.includes('badfilter')) broken.add(line.replace(',badfilter', '').replace('badfilter,', '').replace(/\$badfilter$/, ''));
      else net.push(line);
    }
    return { group, net, hide };
  });
  const rules = {}; const allow = []; const plain = new Set(); const bare = new Set(); const open = new Set();
  const always = {};
  for (const { group, net } of lists) {
    const block = []; const last = []; const seen = new Set();
    for (const line of net) {
      if (broken.has(line) || seen.has(line)) continue;
      seen.add(line);
      const r = network(line);
      if (!r) continue;
      if (r.plain) plain.add(r.plain); else if (r.bare) bare.add(r.bare); else if (r.open) open.add(r.open);
      else (r.allowed ? allow : r.important ? last : block).push(...r.rules);
    }
    rules[`${group}-block`] = block; always[group] = last;
  }
  const leave = (hosts) => (hosts.size ? [{ trigger: { 'url-filter': '.*', 'if-domain': [...hosts].map((h) => `*${h}`) }, action: { type: 'ignore-previous-rules' } }] : []);
  for (const { group } of lists) {
    const all = rules[`${group}-block`];
    if (!all.length && !always[group].length) { delete rules[`${group}-block`]; continue; }
    // Rules only undo what came before them in their own list, so each list carries every exception. The page itself always opens.
    rules[`${group}-block`] = [...all, ...allow, ...always[group], ...leave(open), { trigger: TOP, action: { type: 'ignore-previous-rules' } }];
  }

  const scripts = { on: {}, off: {} };
  const never = new Set(); const notOn = new Map();
  const hiding = lists.map(({ group, hide }) => ({ group, found: hide.flatMap((line) => {
    const m = HIDES.exec(line);
    if (!m) return [];
    const [, where, undo, what] = m;
    const js = /^\+js\((.*)\)$/.exec(what);
    if (js) {
      for (const part of where.split(',')) {
        const site = part.trim(); const no = site[0] === '~';
        if (!site || site[0] === '/' || site.includes('>>') || !js[1]) continue;
        const to = !!undo !== no ? scripts.off : scripts.on;
        (to[site.replace(/^~/, '')] ??= []).push(js[1]);
      }
      return [];
    }
    if (what[0] === '^' || what.startsWith('+js') || BEYOND.test(what) || /[{}\\]/.test(what) || !ascii(what)) return [];
    const names = where.split(',').map((x) => x.trim()).filter(Boolean);
    if (undo) { if (!names.length) never.add(what); else { const at = notOn.get(what) ?? notOn.set(what, new Set()).get(what); for (const n of names) if (n[0] !== '~') at.add(n); } return []; }
    return [{ what, on: names.filter((n) => n[0] !== '~'), off: names.filter((n) => n[0] === '~').map((n) => n.slice(1)) }];
  }) }));
  for (const { group, found } of hiding) {
    const everywhere = []; const alone = []; const bySite = new Map(); const seen = new Set();
    const rule = (selector, trigger = {}) => ({ trigger: { 'url-filter': '.*', ...trigger }, action: { type: 'css-display-none', selector } });
    const isPlain = (s) => PLAIN.test(s) && !PSEUDO.test(s);
    for (const { what, on, off } of found) {
      if (never.has(what)) continue;
      const undone = notOn.get(what);
      if (!on.length) {
        if (seen.has(what)) continue;
        seen.add(what);
        const leaveOut = sites([...off, ...(undone ?? [])]);
        if (!leaveOut) continue;
        if (leaveOut.length) alone.push(rule(what, { 'unless-domain': leaveOut })); else if (isPlain(what)) everywhere.push(what); else alone.push(rule(what));
        continue;
      }
      const left = undone ? on.filter((n) => !undone.has(n)) : on;
      if (!left.length || off.length) continue;
      const key = left.sort().join(',');
      const at = bySite.get(key) ?? bySite.set(key, { on: left, plain: new Set(), odd: new Set() }).get(key);
      (isPlain(what) ? at.plain : at.odd).add(what);
    }
    const general = [...alone];
    for (let i = 0; i < everywhere.length; i += 100) general.push(rule(everywhere.slice(i, i + 100).join(',')));
    const special = [];
    for (const { on, plain: easy, odd } of bySite.values()) {
      const at = sites(on);
      if (!at) continue;
      if (easy.size) special.push(rule([...easy].join(','), { 'if-domain': at }));
      for (const s of odd) special.push(rule(s, { 'if-domain': at }));
    }
    if (general.length + special.length) rules[`${group}-hide`] = [...general, ...leave(plain), ...special, ...leave(new Set([...bare, ...open]))];
  }
  return { rules, scripts };
}
