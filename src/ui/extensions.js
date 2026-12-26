import { h, icon, iconButton, count } from './dom.js';
import { call } from './state.js';

function row(x) {
  const id = `x-${x.id}`;
  const notes = [x.error && h('p.problem', x.error), x.review && h('p.help', `Version ${x.review} wants more access. `, h('button.quiet', { onclick: () => call('addExtension', x.id) }, 'Review')),
    x.can.length ? h('p.help', `Can ${x.can.join(', ')}.`) : '', x.cannot.length ? h('p.help', `Can’t ${x.cannot.join(', ')} in Yggdrasil.`) : ''];
  const remove = h('button.quiet', { onclick: () => { if (remove.dataset.sure) call('removeExtension', x.id); else { remove.dataset.sure = '1'; remove.textContent = `Remove ${x.name} and its data?`; } } }, 'Remove');
  return h('div.setting', h('span.face', x.icon ? h('img', { src: x.icon, alt: '', width: 20, height: 20 }) : icon('puzzle', 20)),
    h('div', h('label.label', { for: id }, x.name), h('span.num', ` ${x.version}${x.unpacked ? ', from a folder' : ''}`), notes,
      h('div.actions', x.on && x.options ? h('button.quiet', { onclick: () => call('extensionOptions', x.id) }, 'Options') : '', remove)),
    h('div.actions', x.on && x.button ? iconButton('pin', x.pinned ? `Hide ${x.name} from the toolbar` : `Show ${x.name} in the toolbar`, () => call('setExtension', x.id, { pinned: !x.pinned }), { 'aria-pressed': String(x.pinned) }) : '',
      h('input.switch', { id, type: 'checkbox', role: 'switch', checked: x.on, onchange() { call('setExtension', x.id, { on: this.checked }); } })));
}

/** The list and the ways to add one, in Settings. */
export function extensionSettings() {
  const list = h('div');
  const note = h('p.help', { role: 'status' });
  const report = (r) => { note.textContent = r === 'added' ? 'Extension added.' : r === 'cancelled' ? '' : r; };
  const link = h('input', { type: 'text', placeholder: 'Chrome Web Store link or id', 'aria-label': 'Chrome Web Store link or id', spellcheck: 'false', required: true });
  const refresh = async () => {
    const all = await call('extensions');
    list.replaceChildren(...all.map(row), all.length ? '' : h('p.help', 'None yet. Shields already block ads and trackers, and Passwords fills sign-ins, so you may not need one for those.'));
  };
  refresh();
  return Object.assign(h('div.extensions', list,
    h('div.actions', h('button.primary', { onclick: () => call('command', 'open.store') }, 'Open the Chrome Web Store'), h('button', { onclick: async () => { note.textContent = 'Checking…'; const n = await call('updateExtensions'); note.textContent = n < 0 ? 'Couldn’t reach the Chrome Web Store.' : n ? `${count(n, 'extension')} updated.` : 'Everything is up to date.'; } }, 'Check for updates')),
    h('form.actions', { onsubmit: async (e) => { e.preventDefault(); note.textContent = 'Downloading…'; report(await call('addExtension', link.value)); link.value = ''; } }, link, h('button', 'Add')),
    note, h('p.help', 'Extensions don’t run in private windows. ', h('button.quiet', { onclick: async () => report(await call('addExtensionFolder')) }, 'Load one from a folder'))), { refresh });
}
