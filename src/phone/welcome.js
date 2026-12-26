import { h, icon } from '/ui/dom.js';
import { tell } from './native.js';
import { boot } from './state.js';
import { sheet } from './sheet.js';

export function welcome(done) {
  const point = (name, title, text) => h('li', icon(name, 22), h('div', h('p.label', title), h('p.help', text)));
  const s = sheet('Welcome to Yggdrasil', (body) => body.replaceChildren(
    h('ul.points', point('shield', 'Ads and trackers are blocked', 'On every site, from the first page.'),
      point('eye-off', 'Nothing is collected', 'Your history, tabs and notes stay on this phone unless you turn on Sync.'),
      point('monitor-smartphone', 'It connects to your computer', 'Bookmarks, tasks and open tabs can follow you, encrypted with a code only you have.')),
    h('div.answers', h('button.primary', { autofocus: true, onclick: () => s.close() }, 'Start browsing'),
      h('button', { onclick: () => { s.close(); import('./sync.js').then((m) => m.openSync()); } }, 'Connect to my computer'),
      boot.isDefault ? '' : h('button', { onclick: () => { s.close(); tell('default'); } }, 'Make it my default browser'))), { onclose: done });
}
