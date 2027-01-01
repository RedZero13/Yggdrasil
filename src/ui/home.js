import { h, icon, iconButton, favicon, reconcile, bytes, count, hostname } from './dom.js';
import { commandField } from './bar.js';
import { app, call } from './state.js';
import { ago } from './updates.js';
import { sayWhen } from '/shared/when.js';
import { treeFor, placeTree, drawTree, drawRoots, skyAt } from './tree.js';
import { locale } from '/shared/language.js';
import { calendar } from './calendar.js';

const NAMES = { launch: 'Launch', updates: 'Updates', tasks: 'To do', later: 'Saved for later', note: 'Note', focus: 'Focus', clocks: 'World clocks', open: 'Memory', shields: 'Shields today', recent: 'Recently closed', calendar: 'Calendar', collections: 'Collections' };
/** What each is for, where they're offered. */
const ABOUT = {
  launch: ['plus', 'The sites you open most'], updates: ['bell-ring', 'What changed on pages you watch'], tasks: ['check', 'Tasks, with reminders'], later: ['alarm-clock', 'Pages to come back to'], note: ['notebook-pen', 'One quick note, always there'],
  focus: ['leaf', 'Time without distracting sites'], clocks: ['globe', 'The time in other cities'], open: ['gauge', 'Memory, and which pages use it'], shields: ['shield', 'What was blocked today'], recent: ['history', 'Tabs you closed'],
  calendar: ['calendar', 'The month, and what’s due'], collections: ['folder', 'Pages you gathered'],
};
/** The button beside a panel's name. */
const LEADS = { updates: ['See all', 'open.updates'], later: ['See all', 'open.later'], open: ['Task manager', 'open.manager'], note: ['All notes', 'open.notes'], collections: ['See all', 'open.collections'] };
const h12 = () => app.settings['home.clock'] === '12';

const link = (item, extra) => h('div.row', h('button.link', { onclick: (e) => call('go', item.url, e.ctrlKey || e.metaKey), title: item.url }, favicon(item.icon, item.url), h('span.title', { translate: 'no' }, item.title)), extra);
const empty = (text) => h('p.empty', text);

