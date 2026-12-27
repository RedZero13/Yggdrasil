import { h, icon, iconButton, favicon, hostname, bytes } from './dom.js';
import { app, call } from './state.js';
import { drawPasswords } from './passwords.js';
import { drawForms } from './forms.js';
import { drawDevices } from './sync.js';
import { collectionsBusy, drawCollections, nameNext } from './collections.js';
import { locale } from '/shared/language.js';

const VIEWS = { history: 'History', bookmarks: 'Bookmarks', collections: 'Collections', later: 'Saved for later', downloads: 'Downloads', passwords: 'Passwords', forms: 'Addresses and cards', webapps: 'Web apps', devices: 'Other devices' };
const time = (t) => new Date(t).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
const day = (t) => {
  const d = new Date(t).toDateString();
  if (d === new Date().toDateString()) return 'Today';
  if (d === new Date(Date.now() - 86_400_000).toDateString()) return 'Yesterday';
  return new Date(t).toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long' });
};
const STEP = 200;
const open = (url) => (e) => call('go', url, !(e.shiftKey));
const row = (x, meta, ...tools) => h('div.row', h('button.link', { onclick: open(x.url), title: x.url }, favicon(x.icon, x.url), h('span.title', { translate: 'no' }, x.title || x.url), h('span.sub', hostname(x.url))), meta && h('span.num', meta), tools);

