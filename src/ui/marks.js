import { h, icon, iconButton, favicon, reconcile } from './dom.js';
import { app, call } from './state.js';
import { marksTree, folderName } from '/shared/marks.js';

/**
 * The bookmarks bar: loose bookmarks, then folders, then a button for whatever didn't fit. One stop for Tab; arrow keys move along it.
 * Folders open the system's own menus, which float over the page.
 */
export function marksBar(el, changed) {
  let shown = 0; // How many fit
  let all = [];
  const under = (b) => { const r = b.getBoundingClientRect(); return { x: r.left, y: r.bottom + 2 }; };
  const more = iconButton('chevron-right', 'More bookmarks', () => call('marksMenu', { from: shown, at: under(more) }), { class: 'more', 'aria-haspopup': 'menu' });
  el.setAttribute('role', 'toolbar');
  el.setAttribute('aria-label', 'Bookmarks');
  el.setAttribute('focusgroup', 'toolbar wrap');
  const stops = () => [...el.querySelectorAll('button:not(.out):not([hidden])')];
  if (!('focusGroup' in HTMLElement.prototype)) {
    el.addEventListener('focusin', (e) => { for (const b of stops()) b.tabIndex = b === e.target.closest('button') ? 0 : -1; });
    el.addEventListener('keydown', (e) => {
      const list = stops();
      const i = list.indexOf(document.activeElement);
      const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: list.length - 1 }[e.key];
      if (i < 0 || to === undefined) return;
      e.preventDefault();
      list[(to + list.length) % list.length].focus();
    });
  }
  const drags = (e) => ['text/ygg-tab', 'text/ygg-mark'].some((t) => e.dataTransfer.types.includes(t));
  const drop = (e, before) => {
    e.preventDefault(); e.stopPropagation();
    const mark = e.dataTransfer.getData('text/ygg-mark');
    if (mark) call('moveMark', mark, before); else call('markTab', e.dataTransfer.getData('text/ygg-tab'));
  };
  el.addEventListener('dragover', (e) => { if (drags(e)) e.preventDefault(); });
  el.addEventListener('drop', (e) => { if (drags(e)) drop(e, null); });
  el.addEventListener('contextmenu', (e) => { e.preventDefault(); call('markMenu', e.target.closest('[data-key^="m:"]')?.dataset.key.slice(2) ?? null); });

  function make(x) {
    if (x.folder) return h('button', { type: 'button', 'aria-haspopup': 'menu', onclick: (e) => call('marksMenu', { path: x.name, at: under(e.currentTarget) }) }, icon('folder-open', 15), h('span.title', { translate: 'no' }));
    const b = h('button', { type: 'button', draggable: 'true',
      onclick: (e) => call('go', b.url, e.metaKey || e.ctrlKey), onauxclick: (e) => { if (e.button === 1) call('go', b.url, true); },
      ondragstart: (e) => { e.dataTransfer.setData('text/ygg-mark', x.id); e.dataTransfer.setData('text/uri-list', b.url); e.dataTransfer.effectAllowed = 'copyMove'; },
      ondragover: (e) => { if (e.dataTransfer.types.includes('text/ygg-mark')) { e.preventDefault(); b.classList.add('over'); } }, ondragleave: () => b.classList.remove('over'),
      ondrop: (e) => { b.classList.remove('over'); if (drags(e)) drop(e, x.id); } }, h('span.glyph'), h('span.title', { translate: 'no' }));
    return b;
  }
  function draw() {
    const on = app.settings['tabs.marks'] && !app.state.webapp && !app.state.fullscreen;
    if (el.hidden === !!on) { el.hidden = !on; changed(); }
    if (!on) return;
    const tree = marksTree(app.saved.bookmarks);
    all = [...tree.items.slice(0, 60).map((b) => ({ ...b, folder: false, key: `m:${b.id}` })), ...tree.folders.map((f) => ({ folder: true, name: f.name, key: `f:${f.name}` }))];
    if (tree.items.length > 60) all.length = 60;
    const old = el.querySelector('p');
    old?.remove(); more.remove();
    reconcile(el, all, (x) => x.key, make, (b, x) => {
      const title = x.folder ? x.name : x.title;
      b.lastChild.textContent = title;
      b.title = x.folder ? title : `${title}\n${x.url}`;
      if (!x.folder && (b.url !== x.url || b.face !== x.icon)) { b.url = x.url; b.face = x.icon; b.querySelector('.glyph').replaceChildren(favicon(x.icon, x.url, 15)); }
    });
    if (!all.length) el.append(h('p', 'Pages you bookmark appear here. You can drag a tab in, too.'));
    el.append(more);
    fit();
  }
  function fit() {
    if (el.hidden) return;
    const list = [...el.children].filter((x) => x !== more && x.localName === 'button');
    for (const b of list) b.classList.remove('out');
    more.hidden = false;
    const room = el.clientWidth - 16;
    const widths = list.map((b) => b.offsetWidth + 2);
    const total = widths.reduce((a, b) => a + b, 0);
    let used = total <= room ? -Infinity : more.offsetWidth;
    shown = 0;
    for (const w of widths) { used += w; if (used > room) break; shown++; }
    list.forEach((b, i) => { b.classList.toggle('out', i >= shown); b.inert = i >= shown; });
    more.hidden = shown === list.length && app.saved.bookmarks.filter((b) => !b.folder).length <= 60;
    if (!('focusGroup' in HTMLElement.prototype) && !el.querySelector('button[tabindex="0"]:not(.out)')) stops().forEach((b, i) => { b.tabIndex = i ? -1 : 0; });
  }
  new ResizeObserver(fit).observe(el);
  return { draw };
}

/** Name, address and folder of a bookmark. */
export function editMark(b, { open, close, say }) {
  const name = h('input', { type: 'text', value: b.title, maxlength: 200, required: true });
  const url = h('input', { type: 'text', value: b.url, spellcheck: 'false', required: true });
  const folder = h('input', { type: 'text', value: b.folder ?? '', placeholder: 'None', list: 'mark-folders', spellcheck: 'false', 'aria-describedby': 'mark-help' });
  const folders = [...new Set(app.saved.bookmarks.map((x) => x.folder).filter(Boolean))].sort((x, y) => x.localeCompare(y));
  open(h('div.floating.popover', { role: 'dialog', 'aria-label': 'Edit bookmark' }, h('h2', 'Edit bookmark'),
    h('form', { onsubmit: async (e) => {
      e.preventDefault();
      if (await call('bookmark', b.id, { title: name.value, url: url.value, folder: folderName(folder.value) }) === false) { say({ text: 'That isn’t a web address.' }); url.focus(); return; }
      close();
    } }, h('label.field', 'Name', name), h('label.field', 'Address', url), h('label.field', 'Folder', folder), h('p.help', { id: 'mark-help' }, 'A slash makes a folder inside a folder: Work / Plans'),
    h('datalist', { id: 'mark-folders' }, folders.map((f) => h('option', { value: f }))),
    h('div.actions', h('button.primary', 'Save'), h('button.quiet', { type: 'button', onclick: () => { call('bookmark', b.id, null); close(); } }, 'Delete')))));
  name.select();
}