/** Each panel returns its body and an update function. They only rebuild what they own. */
const PANELS = {
  launch() {
    const grid = h('div.launch');
    const form = h('form.inline', { hidden: true, onsubmit: async (e) => {
      e.preventDefault();
      const input = form.elements.address;
      if (await call('addBookmark', { text: input.value, home: true })) { form.reset(); form.hidden = true; } else input.setCustomValidity('Enter a web address, like example.com'), input.reportValidity();
    } }, h('input', { type: 'text', name: 'address', placeholder: 'example.com', 'aria-label': 'Address to add', oninput() { this.setCustomValidity(''); }, onkeydown: (e) => { if (e.key === 'Escape') { form.hidden = true; e.stopPropagation(); } } }), h('button', 'Add'));
    return { body: [grid, form], update() {
      grid.replaceChildren(
        ...app.webapps.map((a) => h('div.tile', h('button.open', { onclick: () => call('openApp', a.id), title: `${a.name}, in its own window` }, h('span.seat', favicon(a.icon, a.url, 24)), h('span', a.name)))),
        ...app.saved.bookmarks.filter((b) => b.home).map((b) => h('div.tile', h('button.open', { onclick: (e) => call('go', b.url, e.ctrlKey || e.metaKey), title: b.url }, h('span.seat', favicon(b.icon, b.url, 24)), h('span', b.title)),
          iconButton('x', `Remove ${b.title} from Launch`, () => call('bookmark', b.id, { home: false })))),
        h('div.tile', h('button.open', { onclick: () => { form.hidden = false; form.elements.address.focus(); } }, h('span.seat.add', icon('plus', 16)), h('span', 'Add site'))));
    } };
  },
  tasks() {
    const list = h('ul.tasks');
    let most = 50; // Someone with years of tasks shouldn't wait for all of them each time Home opens.
    const more = h('button.quiet', { onclick: () => { const at = most; most += 200; panel.update(); list.children[at]?.querySelector('input').focus(); } }, 'Show more');
    const heard = h('span.heard', { role: 'status' });
    const input = h('input', { type: 'text', placeholder: 'Call Sam tomorrow 3pm', 'aria-label': 'Add a task', async oninput() { const due = this.value.trim() ? await call('readWhen', this.value) : null; heard.textContent = due ? sayWhen(due, new Date(), h12()) : ''; } });
    const done = h('button.quiet', { onclick: () => call('clearDone') });
    const form = h('form.inline', { onsubmit: (e) => { e.preventDefault(); call('addTask', input.value); input.value = ''; heard.textContent = ''; } }, input, heard, h('button', { 'aria-label': 'Add task' }, 'Add'));
    const panel = { body: [form, list, more, done], update() {
      const tasks = [...app.saved.tasks].sort((a, b) => a.done - b.done || (a.due ?? Infinity) - (b.due ?? Infinity));
      more.hidden = tasks.length <= most;
      reconcile(list, tasks.slice(0, most), (t) => t.id, (t) => h('li', h('label', h('input', { type: 'checkbox', onchange: (e) => call('task', t.id, { done: e.target.checked }) }), h('span', t.text), h('time.due')), iconButton('x', `Delete ${t.text}`, () => call('task', t.id, null))),
        (el, t) => { el.querySelector('input').checked = t.done; el.classList.toggle('done', t.done); const due = el.querySelector('.due'); due.textContent = t.due ? sayWhen(t.due, new Date(), h12()) : ''; due.classList.toggle('late', !t.done && t.due < Date.now()); });
      const n = app.saved.tasks.filter((t) => t.done).length;
      done.hidden = !n;
      done.textContent = `Clear ${n} done`;
    } };
    return panel;
  },
  updates() {
    const list = h('div.updates');
    const foot = h('p.lede');
    return { body: [list, foot], update() {
      const w = app.watch;
      const items = [...w.items].sort((a, b) => a.read - b.read || b.at - a.at).slice(0, 4);
      reconcile(list, items.length ? items : [{ id: 'none' }], (i) => i.id, (i) => (i.id === 'none'
        ? h('div.start', h('span.seat', icon('bell-ring', 20)), h('div', h('p', 'Yggdrasil can watch pages for you'), h('p.help', 'Prices, tickets, results, job pages. You’ll hear when one changes, and what changed.')), h('button', { onclick: () => call('command', 'open.updates') }, 'Watch a page'))
        : h('button.brief', { title: i.url, onclick: (e) => { call('markUpdate', i.id); if (i.kind === 'change') call('command', 'open.updates').then(() => window.dispatchEvent(new CustomEvent('show-update', { detail: i.id }))); else call('go', i.url, e.ctrlKey || e.metaKey); } }, h('span.seat', favicon(i.icon, i.url, 20)), h('span.words', h('strong', i.headline), h('span.sub')))),
      (el, i) => { if (i.id === 'none') return; el.classList.toggle('unread', !i.read); el.querySelector('.sub').textContent = `${i.title} · ${ago(i.at)}`; });
      const wrong = w.pages.filter((p) => p.error).length;
      foot.textContent = [w.pages.length && `Watching ${count(w.pages.length, 'page')}`, w.feeds.length && `following ${count(w.feeds.length, 'site')}`, wrong && `${count(wrong, 'page')} can’t be read`].filter(Boolean).join(', ').replace(/^./, (c) => c.toUpperCase());
      foot.hidden = !foot.textContent;
    } };
  },
  clocks() {
    const list = h('ul.clocks');
    const place = (z) => z.split('/').pop().replaceAll('_', ' ');
    const add = h('select', { 'aria-label': 'Add a city', onchange() { const v = this.value; this.selectedIndex = 0; if (v) call('set', 'home.clocks', [...app.settings['home.clocks'], v]); } }, h('option', { value: '' }, 'Add a city'), Intl.supportedValuesOf('timeZone').filter((z) => z.includes('/')).map((z) => [place(z), z]).sort().map(([n, z]) => h('option', { value: z }, n)));
    return { body: [list, add], tick: true, update() {
      const now = new Date();
      const day = (z) => now.toLocaleDateString('sv', { timeZone: z });
      reconcile(list, app.settings['home.clocks'], (z) => z, (z) => h('li', h('span.title', place(z)), h('span.sub'), h('time'), iconButton('x', `Remove ${place(z)}`, () => call('set', 'home.clocks', app.settings['home.clocks'].filter((x) => x !== z)))), (el, z) => {
        el.querySelector('time').textContent = now.toLocaleTimeString('en-GB', { timeZone: z, hour: h12() ? 'numeric' : '2-digit', minute: '2-digit', hour12: h12() });
        const [there, here] = [day(z), day()];
        el.querySelector('.sub').textContent = there === here ? '' : there > here ? 'Tomorrow' : 'Yesterday';
      });
      add.hidden = app.settings['home.clocks'].length >= 12;
    } };
  },
  open() {
    const summary = h('p.lede');
    const list = h('div.rows');
    return { body: [summary, list], async update() {
      const { total, tabs } = await call('usage');
      const mem = new Map(tabs.map((t) => [t.id, t.bytes]));
      const all = app.state.tabs.filter((t) => !t.page || t.page === 'error' || t.page === 'held');
      const asleep = all.filter((t) => t.asleep).length;
      summary.textContent = `${bytes(total)} in use${all.length ? `, ${count(all.length, 'tab')}${asleep ? `, ${asleep} asleep` : ''}` : ''}`;
      const top = all.sort((a, b) => (mem.get(b.id) ?? 0) - (mem.get(a.id) ?? 0)).slice(0, 6);
      list.replaceChildren(...top.map((t) => h('div.row', h('button.link', { onclick: () => call('activate', t.id) }, favicon(t.icon, t.url), h('span.title', { translate: 'no' }, t.title)),
        h('span.num', t.asleep ? 'Asleep' : bytes(mem.get(t.id) ?? 0)),
        t.asleep ? h('span.icon') : iconButton('moon', `Put ${t.title} to sleep`, () => call('sleep', t.id).then(() => setTimeout(this.update.bind(this), 400))))),
      all.length ? '' : empty('Pages you open show up here with the memory they use.'));
    } };
  },
  shields() {
    const n = h('p.figure');
    const list = h('div.rows');
    const rest = h('p.lede');
    return { body: [n, rest, list], async update() {
      const s = await call('stats');
      n.replaceChildren(s.blocked.toLocaleString('en'), h('small', ' blocked'));
      rest.textContent = [s.https && `${count(s.https, 'page')} moved to HTTPS`, s.params && `${count(s.params, 'link')} cleaned`].filter(Boolean).join(', ') || `${s.total.toLocaleString('en')} since you started`;
      const max = s.hosts[0]?.[1] ?? 1;
      list.replaceChildren(...s.hosts.map(([host, c]) => h('div.row.meter', { style: `--v:${c / max}` }, h('span.title', { translate: 'no' }, host), h('span.num', c.toLocaleString('en')))));
    } };
  },
  later() {
    const list = h('div.rows');
    return { body: [list], update() {
      const back = [...app.saved.snoozed].sort((a, b) => a.until - b.until).slice(0, 4);
      const items = app.saved.later.slice(0, 6 - Math.min(4, back.length));
      list.replaceChildren(...back.map((s) => h('div.row', h('button.link', { title: s.url, onclick: () => call('wakeSnoozed', s.id, true) }, favicon(s.icon, s.url), h('span.title', s.title)), h('span.num.chip', icon('alarm-clock', 14), sayWhen(s.until, new Date(), h12())), iconButton('x', `Forget ${s.title}`, () => call('wakeSnoozed', s.id, false)))),
        ...items.map((x) => link(x, iconButton('check', `Done with ${x.title}`, () => call('forgetLater', x.id)))), items.length + back.length ? '' : empty('Save a page from its right-click menu, or snooze a tab, and it waits here.'));
    } };
  },
  note() {
    let timer;
    const area = h('textarea', { placeholder: 'Write anything. It stays on this computer.', 'aria-label': 'Note', value: app.saved.note, oninput() {
      app.saved.note = this.value;
      fit();
      clearTimeout(timer);
      timer = setTimeout(() => call('note', this.value), 300);
    } });
    // Something pasted without a single space, such as a picture as text, takes the interface's own font seconds to lay out.
    const fit = () => { area.style.fontFamily = /\S{5000}/.test(area.value) ? 'sans-serif' : ''; };
    fit();
    return { body: [area], update() { if (document.activeElement !== area && area.value !== app.saved.note) { area.value = app.saved.note; fit(); } } };
  },
  focus() {
    const n = h('p.figure');
    const line = h('div.progress');
    const btn = h('button', { onclick: () => call('focusSession') });
    const what = h('p.lede');
    return { body: [n, line, what, btn], tick: true, update() {
      const f = app.state.focus;
      const left = f ? Math.max(0, f.until - Date.now()) : app.settings['focus.minutes'] * 60_000;
      n.textContent = `${Math.floor(left / 60_000)}:${String(Math.floor(left / 1000) % 60).padStart(2, '0')}`;
      line.style.setProperty('--v', f ? 1 - left / (f.minutes * 60_000) : 0);
      btn.textContent = f ? 'End session' : 'Start session';
      const sites = app.settings['focus.sites'].split(/[\s,]+/).filter(Boolean).length;
      what.textContent = f ? `${count(sites, 'site')} held back` : `Holds back ${count(sites, 'distracting site')}`;
    } };
  },
  calendar: () => calendar({ tasks: () => app.saved.tasks, words: (t) => sayWhen(t.due, new Date(), h12()) }),
  collections() {
    const list = h('div.rows');
    return { body: [list], update() {
      const all = app.saved.collections;
      list.replaceChildren(...all.slice(0, 6).map((c) => h('div.row', h('button.link', { onclick: () => call('command', 'open.collections') }, icon('folder'), h('span.title', { translate: 'no' }, c.name)), h('span.num', count(c.items.length, 'page')))),
        all.length ? '' : empty('Gather pages for a trip or a project from a page’s right-click menu.'));
    } };
  },
  recent() {
    const list = h('div.rows');
    return { body: [list], update() {
      const { closed } = app.state;
      list.replaceChildren(...closed.map((t) => h('div.row', h('button.link', { onclick: () => call('reopen', t.i), title: t.url }, favicon(null, t.url), h('span.title', t.title || t.url), h('span.sub', hostname(t.url))))), closed.length ? '' : empty('Tabs you close can be reopened from here.'));
    } };
  },
};
/** Open to a suite, which adds panels of its own. */
export const homeParts = { PANELS, NAMES, LEADS, ABOUT, world: null, offers: () => true }; // world(space) gives a panel for what a world is for, and offers(id) says whether one can be used.

