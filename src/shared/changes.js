// What changed between two readings of a page, in words. Rules only: nothing here guesses at meaning.
// A reading is a list of [text, isHeading] lines in page order.

const MONEY = /(?:[$€£¥₹₩]|\b(?:USD|EUR|GBP|INR|AUD|CAD|Rs\.?)\s?)\s?\d[\d,. ]*\d|(?:[$€£¥₹₩])\s?\d|\d[\d,. ]*\d?\s?(?:€|£|zł|kr\b|USD\b|EUR\b|GBP\b|INR\b)/gi;
const NUMBER = /\d[\d,.]*\d|\d/g;
const AGO = /\b(?:\d+|an?|a few|one)\s*(?:s|sec|second|m|min|minute|h|hr|hour|d|day|w|week|mo|month|y|yr|year)s?\.?\s+ago\b|\bjust now\b|\byesterday\b/gi;
const STOCK = [
  [/\b(?:out of stock|sold out|currently unavailable|not available|unavailable|no longer available)\b/i, false],
  [/\b(?:in stock|back in stock|available now|add to (?:cart|basket|bag)|buy now)\b/i, true],
];

const tidy = (s) => s.replace(/\s+/g, ' ').trim();
/** Lines that only differ in "5 minutes ago" are the same line. */
const same = (s) => tidy(s.replace(AGO, 'ago')).toLowerCase();
/** The line with its numbers blanked, so a view counter keeps its shape. */
export const shapeOf = (s) => same(s).replace(NUMBER, '#');
const cut = (s, n = 90) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const stock = (s) => STOCK.find(([re]) => re.test(s))?.[1];
const amount = (s) => {
  let n = s.replace(/[^\d.,]/g, '');
  if (/,\d{2}$/.test(n)) n = n.replace(/\./g, '').replace(',', '.'); // 1.299,00
  return Number(n.replace(/,/g, ''));
};
const words = (s) => new Set(same(s).split(/[^\p{L}\p{N}#]+/u).filter(Boolean));
function alike(a, b) {
  if (shapeOf(a) === shapeOf(b)) return 1;
  const [x, y] = [words(a), words(b)];
  let both = 0;
  for (const w of x) if (y.has(w)) both++;
  return (2 * both) / (x.size + y.size || 1);
}

/** Longest common run of lines, after setting aside the ends that match. */
function hunks(a, b) {
  const [ka, kb] = [a.map((l) => same(l[0])), b.map((l) => same(l[0]))];
  let start = 0;
  while (start < a.length && start < b.length && ka[start] === kb[start]) start++;
  let [ea, eb] = [a.length, b.length];
  while (ea > start && eb > start && ka[ea - 1] === kb[eb - 1]) { ea--; eb--; }
  const [n, m] = [ea - start, eb - start];
  const out = [];
  let hunk = null;
  const put = (side, line, at) => { hunk ??= { gone: [], come: [], at }; hunk[side].push(line); };
  const close = () => { if (hunk) out.push(hunk); hunk = null; };
  if (n * m > 6_000_000) { // Too different to line up. Compare as sets.
    const [sa, sb] = [new Set(ka), new Set(kb)];
    for (let i = start; i < ea; i++) if (!sb.has(ka[i])) put('gone', a[i], start);
    for (let j = start; j < eb; j++) if (!sa.has(kb[j])) put('come', b[j], j);
    close();
    return out;
  }
  const w = m + 1;
  const len = new Uint16Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) len[i * w + j] = ka[start + i] === kb[start + j] ? len[(i + 1) * w + j + 1] + 1 : Math.max(len[(i + 1) * w + j], len[i * w + j + 1]);
  let [i, j] = [0, 0];
  while (i < n || j < m) {
    if (i < n && j < m && ka[start + i] === kb[start + j]) { close(); i++; j++; }
    else if (j >= m || (i < n && len[(i + 1) * w + j] >= len[i * w + j + 1])) put('gone', a[start + i++], start + j);
    else { put('come', b[start + j], start + j); j++; }
  }
  close();
  return out;
}

/** The nearest line above that says what this part of the page is about. */
function subject(lines, at) {
  for (let i = at - 1; i >= 0 && i > at - 40; i--) if (lines[i][1]) return lines[i][0];
  for (let i = at - 1; i >= 0 && i > at - 4; i--) if (/\p{L}{3}/u.test(lines[i][0])) return lines[i][0];
  return '';
}

function describe(was, now, about) {
  const [pa, pb] = [was.match(MONEY) ?? [], now.match(MONEY) ?? []];
  const k = pa.length === pb.length ? pa.findIndex((p, i) => tidy(p) !== tidy(pb[i])) : -1;
  if (k >= 0 && amount(pa[k]) && amount(pb[k])) {
    const [from, to] = [tidy(pa[k]), tidy(pb[k])];
    const label = cut(tidy(now.replace(MONEY, '').replace(/^\W+|[\s:–—-]+$/gu, '')) || about || 'Price', 60);
    const by = Math.round((amount(to) / amount(from) - 1) * 100);
    const moved = amount(to) === amount(from) ? '' : by ? `, ${by < 0 ? 'down' : 'up'} ${Math.abs(by)}%` : amount(to) < amount(from) ? ', slightly down' : ', slightly up';
    return { kind: 'price', down: amount(to) < amount(from), text: `${label}: ${from} → ${to}${moved}` };
  }
  const [sa, sb] = [stock(was), stock(now)];
  if (sa !== undefined && sb !== undefined && sa !== sb) return { kind: 'stock', text: `${about ? `${cut(about, 60)}: ` : ''}${sb ? 'now available' : 'no longer available'} (“${cut(now, 50)}”)` };
  const [na, nb] = [was.match(NUMBER) ?? [], now.match(NUMBER) ?? []];
  if (shapeOf(was) === shapeOf(now) && na.length === nb.length) {
    const i = na.findIndex((x, n) => x !== nb[n]);
    const label = tidy(now.replace(NUMBER, ' ').replace(/^\W+|\W+$/gu, ''));
    if (na.filter((x, n) => x !== nb[n]).length === 1) return { kind: 'number', text: `${cut(label.length > 2 ? label : about || 'A number', 60)}: ${na[i]} → ${nb[i]}` };
  }
  return { kind: 'text', text: now.length + was.length < 130 ? `“${was}” became “${now}”` : `Reworded: “${cut(now, 120)}”` };
}

const MOST = 300;
const RANK = ['price', 'stock', 'heading', 'number', 'added', 'text', 'gone'];

/**
 * @param {[string, boolean][]} before
 * @param {[string, boolean][]} after
 * @param {Iterable<string>} noise shapes of lines that change on every visit
 * @returns {{kind: string, text: string, now?: string, was?: string, under: string, down?: boolean}[]} most telling first
 */
export function compare(before, after, noise = []) {
  const skip = new Set(noise);
  const [had, has] = [new Set(before.map((l) => same(l[0]))), new Set(after.map((l) => same(l[0])))];
  const out = [];
  for (const { gone, come, at } of hunks(before, after)) {
    const about = subject(after, at);
    // A line that turns up elsewhere has moved, which isn't news.
    const old = gone.filter(([t]) => !has.has(same(t)) && !skip.has(shapeOf(t)));
    for (const [t, heading] of come) {
      if (out.length >= MOST) break;
      if (had.has(same(t)) || skip.has(shapeOf(t))) continue;
      let best = -1;
      let score = 0.45;
      old.slice(0, 40).forEach(([o], i) => { const s = stock(o) !== undefined && stock(t) !== undefined ? 0.9 : alike(o, t); if (s > score) { score = s; best = i; } });
      if (best < 0) { out.push({ kind: heading ? 'heading' : 'added', text: `New: “${cut(t, 120)}”`, now: t, under: about }); continue; }
      const [[was]] = old.splice(best, 1);
      out.push({ ...describe(was, t, about), was, now: t, under: about });
    }
    for (const [t] of old.slice(0, MOST)) out.push({ kind: 'gone', text: `Gone: “${cut(t, 120)}”`, was: t, under: about });
  }
  return out.map((c, i) => ({ c, i })).sort((x, y) => RANK.indexOf(x.c.kind) - RANK.indexOf(y.c.kind) || x.i - y.i).map(({ c }) => c);
}

/** Is this what the person asked to hear about? `when` is any, appears, gone or drop. */
export function wanted(changes, { when = 'any', text = '' }, before, after) {
  if (!changes.length) return false;
  const has = (lines) => lines.some(([t]) => t.toLowerCase().includes(text.toLowerCase()));
  if (when === 'appears') return !!text && !has(before) && has(after);
  if (when === 'gone') return !!text && has(before) && !has(after);
  if (when === 'drop') return changes.some((c) => c.kind === 'price' && c.down);
  return true;
}
