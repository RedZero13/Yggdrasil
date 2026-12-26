import { h, icon, iconButton, favicon, hostname } from './dom.js';
import { app, call } from './state.js';

const opened = new Set(); // Unfolded ones
let naming = null; // The one whose name is being typed
let noting = null; // The page or collection whose note is being typed

export const nameNext = (id) => { opened.add(id); naming = id; };

/** Library › Collections. Everything has a button, so nothing needs dragging. */
export function drawCollections({ list, tools, query, redraw }) {
  const all = app.saved.collections;
  const has = (text) => String(text ?? '').toLowerCase().includes(query);
  const held = list.contains(document.activeElement) ? document.activeElement.dataset.key : null;
  const nameOf = (c) => c.name || 'Unnamed collection';
  const key = (el, k) => { el.dataset.key = k; return el; };

  const nameForm = (c) => {
    const input = h('input', { type: 'text', value: c.name, maxlength: 100, placeholder: 'Name this collection', 'aria-label': 'Collection name', onkeydown: (e) => { if (e.key === 'Escape') { e.stopPropagation(); done(false); } } });
    const done = async (save) => { if (naming !== c.id) return; naming = null; if (save) await call('editCollection', c.id, { name: input.value }); await redraw(); list.querySelector(`[data-key="c:${c.id}"]`)?.focus(); };
    return h('form.row', { onsubmit: (e) => { e.preventDefault(); done(true); } }, key(input, `n:${c.id}`), h('button.primary', 'Save'), h('button.quiet', { type: 'button', onclick: () => done(false) }, 'Cancel'));
  };
  const noteForm = (id, value, label, save) => {
    const input = h('textarea', { rows: 3, 'aria-label': label, maxlength: 4000, onkeydown: (e) => { if (e.key === 'Escape') { e.stopPropagation(); done(false); } if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); done(true); } } });
    input.value = value ?? '';
    const done = async (keep) => { if (noting !== id) return; noting = null; if (keep) await save(input.value); await redraw(); list.querySelector(`[data-key="e:${id}"]`)?.focus(); };
    return h('form.collect-note', { onsubmit: (e) => { e.preventDefault(); done(true); } }, key(input, `t:${id}`), h('div.actions', h('button.primary', 'Save'), h('button.quiet', { type: 'button', onclick: () => done(false) }, 'Cancel')));
  };
  const write = (id) => async () => { noting = id; await redraw(); list.querySelector(`[data-key="t:${id}"]`)?.focus(); };

  const page = (c) => (x, i, xs) => {
    const edit = (patch) => call('editCollected', c.id, x.id, patch);
    return h('li', h('div.row',
      h('button.link', { onclick: (e) => call('go', x.url, !e.shiftKey), title: x.url }, favicon(x.icon, x.url), h('span.title', { translate: 'no' }, x.title), h('span.sub', hostname(x.url))),
      key(iconButton('pencil', `Write a note for ${x.title}`, write(x.id)), `e:${x.id}`),
      !query && key(iconButton('arrow-up', `Move ${x.title} up`, () => edit({ by: -1 }), { disabled: i === 0 }), `u:${x.id}`),
      !query && key(iconButton('arrow-down', `Move ${x.title} down`, () => edit({ by: 1 }), { disabled: i === xs.length - 1 }), `d:${x.id}`),
      key(iconButton('x', `Remove ${x.title} from ${nameOf(c)}`, () => edit({ gone: true })), `x:${x.id}`)),
    noting === x.id ? noteForm(x.id, x.note, `Note for ${x.title}`, (note) => edit({ note })) : x.note ? h('p.collected', { translate: 'no' }, x.note) : '');
  };

  const shown = all.map((c) => [c, !query || has(c.name) || has(c.note) ? c.items : c.items.filter((x) => has(`${x.title} ${x.url} ${x.note ?? ''}`))]).filter(([c, xs]) => !query || xs.length || has(c.name));
  list.replaceChildren(...shown.map(([c, xs]) => {
    const open = !!query || opened.has(c.id);
    const head = naming === c.id ? nameForm(c) : h('div.row.collection',
      key(h('button.folder', { 'aria-expanded': String(open), onclick: () => { if (opened.has(c.id)) opened.delete(c.id); else opened.add(c.id); redraw(); } }, icon('chevron-right', 16), icon('layers', 18), h('span.title', { translate: c.name ? 'no' : null }, nameOf(c)), h('span.num', String(c.items.length))), `c:${c.id}`),
      h('button.quiet', { disabled: !c.items.length, 'aria-label': `Open all of ${nameOf(c)} in a tab group`, onclick: () => call('openCollection', c.id) }, 'Open all'),
      iconButton('pencil', `Rename ${nameOf(c)}`, async () => { naming = c.id; await redraw(); }),
      iconButton('copy', `Copy ${nameOf(c)} as text`, () => call('copyCollection', c.id)),
      iconButton('trash-2', `Delete ${nameOf(c)}`, () => call('removeCollection', c.id)));
    return h('section', { 'aria-label': nameOf(c) }, head, open && h('div.collect',
      noting === c.id ? noteForm(c.id, c.note, `Note for ${nameOf(c)}`, (note) => call('editCollection', c.id, { note })) : [c.note ? h('p.collected', { translate: 'no' }, c.note) : '', key(h('button.quiet', { onclick: write(c.id) }, c.note ? 'Change note' : 'Add a note'), `e:${c.id}`)],
      xs.length ? h('ul', xs.map(page(c))) : h('p.help', 'Empty. Right-click a page, a link or a tab and choose Add to collection.')));
  }), shown.length ? '' : h('p.empty', query ? `Nothing matches “${query}”.` : 'Gather pages for a trip, a purchase or an essay, add your notes, and open them all together later.'));
  tools.append(h('button', { onclick: async () => { const id = await call('addCollection', { tabs: true }); if (id) { nameNext(id); redraw(); } } }, 'Save open tabs'), h('button', { onclick: async () => { const id = await call('addCollection', {}); if (id) { nameNext(id); redraw(); } } }, 'New collection'));

  if (naming) { const input = list.querySelector(`[data-key="n:${naming}"]`); if (input) { input.focus(); input.select(); } } else if (held) {
    const el = list.querySelector(`[data-key="${CSS.escape(held)}"]`);
    if (el?.disabled) el.parentElement.querySelector('.icon:not(:disabled)')?.focus(); else el?.focus();
  }
}
/** Somebody typing isn't interrupted because something else was saved. */
export const collectionsBusy = () => !!(naming || noting) && !!document.activeElement?.closest?.('.library form');
