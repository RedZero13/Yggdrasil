const unescape = (s) => s.replace(/&(amp|lt|gt|quot|#39|#x27|nbsp);/g, (_, n) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", '#x27': "'", nbsp: ' ' })[n]);
const escape = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/** Reads the bookmarks.html format every major browser exports. Folders become "Outer / Inner". */
export function parseBookmarksHtml(html) {
  const out = [];
  const path = [];
  let next = null; // The folder whose list comes next.
  for (const m of html.matchAll(/<H3([^>]*)>([\s\S]*?)<\/H3>|<A\s([^>]*)>([\s\S]*?)<\/A>|<(\/?)DL\b[^>]*>/gi)) {
    const words = (x) => unescape(x.replace(/<[^>]+>/g, '')).trim();
    if (m[2] !== undefined) next = /PERSONAL_TOOLBAR_FOLDER="true"/i.test(m[1]) ? '' : words(m[2]);
    else if (m[4] !== undefined) {
      const url = unescape(m[3].match(/HREF="([^"]+)"/i)?.[1] ?? '');
      const at = Number(m[3].match(/ADD_DATE="(\d+)"/i)?.[1] ?? 0) * 1000;
      const folder = path.filter(Boolean).join(' / ');
      if (/^https?:/i.test(url)) out.push({ url, title: words(m[4]) || url, ...(folder && { folder }), ...(at && { at }) });
    } else if (m[5]) path.pop();
    else { path.push(next); next = null; }
  }
  return out;
}

export function toBookmarksHtml(items) {
  const link = (b) => `<DT><A HREF="${escape(b.url)}" ADD_DATE="${Math.floor((b.at ?? 0) / 1000)}">${escape(b.title)}</A>`;
  const tree = { items: [], folders: new Map() };
  for (const b of items) {
    let node = tree;
    for (const name of (b.folder ?? '').split(' / ').filter(Boolean)) {
      if (!node.folders.has(name)) node.folders.set(name, { items: [], folders: new Map() });
      node = node.folders.get(name);
    }
    node.items.push(b);
  }
  const list = (node) => `<DL><p>\n${[...node.items.map(link), ...[...node.folders].map(([name, x]) => `<DT><H3>${escape(name)}</H3>\n${list(x)}`)].join('\n')}\n</DL><p>`;
  return `<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">\n<TITLE>Bookmarks</TITLE>\n${list(tree)}\n`;
}
