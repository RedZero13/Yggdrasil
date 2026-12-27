// Kept files can be damaged, or come from a version that wrote them differently. Dependency-free: the phone app loads this too.
/** What sort of value it is, telling lists and nothing from objects. */
export const kind = (v) => (v === null ? 'null' : Array.isArray(v) ? 'list' : typeof v);
/** What was read, with anything of the wrong kind replaced: other code may count on lists being lists. */
export function mend(data, fallback) {
  if (kind(data) !== kind(fallback)) return structuredClone(fallback);
  if (Array.isArray(data)) return data.filter((x) => x !== null);
  if (kind(data) !== 'object') return data;
  if (!Object.keys(fallback).length) return Object.fromEntries(Object.entries(data).filter(([, v]) => v !== null));
  for (const [k, v] of Object.entries(fallback)) if (v !== null && data[k] !== undefined) data[k] = mend(data[k], v);
  return { ...structuredClone(fallback), ...data };
}
