// A stand-in for bundled apps, so that the way they're opened and served can be tried on a real Android system.
import { h } from '/ui/dom.js';
const AT = 'https://try.apps.yggdrasil.invalid/';
export function join(suite, { go }) {
  const el = h('section', h('h2', 'Apps'), h('button.open', { onclick: () => go(AT) }, 'Try'));
  Object.assign(suite, {
    nameOf: (url) => (url?.startsWith(AT) ? 'Try' : undefined),
    answer: ({ app, say }) => ({ app, said: say }),
    widgets: () => ({ apps: { name: 'Apps', icon: 'calendar', about: 'A stand-in app', el } }),
    firstWidgets: ['apps'],
  });
}
