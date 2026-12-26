// Collections: pages gathered under a name, with a note for each, to come back to together.
const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
const web = (u) => { try { return /^https?:$/.test(new URL(u).protocol) && u.length < 8000; } catch { return false; } };
export const MOST = 500; // pages in one

export const tidyItem = (x) => (web(x?.url) ? { id: str(x.id, 60) || crypto.randomUUID(), url: x.url, title: str(x.title, 300) || x.url, ...(str(x.note, 4000).trim() && { note: str(x.note, 4000) }), at: Number(x.at) || Date.now() } : null);
export function tidy(c) {
  if (!c || typeof c !== 'object') return null;
  return { id: str(c.id, 60) || crypto.randomUUID(), name: str(c.name, 100).trim(), ...(str(c.note, 10_000).trim() && { note: str(c.note, 10_000) }), changed: Number(c.changed) || Date.now(), items: (Array.isArray(c.items) ? c.items : []).slice(0, MOST).map(tidyItem).filter(Boolean) };
}
/** Two devices changed the same one: the newer wins, and pages only the other has are kept. */
export function join(a, b) {
  const [newer, older] = (a.changed ?? 0) >= (b.changed ?? 0) ? [a, b] : [b, a];
  const have = new Set(newer.items.map((x) => x.url));
  return { ...newer, items: [...newer.items, ...older.items.filter((x) => !have.has(x.url))].slice(0, MOST) };
}
/** As Markdown, which notes apps, documents and mail all take. */
export function asText(c, name = c.name) {
  const line = (s) => s.replace(/[\r\n]+/g, ' ').trim();
  return [`# ${line(name)}`, ...(c.note ? ['', c.note.trim()] : []), '', ...c.items.map((x) => `- [${line(x.title).replace(/([[\]])/g, '\\$1')}](${x.url.replace(/[()]/g, (p) => encodeURIComponent(p).replace('(', '%28').replace(')', '%29'))})${x.note ? `\n  ${line(x.note)}` : ''}`), ''].join('\n');
}
