// What the widgets on Android's own home screen show. It's written down here, as they can't run any of this themselves.
// Each has a name and a few moments, [{ from, big, sub, none, lines: [{ a, b, to }], ring }]: the last one that has begun is shown.
import { say } from '/ui/language.js';
import { isApple } from './state.js';
import { tell } from './native.js';

const cut = (t) => (t ? String(t).slice(0, 160) : undefined);
let last = '';
export function glance(all) {
  if (isApple) return;
  const items = Object.fromEntries(all.filter(([, w]) => w.glance).map(([id, w]) => [id, { name: say(w.name), about: say(w.about), to: w.to ?? '', now: [w.glance()].flat().map((m) => ({
    ...m, big: m.big && say(m.big), sub: m.sub && say(m.sub), none: m.none && say(m.none), lines: (m.lines ?? []).slice(0, 6).map((l) => ({ ...l, a: cut(l.a), b: cut(l.b) })) })) }]));
  const text = JSON.stringify({ search: say('Search or enter address'), choose: say('Choose what this widget shows'), items });
  if (text === last) return;
  last = text;
  tell('save', { name: 'glances', text });
}
