// A stand-in for bundled apps, so that the way they're opened and served can be tried on a real Android system.
import { h } from '/ui/dom.js';
const AT = 'https://try.apps.yggdrasil.invalid/';
export function join(suite, { go }) {
  Object.assign(suite, {
    nameOf: (url) => (url?.startsWith(AT) ? 'Try' : undefined),
    answer: ({ app, say }) => ({ app, said: say }),
    home: (el) => { if (!el.childElementCount) el.append(h('section', h('h2', 'Apps'), h('button.open', { onclick: () => go(AT) }, 'Try'))); },
  });
}