const seen = new Set(); // Worlds whose tree has already grown in since launch.

/** The sky, the tree, and the open pages hanging in it. */
function scenery(el, field, dock) {
  const canvas = h('canvas', { 'aria-hidden': 'true' });
  const fruit = h('div.fruit', { 'aria-hidden': 'true' });
  const sky = h('div.sky', { 'aria-hidden': 'true' }, h('div.orb'), canvas);
  let shape = '';
  let frame = 0;
  const hang = (spot) => {
    const mine = app.state.tabs.filter((t) => t.spaceId === app.state.spaceId && (!t.page || t.page === 'held')).slice(0, 14);
    const { spots } = treeFor(app.state.spaceId);
    reconcile(fruit, mine.slice(0, spots.length), (t) => t.id, (t) => h('button', { tabindex: '-1', onclick: () => call('activate', t.id) }), (b, t) => {
      const s = spots[mine.indexOf(t)];
      b.style.cssText = `left:${spot.left + s.x * spot.scale}px;top:${spot.top + s.y * spot.scale}px`;
      b.title = t.title;
      b.classList.toggle('asleep', t.asleep);
      const face = JSON.stringify([t.icon, t.url]);
      if (b.face !== face) { b.face = face; b.replaceChildren(favicon(t.icon, t.url, 14)); }
    });
  };
  function draw() {
    const scene = app.settings['home.scene'];
    const on = scene === 'tree';
    el.classList.toggle('bare', !on);
    const photo = scene === 'picture' && app.picture;
    el.classList.toggle('pictured', !!photo);
    el.style.setProperty('--picture', photo ? `url(ygg://ui/picture?${app.picture})` : 'none');
    const now = new Date();
    const dark = document.documentElement.dataset.theme === 'dark';
    const s = skyAt(now, dark);
    sky.style.cssText = `--top:${s.top};--low:${s.low};--x:${s.x};--y:${s.y}`;
    sky.classList.toggle('night', !s.day);
    if (!on) { fruit.replaceChildren(); return; }
    const base = el.getBoundingClientRect();
    if (!base.width) return;
    const f = field.getBoundingClientRect();
    const ground = f.top - base.top + el.scrollTop;
    const sites = [...dock.querySelectorAll('.seat')].map((x) => { const r = x.getBoundingClientRect(); return { x: r.x + r.width / 2 - base.x, y: r.y - base.y + el.scrollTop - 5, row: r.y }; });
    const first = sites.filter((x) => x.row === sites[0].row); // Only the top row, or roots would cross the names above.
    const style = getComputedStyle(el);
    const colour = (n) => style.getPropertyValue(n);
    const colours = { bark: colour('--bark'), leaves: [colour('--leaf-1'), colour('--leaf-2'), colour('--leaf-3')] };
    const words = el.querySelector('.top > div').getBoundingClientRect();
    const beside = base.width >= 1000; // Otherwise the tree grows below the greeting.
    const spot = placeTree(base.width, ground, beside ? 26 : words.bottom - base.top + el.scrollTop - 6);
    const next = JSON.stringify([base.width, ground, spot.scale, f.bottom, first, colours, app.state.spaceId, devicePixelRatio]);
    hang(spot);
    if (next === shape) return;
    shape = next;
    cancelAnimationFrame(frame);
    const tall = (first[0]?.y ?? ground + f.height) + 4;
    const paint = (grownTo) => {
      canvas.width = base.width * devicePixelRatio;
      canvas.height = tall * devicePixelRatio;
      canvas.style.cssText = `width:${base.width}px;height:${tall}px`;
      const ctx = canvas.getContext('2d');
      ctx.scale(devicePixelRatio, devicePixelRatio);
      drawTree(ctx, treeFor(app.state.spaceId), spot, colours, grownTo);
      drawRoots(ctx, { x: base.width / 2, y: ground + f.height }, first, colours, Math.min(1, grownTo * 1.6));
    };
    if (seen.has(app.state.spaceId) || matchMedia('(prefers-reduced-motion: reduce)').matches || app.settings['look.still']) { paint(1); return; }
    seen.add(app.state.spaceId);
    const start = performance.now();
    fruit.classList.add('waiting');
    const run = (t) => {
      const p = Math.min(1, Math.max(0, (t - start) / 1100));
      paint(1 - (1 - p) ** 3);
      if (p < 1) frame = requestAnimationFrame(run); else fruit.classList.remove('waiting');
    };
    frame = requestAnimationFrame(run);
  }
  const watch = new ResizeObserver(draw);
  watch.observe(el); watch.observe(dock);
  return { sky, fruit, draw, stop() { cancelAnimationFrame(frame); watch.disconnect(); } };
}

