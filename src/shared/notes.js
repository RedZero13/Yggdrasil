// Notes, memos and the journal, the same on computers and phones. Each adds how they're locked away.
import { joinTexts } from './sync.js';
import { locale } from './language.js';

/** A memo is something short to look up, such as a door code. It stays covered until it's asked for. */
export const KINDS = ['note', 'memo', 'journal'];
/** How long something deleted can still be brought back. */
export const KEEP_DAYS = 30;
const DAY = 86_400_000;
const MOST = 500_000;

const text = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
const time = (v) => (Number.isFinite(v) && v > 0 ? v : undefined);
const isDay = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T12:00:00`)) && dayOf(Date.parse(`${v}T12:00:00`)) === v;

/** The date where the person is, not in Greenwich. */
export function dayOf(t = Date.now()) {
  const d = new Date(t);
  return `${String(d.getFullYear()).padStart(4, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
export const sayDay = (day, options = { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) => new Date(`${day}T12:00:00`).toLocaleDateString(locale(), options);

/** Something trustworthy from something typed, or from another device. Null if it's nothing we keep. */
export function tidy(raw, now = Date.now()) {
  if (!KINDS.includes(raw?.kind)) return null;
  if (raw.kind === 'journal' ? !isDay(raw.day) : !/^[\w-]{1,64}$/.test(raw.id ?? '')) return null;
  const gone = time(raw.gone);
  return {
    id: raw.kind === 'journal' ? `day-${raw.day}` : raw.id, // One entry a day, on every device.
    kind: raw.kind, title: raw.kind === 'journal' ? '' : text(raw.title, 200).trim(), text: text(raw.text, MOST),
    made: time(raw.made) ?? now, changed: time(raw.changed) ?? now,
    ...(raw.kind === 'journal' && { day: raw.day }), ...(raw.pin === true && { pin: true }), ...(gone && { gone }),
  };
}

/** Puts one into the list, in place of an older one. An empty one that was never kept isn't worth keeping. */
export function put(list, raw, now = Date.now()) {
  const old = list.find((n) => n.id === (raw.kind === 'journal' ? `day-${raw.day}` : raw.id));
  const next = tidy({ ...old, ...raw, made: old?.made, changed: now, gone: undefined }, now);
  if (!next || (!old && !next.title && !next.text.trim())) return null;
  if (old) { for (const k of ['pin', 'gone']) delete old[k]; Object.assign(old, next); return old; }
  list.push(next);
  return next;
}

/** What's left once things deleted long ago are gone for good. */
export const purge = (list, now = Date.now()) => list.filter((n) => !n.gone || n.gone > now - KEEP_DAYS * DAY);

export const words = (s) => s.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu)?.length ?? 0;

/** What a list shows. What a memo holds is never part of it. */
export function summary(n) {
  const lines = n.text.split('\n').map((l) => l.trim()).filter(Boolean);
  const { id, kind, made, changed, day, pin, gone } = n;
  if (kind === 'memo') return { id, kind, title: n.title || 'Memo', made, changed, pin, gone };
  return { id, kind, title: n.title || (kind === 'journal' ? sayDay(day) : lines[0]?.slice(0, 80) || 'Untitled'), start: (n.title || kind === 'journal' ? lines[0] : lines[1])?.slice(0, 140) ?? '', words: words(n.text), made, changed, day, pin, gone };
}

/** Everything that has all the words. A memo is found by its name only, as finding it by what's in it would give that away. */
export function find(list, query) {
  const wanted = query.toLowerCase().split(/\s+/).filter(Boolean);
  return list.filter((n) => { const hay = `${n.title} ${n.kind === 'memo' ? '' : n.text} ${n.kind === 'journal' ? sayDay(n.day) : ''}`.toLowerCase(); return wanted.every((w) => hay.includes(w)); })
    .toSorted((a, b) => (!!b.pin - !!a.pin) || (a.day && b.day ? b.day.localeCompare(a.day) : b.changed - a.changed));
}

/** The same one was changed on two devices before they met. Nothing written on either is lost. */
export function join(a, b, now = Date.now()) {
  const [older, newer] = a.changed <= b.changed ? [a, b] : [b, a];
  const { gone: _, ...both } = { ...newer, text: joinTexts(older.text, newer.text), made: Math.min(a.made, b.made), changed: now };
  return a.gone && b.gone ? { ...both, gone: newer.gone } : both;
}

/** Everything as one Markdown file, readable anywhere. */
export function toMarkdown(list) {
  const part = (title, kind, one) => { const all = find(list.filter((n) => n.kind === kind && !n.gone), ''); return all.length ? [`# ${title}`, ...all.map(one)] : []; };
  return `${[
    ...part('Notes', 'note', (n) => `## ${n.title || 'Untitled'}\n\n${n.text}`),
    ...part('Memos', 'memo', (n) => `## ${n.title || 'Memo'}\n\n${n.text}`),
    ...part('Journal', 'journal', (n) => `## ${sayDay(n.day)}\n\n${n.text}`),
  ].join('\n\n')}\n`;
}
