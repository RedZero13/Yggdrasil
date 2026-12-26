// Arc keeps its spaces, folders and pinned tabs in a file of its own and not among Chromium's bookmarks. Its makers never
// described it, so whatever doesn't look as expected is left out rather than guessed at.
const web = (u) => typeof u === 'string' && /^https?:\/\//i.test(u);
const list = (x) => (Array.isArray(x) ? x : []);
const things = (x) => new Map(list(x).filter((i) => typeof i?.id === 'string').map((i) => [i.id, i]));

/** @param json what StorableSidebar.json holds. @returns bookmarks with a folder for each space, or null if it's something else */
export function parseArcSidebar(json) {
  const parts = list(json?.sidebar?.containers).filter((c) => Array.isArray(c?.items));
  if (!parts.length) return null;
  const out = [];
  for (const part of parts) {
    const items = things(part.items);
    const seen = new Set();
    const walk = (id, folder, depth = 0) => {
      const x = items.get(id);
      if (!x || seen.has(id) || depth > 50) return;
      seen.add(id);
      const tab = x.data?.tab;
      if (web(tab?.savedURL)) out.push({ url: tab.savedURL, title: String(x.title || tab.savedTitle || tab.savedURL), folder, at: 0 });
      const named = depth && x.title && !tab ? [folder, String(x.title)].filter(Boolean).join(' / ') : folder;
      for (const c of list(x.childrenIds)) walk(c, named, depth + 1);
    };
    for (const space of things(part.spaces).values()) {
      const name = String(space.title || 'Arc');
      const ids = list(space.containerIDs); // 'pinned', its id, 'unpinned', its id, in either order
      const after = (word) => ids[ids.indexOf(word) + 1];
      if (ids.includes('pinned')) walk(after('pinned'), name);
      if (ids.includes('unpinned')) walk(after('unpinned'), `${name} / Open tabs`);
    }
    for (const id of list(part.topAppsContainerIDs)) if (typeof id === 'string') walk(id, 'Arc favourites');
  }
  return out;
}

/** The list Arc itself exports: links in Markdown under a heading for each space. */
export function parseArcExport(text) {
  const out = [];
  const under = [];
  for (const line of text.split('\n')) {
    const head = /^(#{1,6})\s+(.+?)\s*$/.exec(line);
    if (head) { under.length = head[1].length - 1; under[head[1].length - 1] = head[2]; continue; }
    for (const [, title, url] of line.matchAll(/\[((?:\\.|[^\]\\])*)\]\((https?:\/\/(?:[^\s()]|\([^\s()]*\))+)\)/g)) out.push({ url, title: title.replace(/\\(.)/g, '$1') || url, folder: under.filter(Boolean).join(' / '), at: 0 });
  }
  return out.length ? out : null;
}