export function library() {
  let view = app.section.library ?? 'history';
  let query = '';
  let turn = 0;
  const opened = new Set(); // Bookmark folders
  const nav = h('nav', { 'aria-label': 'Library sections' });
  const search = h('input', { type: 'search', oninput() { query = this.value.toLowerCase(); draw(); } });
  const tools = h('div.actions');
  const list = h('div.rows');
  const body = h('div.content', h('div.head', search, tools), list);
  const el = h('div.page.library', nav, body);
  const match = (x) => !query || `${x.title ?? x.name} ${x.url}`.toLowerCase().includes(query);
  const empty = (text) => h('p.empty', query ? `Nothing matches “${query}”.` : text);

  /** Only the first few hundred lines are made. The rest follow as the end comes near, or when asked for from the keyboard. */
  let shown = STEP;
  let of = '';
  const nearing = new IntersectionObserver((all) => { for (const e of all) if (e.isIntersecting) e.target.click(); }, { root: body, rootMargin: '600px' });
  function long(items, make) {
    const rest = (from) => {
      const upTo = Math.min(items.length, Math.max(shown, from + STEP));
      const lines = items.slice(from, upTo).map(make);
      if (upTo === items.length) return lines;
      const more = h('button.more', { onclick: () => {
        nearing.unobserve(more);
        const here = document.activeElement === more;
        shown = upTo + STEP;
        const next = rest(upTo);
        more.replaceWith(...next.flat());
        if (here) next.flat()[0].querySelector('button')?.focus();
      } }, 'Show more');
      nearing.observe(more);
      return [...lines, more];
    };
    return rest(0);
  }

  async function draw() {
    nearing.disconnect();
    if (of !== `${view} ${query}`) { of = `${view} ${query}`; shown = STEP; }
    const mine = ++turn;
    nav.replaceChildren(h('h1', 'Library'), ...Object.entries(VIEWS).map(([id, title]) => h('button', { 'aria-current': id === view ? 'page' : null, onclick: () => go(id) }, title)));
    search.placeholder = `Search ${VIEWS[view].toLowerCase()}`;
    search.setAttribute('aria-label', search.placeholder);
    tools.replaceChildren();
    search.hidden = false;
    if (view === 'passwords') await drawPasswords({ list, tools, search, query, redraw: draw, current: () => mine === turn });
    else if (view === 'forms') await drawForms({ list, tools, search, query, redraw: draw, current: () => mine === turn });
    else if (view === 'devices') await drawDevices({ list, query, current: () => mine === turn });
    else if (view === 'collections') drawCollections({ list, tools, query, redraw: draw });
    else if (view === 'history') {
      const items = await call('history', query);
      if (mine !== turn) return;
      const groups = Map.groupBy(items, (x) => day(x.at));
      list.replaceChildren(...long([...groups].flatMap(([d, xs]) => [d, ...xs]), (x) => (typeof x === 'string' ? h('h3', x) : row(x, time(x.at), iconButton('x', `Remove ${x.title || x.url} from history`, () => call('forgetHistory', x.url).then(draw))))),
        items.length ? '' : empty(app.settings['privacy.history'] ? 'Pages you visit appear here. Nothing leaves this computer.' : 'History is turned off in Settings.'));
      tools.append(h('button', { onclick: () => call('command', 'data.clear') }, 'Clear history'));
    } else if (view === 'bookmarks') {
      const items = app.saved.bookmarks.filter((x) => match(x) || (query && x.folder?.toLowerCase().includes(query)));
      const line = (b) => row(b, null,
        iconButton('house', b.home ? `Remove ${b.title} from Home` : `Show ${b.title} on Home`, () => call('bookmark', b.id, { home: !b.home }), { 'aria-pressed': String(b.home) }),
        iconButton('pencil', `Edit ${b.title}`, () => window.dispatchEvent(new CustomEvent('edit-mark', { detail: b.id }))),
        iconButton('trash-2', `Delete ${b.title}`, () => call('bookmark', b.id, null)));
      const folders = [...Map.groupBy(items, (x) => x.folder ?? '')].sort(([x], [y]) => (x !== '') - (y !== '') || x.localeCompare(y));
      list.replaceChildren(...folders.flatMap(([name, xs]) => {
        if (!name) return long(xs, line);
        const open = !!query || opened.has(name);
        const rows = h('div', { hidden: !open }, open ? long(xs, line) : '');
        const head = h('button.folder', { 'aria-expanded': String(open), onclick: () => { if (opened.has(name)) opened.delete(name); else opened.add(name); const show = opened.has(name); head.setAttribute('aria-expanded', String(show)); rows.hidden = !show; rows.replaceChildren(...(show ? long(xs, line) : [])); } }, icon('chevron-right', 16), icon('folder-open', 18), h('span.title', { translate: 'no' }, name), h('span.num', String(xs.length)));
        return [head, rows];
      }), items.length ? '' : empty('Bookmark a page from the address bar, or import from another browser.'));
      tools.append(h('button', { onclick: () => call('command', 'open.import') }, 'Import'), h('button', { onclick: () => call('exportBookmarks') }, 'Export'));
    } else if (view === 'webapps') {
      const items = app.webapps.filter(match);
      list.replaceChildren(...items.map((a) => h('div.row', h('button.link', { onclick: () => call('openApp', a.id), title: a.url }, favicon(a.icon, a.url), h('span.title', a.name), h('span.sub', a.host)),
        h('button.quiet', { onclick: () => call('appShortcut', a.id, !a.shortcut), 'aria-label': `${a.shortcut ? 'Remove' : 'Add'} ${a.name} ${a.shortcut ? 'from' : 'to'} this computer’s apps` }, a.shortcut ? 'Remove from computer' : 'Add to computer'),
        iconButton('trash-2', `Remove ${a.name}`, () => call('removeApp', a.id)))), items.length ? '' : empty('Open a site, then choose Install as an app from the menu. It gets a window of its own.'));
    } else if (view === 'later') {
      const items = app.saved.later.filter(match);
      list.replaceChildren(...long(items, (x) => row(x, day(x.at), iconButton('check', `Done with ${x.title}`, () => call('forgetLater', x.id)))), items.length ? '' : empty('Save a page from its right-click menu to find it here.'));
    } else {
      const items = app.downloads.filter(match);
      const words = { completed: '', cancelled: 'Cancelled', interrupted: 'Didn’t finish' };
      list.replaceChildren(...long(items, (d) => {
        const live = d.state === 'progressing' || d.state === 'paused';
        const status = live ? `${d.state === 'paused' ? 'Paused, ' : ''}${bytes(d.got)}${d.size ? ` of ${bytes(d.size)}` : ''}` : words[d.state] || bytes(d.size || d.got);
        return h('div.row', { class: live ? 'meter' : '', style: live && d.size ? `--v:${d.got / d.size}` : '--v:0' },
          h('button.link', { onclick: () => call('download', d.id, 'open'), disabled: d.state !== 'completed' }, h('span.fav', icon('download')), h('span.title', { translate: 'no' }, d.name), h('span.sub', hostname(d.url))), h('span.num', status),
          live ? [d.state === 'paused' ? iconButton('play', `Resume ${d.name}`, () => call('download', d.id, 'resume')) : iconButton('pause', `Pause ${d.name}`, () => call('download', d.id, 'pause')), iconButton('x', `Cancel ${d.name}`, () => call('download', d.id, 'cancel'))]
            : [d.state === 'completed' && iconButton('folder-open', `Show ${d.name} in its folder`, () => call('download', d.id, 'show')), iconButton('x', `Remove ${d.name} from this list`, () => call('download', d.id, 'forget'))]);
      }), items.length ? '' : empty('Files you download appear here.'));
    }
  }
  function go(id) { if (VIEWS[id]) { view = id; app.section.library = id; query = ''; search.value = ''; draw(); body.scrollTop = 0; } }
  draw();
  return { el, focus: () => search.focus(), go, update: () => { if (!['history', 'passwords', 'forms', 'devices'].includes(view) && !(view === 'collections' && collectionsBusy())) draw(); }, name: (id) => { nameNext(id); if (view === 'collections') draw(); }, passwords: () => { if (['passwords', 'forms'].includes(view) && !list.querySelector('.edit')) draw(); }, sync: () => { if (view === 'devices') draw(); }, destroy() {} };
}