export function home() {
  const hello = h('h1');
  const date = h('p.date');
  const brief = h('div.brief-row', { role: 'group', 'aria-label': 'Today' });
  let said = '';
  const field = commandField({ placeholder: 'Search, open, or ask for a tool', idle: false });
  field.el.querySelector('.field').append(h('span.hint', { 'aria-hidden': 'true' }, h('kbd', '+'), 'task', h('kbd', '>'), 'command', h('kbd', '@'), 'tab'));
  const dock = h('div.dock');
  const board = h('div.board');
  const tray = h('div.tray');
  const arrangeBtn = h('button.quiet', { onclick: () => { arranging = !arranging; build(); } });
  const addBtn = h('button.quiet', { onclick: () => { arranging = true; build(); (tray.querySelector('button') ?? arrangeBtn).focus(); } }, icon('plus', 16), 'Widgets');
  let arranging = false;
  let panels = [];
  let shape = '';
  let minute = -1;
  const el = h('div.page.home', { tabindex: '-1' }, h('div.sheet', h('div.top', h('div', hello, date, brief), h('div.home-tools', addBtn, arrangeBtn)), field.el, dock, tray, board));
  const scene = scenery(el, field.el, dock);
  el.prepend(scene.sky, scene.fruit);

  const space = () => app.state.spaces.find((s) => s.id === app.state.spaceId);
  const shapeNow = () => JSON.stringify([app.settings['home.modules'], arranging, space()?.kind, Object.keys(NAMES).filter(homeParts.offers)]);
  const save = (mods) => call('set', 'home.modules', mods);
  function build() {
    const all = app.settings['home.modules'];
    const mods = all.filter((m) => homeParts.offers(m.id));
    shape = shapeNow();
    arrangeBtn.textContent = arranging ? 'Done' : 'Arrange';
    addBtn.hidden = arranging;
    board.classList.toggle('arranging', arranging);
    panels = [];
    dock.replaceChildren();
    dock.classList.toggle('arranging', arranging);
    board.replaceChildren(...mods.map(({ id, wide }, i) => {
      const p = PANELS[id]();
      panels.push(p);
      const swap = (j) => { const m = [...mods]; [m[i], m[j]] = [m[j], m[i]]; save(m); };
      const docked = id === 'launch'; // Always under the command field, where the roots are.
      const tools = arranging && h('div.tools',
        !docked && i > 0 && iconButton('arrow-left', `Move ${NAMES[id]} earlier`, () => swap(i - 1)),
        !docked && i < mods.length - 1 && iconButton('arrow-right', `Move ${NAMES[id]} later`, () => swap(i + 1)),
        !docked && iconButton(wide ? 'minimize-2' : 'maximize-2', wide ? `Make ${NAMES[id]} narrower` : `Make ${NAMES[id]} wider`, () => save(mods.map((m) => (m.id === id ? { id, wide: !wide } : m)))),
        iconButton('eye-off', `Hide ${NAMES[id]}`, () => save(mods.filter((m) => m.id !== id))));
      const section = h(`section.panel${wide ? '.wide' : ''}`, { 'data-panel': id, draggable: arranging && !docked ? 'true' : null, 'aria-label': NAMES[id] }, h('h2', h('span', NAMES[id]), tools || (LEADS[id] && h('button.lead', { onclick: () => call('command', LEADS[id][1]) }, LEADS[id][0], icon('arrow-right', 14)))), h('div.body', { inert: arranging }, p.body));
      if (arranging) {
        section.ondragstart = (e) => { e.dataTransfer.setData('text/ygg-panel', id); e.dataTransfer.effectAllowed = 'move'; };
        section.ondragover = (e) => { if (e.dataTransfer.types.includes('text/ygg-panel')) { e.preventDefault(); section.classList.add('over'); } };
        section.ondragleave = () => section.classList.remove('over');
        section.ondrop = (e) => {
          e.preventDefault();
          const from = mods.findIndex((m) => m.id === e.dataTransfer.getData('text/ygg-panel'));
          if (from < 0 || from === i) return section.classList.remove('over');
          const m = [...mods];
          m.splice(i, 0, m.splice(from, 1)[0]);
          return save(m);
        };
      }
      if (docked) { dock.append(section); return ''; }
      return section;
    }).filter(Boolean));
    const own = !arranging && homeParts.world?.(space());
    if (own) board.prepend(own);
    const hidden = Object.keys(NAMES).filter((id) => homeParts.offers(id) && !mods.some((m) => m.id === id));
    tray.hidden = !arranging || !hidden.length;
    const add = async (id, i) => { await save([...mods, { id, wide: ABOUT[id]?.[2] ?? false }]); requestAnimationFrame(() => { board.querySelector(`[data-panel="${id}"]`)?.scrollIntoView({ block: 'nearest' }); (tray.querySelectorAll('button')[i] ?? tray.querySelector('button') ?? arrangeBtn).focus({ preventScroll: true }); }); };
    tray.replaceChildren(h('h2', 'Add widgets'), h('ul.gallery', hidden.map((id, i) => h('li', h('button', { onclick: () => add(id, i), 'aria-label': `Add ${NAMES[id]}` }, h('span.seat', icon(ABOUT[id]?.[0] ?? 'plus', 18)), h('span', h('strong', NAMES[id]), h('span.sub', ABOUT[id]?.[1] ?? '')), icon('plus', 16))))));
    for (const p of panels) p.update();
    scene.draw();
  }
  function tick() {
    const now = new Date();
    const hour = now.getHours();
    const part = hour < 5 ? 'Good night' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
    const name = app.settings['home.name'];
    const time = app.settings['home.clock'] === 'off' ? '' : now.toLocaleTimeString('en-GB', { hour: 'numeric', minute: '2-digit', hour12: h12() });
    const line = now.toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long' });
    hello.textContent = name ? `${part}, ${name}` : part;
    date.replaceChildren(...(time ? [h('time', time)] : []), line);
    summary(now);
    for (const p of panels) if (p.tick) p.update();
    if (now.getMinutes() !== minute) { minute = now.getMinutes(); scene.draw(); }
  }
  /** What needs attention today, each a way to get to it. Nothing is shown when nothing does. */
  function summary(now) {
    const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
    const due = app.saved.tasks.filter((t) => !t.done && t.due && t.due < end);
    const late = due.filter((t) => t.due < now).length;
    const next = app.saved.snoozed.filter((s) => s.until < end).sort((a, b) => a.until - b.until);
    const chips = [
      app.updates.phase === 'ready' && ['refresh-cw', 'Restart to update', () => call('command', 'app.restart'), true],
      app.watch.unread && ['bell', count(app.watch.unread, 'update'), () => call('command', 'open.updates'), true],
      due.length && ['check', late ? `${count(late, 'task')} overdue` : `${count(due.length, 'task')} due today`, () => board.querySelector('[data-panel="tasks"] input')?.focus(), late > 0],
      next.length && ['alarm-clock', `${next.length === 1 ? '1 tab returns' : `${next.length} tabs return`}, ${sayWhen(next[0].until, now, h12()).toLowerCase()}`, () => board.querySelector('[data-panel="later"]')?.scrollIntoView({ block: 'center' })],
      app.state.focus && ['leaf', 'Focus session on', () => board.querySelector('[data-panel="focus"]')?.scrollIntoView({ block: 'center' })],
      // Offered until it has been looked at, or there's something here already.
      !app.settings['home.settled'] && !app.saved.bookmarks.length && ['import', 'Bring your bookmarks and passwords over', () => call('command', 'open.import')],
    ].filter(Boolean);
    const text = JSON.stringify(chips.map((c) => [c[1], c[3]]));
    if (text === said) return;
    said = text;
    brief.replaceChildren(...chips.map(([glyph, label, go, hot]) => h(`button.pill${hot ? '.hot' : ''}`, { onclick: go }, icon(glyph, 16), label)));
    brief.hidden = !chips.length;
  }
  build();
  tick();
  const timer = setInterval(tick, 1000);
  const slow = setInterval(() => { if (!document.hidden) for (const p of panels) if (!p.tick) p.update(); }, 5000);
  return {
    el, focus: field.focus,
    update() {
      if (shapeNow() !== shape) build();
      else for (const p of panels) p.update();
      scene.draw();
      tick();
    },
    destroy() { scene.stop(); clearInterval(timer); clearInterval(slow); },
  };
}
