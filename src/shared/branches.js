const DEEPEST = 3;

/**
 * Which tab grew from which, in the order they're listed. A tab hangs from its opener only while it still sits
 * among that opener's branches, so dragging one away simply detaches it.
 * @returns {{tab: object, depth: number, count: number, limbs: ('through'|'none'|'fork'|'end')[]}[]}
 */
export function branches(tabs, folded = new Set()) {
  const trail = [];
  const rows = tabs.map((tab) => {
    const at = tab.parent ? trail.findIndex((r) => r.tab.id === tab.parent) : -1;
    trail.length = Math.min(at + 1, DEEPEST);
    const row = { tab, depth: trail.length, count: 0, up: [...trail], limbs: [] };
    for (const r of trail) r.count++;
    trail.push(row);
    return row;
  });
  const shown = rows.filter((r) => !r.up.some((u) => folded.has(u.tab.id)));
  const open = []; // For each depth, whether another branch follows further down.
  for (const row of shown.toReversed()) {
    for (let d = 1; d <= row.depth; d++) row.limbs.push(d === row.depth ? (open[d] ? 'fork' : 'end') : open[d] ? 'through' : 'none');
    open.length = row.depth + 1;
    open[row.depth] = true;
  }
  return shown.map(({ up, ...row }) => row);
}

/**
 * The sidebar's rows: groups where their first tab sits, with their tabs beneath, and everything else as branches.
 * A folded group still shows the tab in use.
 */
export function outline(tabs, groups = [], folded = new Set(), active = null) {
  const byId = new Map(groups.map((g) => [g.id, g]));
  const rows = [];
  let run = [];
  const flush = () => { rows.push(...branches(run, folded)); run = []; };
  const done = new Set();
  for (const t of tabs) {
    const group = byId.get(t.group);
    if (!group) { run.push(t); continue; }
    if (done.has(group.id)) continue;
    done.add(group.id);
    flush();
    const mine = tabs.filter((x) => x.group === group.id);
    rows.push({ group, count: mine.length });
    const shown = group.folded ? mine.filter((x) => x.id === active) : mine;
    rows.push(...branches(shown, folded).map((r) => ({ ...r, in: group })));
  }
  flush();
  return rows;
}
