/** Bookmarks as the bar shows them: the loose ones first, then folders, which can hold folders. Names split on “ / ”. */
export function marksTree(bookmarks) {
  const root = { name: '', items: [], folders: [] };
  for (const b of bookmarks) {
    let node = root;
    for (const name of (b.folder ?? '').split(' / ').filter(Boolean)) {
      let next = node.folders.find((f) => f.name === name);
      if (!next) node.folders.push(next = { name, items: [], folders: [] });
      node = next;
    }
    node.items.push(b);
  }
  return root;
}

/** A folder's name as it's kept: no empty levels, no stray spaces. */
export const folderName = (text) => String(text ?? '').split('/').map((s) => s.trim()).filter(Boolean).join(' / ').slice(0, 300);
