// Reads RSS, Atom and JSON Feed. Feed text is untrusted: everything comes out as plain text and http(s) links.

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: '’', nbsp: ' ', hellip: '…', mdash: '—', ndash: '–', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“' };
const decode = (s) => s.replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (all, d, x, n) => {
  const code = d ? Number(d) : x ? parseInt(x, 16) : 0;
  return code ? (code < 0x110000 ? String.fromCodePoint(code) : '') : NAMED[n?.toLowerCase()] ?? all;
});
/** Entities are decoded once for XML and once for the HTML inside it. */
const plain = (s) => decode(decode(s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')).replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
const tag = (xml, name) => { const m = xml.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i')); return m ? plain(m[1]) : ''; };
function link(xml, base) {
  const atom = [...xml.matchAll(/<(?:atom:)?link\b([^>]*)>/gi)].map((m) => m[1]).filter((a) => /href=/i.test(a) && !/rel=["'](?!alternate)/i.test(a)).map((a) => decode(a.match(/href=["']([^"']*)/i)?.[1] ?? ''))[0];
  return web(tag(xml, 'link') || atom, base);
}
const web = (href, base) => { if (!href) return ''; try { const u = new URL(href, base); return /^https?:$/.test(u.protocol) ? u.href : ''; } catch { return ''; } };
const when = (s) => { const t = Date.parse(s); return Number.isFinite(t) ? t : null; };

/** @returns {{title: string, items: {id: string, title: string, url: string, at: number|null, about: string}[]}|null} */
export function parseFeed(text, base) {
  const body = text.replace(/^\uFEFF/, '').trimStart();
  if (body.startsWith('{')) {
    let f;
    try { f = JSON.parse(body); } catch { return null; }
    if (!Array.isArray(f?.items) || !String(f.version).includes('jsonfeed.org')) return null;
    return { title: plain(String(f.title ?? '')), items: f.items.slice(0, 100).map((i) => ({ id: String(i.id ?? i.url), title: plain(String(i.title ?? i.summary ?? i.content_text ?? '')).slice(0, 300), url: web(i.url ?? i.external_url, base), at: when(i.date_published), about: plain(String(i.summary ?? '')).slice(0, 300) })).filter((i) => i.url) };
  }
  if (!/<(rss|feed|rdf:RDF)\b/i.test(body.slice(0, 3000))) return null;
  const items = [...body.matchAll(/<(item|entry)\b[^>]*>([\s\S]*?)<\/\1>/gi)].slice(0, 100).map(([, , x]) => {
    const url = link(x, base) || web(tag(x, 'guid'), base);
    const about = tag(x, 'description') || tag(x, 'summary') || tag(x, 'content');
    return { id: tag(x, 'guid') || tag(x, 'id') || url, title: (tag(x, 'title') || about).slice(0, 300), url, at: when(tag(x, 'pubDate') || tag(x, 'published') || tag(x, 'updated') || tag(x, 'dc:date')), about: about.slice(0, 300) };
  }).filter((i) => i.url);
  return { title: tag(body.replace(/<(item|entry)\b[\s\S]*/i, ''), 'title'), items };
}
