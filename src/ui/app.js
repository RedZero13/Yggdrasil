import { h, icon, iconButton, favicon, reconcile, hostname, count } from './dom.js';
import { app, call } from './state.js';
import { commandField, GLYPH } from './bar.js';
import { home, homeParts } from './home.js';
import { settings, clearers } from './settings.js';
import { library } from './library.js';
import { notesPage } from './notes.js';
import { masterForm } from './passwords.js';
import { formChoices } from './forms.js';
import { translatePanel } from './translate.js';
import { mainMenu, MAIN } from './menu.js';
import { updatesPage, EVERY, WHEN, pick } from './updates.js';
import { managerPage } from './manager.js';
import { reader as readAloud } from './speak.js';
import { listening } from './listen.js';
import { accountPicker, passkeyDialog } from './passkey.js';
import { castDialog, castRow } from './cast.js';
import { readingRow } from './reading.js';
import { outline } from '/shared/branches.js';
import { BAR_BUTTONS } from '/shared/settings.js';
import { speak } from './language.js';
import { datesIn, pickLanguage } from '/shared/language.js';
import { isHere } from '/shared/here.js';
import { laterTimes, sayWhen } from '/shared/when.js';
import { marksBar, editMark } from './marks.js';

const { ygg } = window;
const $ = (id) => document.getElementById(id);
const [root, side, bar, strip, panes, overlay] = ['app', 'side', 'bar', 'strip', 'panes', 'overlay'].map($);
const PAGES = { home, settings, library, updates: updatesPage, notes: notesPage, manager: managerPage, error: errorPage, held: heldPage };

const current = () => app.state.tabs.find((t) => t.id === app.state.active);
const space = () => app.state.spaces.find((s) => s.id === app.state.spaceId) ?? app.state.spaces[0];
const command = (id) => () => call('command', id);

// ── Look ──────────────────────────────────────────────────────────────────

function dress() {
  const s = app.settings;
  const hue = app.state.isPrivate ? 300 : app.state.webapp?.hue ?? space().hue ?? s['look.hue'];
  const el = document.documentElement;
  // Buttons fade between colours. A new look must not: the text would start in the old look's colour, dark on dark.
  el.dataset.dressing = '';
  el.dataset.theme = app.dark || app.state.isPrivate ? 'dark' : 'light';
  el.dataset.density = s['look.density'];
  el.dataset.frame = s['look.frame'];
  el.dataset.font = s['look.font'];
  el.dataset.contrast = s['look.contrast'] ? 'more' : '';
  el.dataset.still = s['look.still'];
  el.style.setProperty('--scale', s['look.scale'] / 100);
  el.style.setProperty('--hue', hue);
  el.style.setProperty('--tint', s['look.tint'] / 100);
  el.style.setProperty('--radius', `${s['look.radius']}px`);
  el.style.setProperty('--gap', s['look.radius'] ? '10px' : '0px');
  el.style.setProperty('--side', `${s['tabs.width']}px`);
  root.dataset.tabs = app.state.webapp ? 'none' : s['tabs.position'];
  root.dataset.rail = !app.state.webapp && s['tabs.rail'] && s['tabs.position'] !== 'top';
  root.dataset.mac = ygg.mac && !app.state.fullscreen;
  if ($('user-css').textContent !== s['look.css']) $('user-css').textContent = s['look.css'];
  for (const a of document.getAnimations()) if (a instanceof CSSTransition) a.finish(); // Also works out every colour now, while fades are off
  delete el.dataset.dressing;
}

// ── Sidebar ───────────────────────────────────────────────────────────────

const spaceButton = h('button.space', { onclick: () => openSpaces(), 'aria-haspopup': 'dialog' });
const pinned = h('div.pinned', { role: 'group', 'aria-label': 'Pinned tabs' });
const tabs = h('div.tabs', { role: 'group', 'aria-label': 'Open tabs' });
const newTab = h('button.new', { onclick: command('tab.new'), title: 'New tab' }, icon('plus'), h('span', 'New tab'));
const spaces = h('div.spaces', { role: 'group', 'aria-label': 'Worlds' });
const downloads = iconButton('download', 'Downloads', command('open.downloads'));
const updates = h('button.icon.inbox', { onclick: command('open.updates') }, icon('bell'), h('span.badge'));
side.append(h('div.head', spaceButton, iconButton('panel-left', 'Collapse or expand the sidebar', command('window.sidebar'), { class: 'collapse' })), pinned, tabs, newTab, h('div.fill'),
  h('div.foot', spaces, h('div.foot-tools', updates, downloads, iconButton('library', 'Library', command('open.bookmarks')), iconButton('settings', 'Settings', command('open.settings')))));
side.append(h('div.grab', { 'aria-hidden': 'true', onpointerdown(e) {
  e.target.setPointerCapture(e.pointerId);
  const right = app.settings['tabs.position'] === 'right';
  e.target.onpointermove = (m) => { const w = Math.round(Math.min(440, Math.max(200, right ? innerWidth - m.clientX : m.clientX))); app.settings['tabs.width'] = w; dress(); layout(); };
  e.target.onpointerup = () => { e.target.onpointermove = null; call('set', 'tabs.width', app.settings['tabs.width']); };
} }));

const folded = new Set(); // Tabs whose branches are tucked away.
const TAB_GLYPH = { home: 'house', settings: 'settings', library: 'library', updates: 'bell', notes: 'notebook-pen', manager: 'gauge' };

// Several tabs at once. Command- or Control-click adds one, Shift-click takes everything up to it; both work with Enter too.
const picked = () => app.state.picked;
const choose = (ids) => { if (ids.length || picked().length) call('pick', ids); };
const these = (id) => (picked().includes(id) ? picked() : [id]).join(); // What a drag that starts on this tab carries.
let from = null; // Where a Shift-click starts counting
function press(e, id) {
  const mod = ygg.mac ? e.metaKey : e.ctrlKey;
  const now = picked().length ? picked() : [app.state.active];
  if (e.shiftKey) {
    const row = [...side.querySelectorAll('.tab')].map((el) => el.dataset.key);
    const [a, b] = [Math.max(0, row.indexOf(from ?? app.state.active)), row.indexOf(id)].sort((x, y) => x - y);
    choose([...new Set([...(mod ? now : []), ...row.slice(a, b + 1)])]);
  } else if (mod) {
    const next = now.includes(id) ? now.filter((x) => x !== id) : [...now, id];
    from = next.length > 1 ? id : null;
    choose(next);
  } else { from = null; call('activate', id); }
}
const pickedText = h('span.title', { role: 'status' });
const picks = h('div.picks', { role: 'group', 'aria-label': 'Selected tabs', hidden: true }, pickedText,
  iconButton('folder-plus', 'Group the selected tabs', () => call('tabsDo', 'group')), iconButton('bookmark', 'Bookmark the selected tabs', () => call('tabsDo', 'bookmark')),
  iconButton('trash-2', 'Close the selected tabs', () => call('tabsDo', 'close')), iconButton('x', 'Clear the selection', () => choose([])));
tabs.after(picks);
side.addEventListener('keydown', (e) => { if (e.key === 'Escape' && picked().length) { e.stopPropagation(); choose([]); } });

function makeTab({ id }) {
  const el = h('div.tab', {
    draggable: 'true',
    oncontextmenu: (e) => { e.preventDefault(); if (!picked().includes(id)) choose([]); call('tabMenu', id); },
    onauxclick: (e) => { if (e.button === 1) call('close', id); },
    ondragstart: (e) => { e.dataTransfer.setData('text/ygg-tab', these(id)); e.dataTransfer.effectAllowed = 'move'; },
    ondragend: (e) => { if (e.dataTransfer.dropEffect === 'none') call('tearOff', these(id), e.screenX, e.screenY); },
    ondragover: (e) => { if (e.dataTransfer.types.includes('text/ygg-tab')) { e.preventDefault(); el.classList.add('over'); } },
    ondragleave: () => el.classList.remove('over'),
    ondrop: (e) => { e.preventDefault(); e.stopPropagation(); el.classList.remove('over'); call('move', e.dataTransfer.getData('text/ygg-tab'), id); },
  }, h('span.limbs', { 'aria-hidden': 'true' }), h('button.body', { onclick: (e) => press(e, id), onkeydown: (e) => { if (e.key === 'Enter' && (ygg.mac ? e.metaKey : e.ctrlKey)) { e.preventDefault(); press(e, id); } } }, h('span.glyph'), h('span.title')), h('span.sound'),
    h('button.fold', { onclick: () => { if (folded.has(id)) folded.delete(id); else folded.add(id); drawSide(); } }, h('span.num'), icon('chevron-down', 14)), iconButton('x', 'Close tab', () => call('close', id), { class: 'close' }));
  return el;
}

function makeGroup({ id }) {
  const el = h('div.grouphead', {
    oncontextmenu: (e) => { e.preventDefault(); call('groupMenu', id); },
    ondragover: (e) => { if (e.dataTransfer.types.includes('text/ygg-tab')) { e.preventDefault(); el.classList.add('over'); } },
    ondragleave: () => el.classList.remove('over'),
    ondrop: (e) => { e.preventDefault(); e.stopPropagation(); el.classList.remove('over'); call('group', e.dataTransfer.getData('text/ygg-tab'), id); },
  }, h('button.body', { onclick: () => call('editGroup', id, { folded: !app.state.groups.find((g) => g.id === id)?.folded }) }, icon('chevron-down', 14), h('span.title'), h('span.num')),
  iconButton('ellipsis-vertical', 'Group options', () => call('groupMenu', id)));
  return el;
}
function drawGroup(el, { group, count: n }) {
  el.style.setProperty('--g', group.hue);
  el.classList.toggle('shut', group.folded);
  const name = group.name || 'Unnamed group';
  el.querySelector('.title').textContent = name;
  el.querySelector('.num').textContent = n;
  const body = el.querySelector('.body');
  body.setAttribute('aria-expanded', String(!group.folded));
  body.title = name;
  el.lastChild.setAttribute('aria-label', `Options for ${name}`);
}

function drawTab(el, t) {
  const active = t.id === app.state.active;
  el.classList.toggle('active', active);
  el.classList.toggle('shown', app.state.visible.includes(t.id));
  el.classList.toggle('asleep', t.asleep && !t.page);
  const body = el.querySelector('.body');
  body.toggleAttribute('aria-current', active);
  if (active) body.setAttribute('aria-current', 'page');
  const several = picked().length > 0;
  el.classList.toggle('picked', picked().includes(t.id));
  if (several) body.setAttribute('aria-pressed', String(picked().includes(t.id))); else body.removeAttribute('aria-pressed');
  body.title = `${t.title}${t.asleep && !t.page ? ' (asleep)' : ''}`;
  el.querySelector('.title').setAttribute('translate', t.page ? 'yes' : 'no'); // What a site calls itself stays as it is.
  el.querySelector('.title').textContent = t.title;
  el.querySelector('.close').setAttribute('aria-label', `Close ${t.title}`);
  const face = JSON.stringify([t.icon, t.page, hostname(t.url), t.app?.icon, t.loading]);
  if (el.face !== face) {
    el.face = face;
    el.querySelector('.glyph').replaceChildren(t.loading ? h('span.spinner') : TAB_GLYPH[t.page] ?? t.app?.icon ? icon(TAB_GLYPH[t.page] ?? t.app.icon) : favicon(t.icon, t.url, 18));
  }
  const sound = t.muted ? 'volume-x' : t.audible ? 'volume-2' : '';
  if (el.sound !== sound) { el.sound = sound; el.querySelector('.sound').replaceChildren(sound ? icon(sound, 14) : ''); }
  if (active && !el.wasActive) el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  el.wasActive = active;
}

for (const zone of [tabs, side]) {
  zone.addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes('text/ygg-tab')) e.preventDefault(); });
}
tabs.addEventListener('drop', (e) => { const id = e.dataTransfer.getData('text/ygg-tab'); if (id) call('move', id, null); });

function drawSide() {
  const mine = app.state.tabs.filter((t) => t.spaceId === app.state.spaceId);
  for (let t = current(); t?.parent; t = app.state.tabs.find((x) => x.id === t.parent)) folded.delete(t.parent); // Never hide the tab in use.
  spaceButton.replaceChildren(h('span.dot', { style: dotStyle(space()) }), h('span.title', app.state.name || space().name, app.state.profile ? h('span.who', app.state.profile) : ''), icon('chevron-down', 14));
  spaceButton.setAttribute('aria-label', `World: ${space().name}${app.state.name ? `, window: ${app.state.name}` : ''}${app.state.profile ? `, profile: ${app.state.profile}` : ''}`);
  spaceButton.disabled = app.state.isPrivate;
  reconcile(pinned, mine.filter((t) => t.pinned), (t) => t.id, makeTab, drawTab);
  pinned.hidden = !pinned.childElementCount;
  const top = app.settings['tabs.position'] === 'top';
  const groups = app.state.groups.filter((g) => g.spaceId === app.state.spaceId);
  reconcile(tabs, outline(mine.filter((t) => !t.pinned), groups, top ? new Set() : folded, app.state.active), (r) => (r.group ? `g:${r.group.id}` : r.tab.id), (r) => (r.group ? makeGroup(r.group) : makeTab(r.tab)), (el, r) => {
    if (r.group) { drawGroup(el, r); return; }
    drawTab(el, r.tab);
    el.classList.toggle('grouped', !!r.in);
    if (r.in) el.style.setProperty('--g', r.in.hue);
    const limbs = r.limbs.join();
    if (el.limbs !== limbs) { el.limbs = limbs; el.firstChild.replaceChildren(...r.limbs.map((l) => h(`i.${l}`))); }
    el.style.setProperty('--depth', r.depth);
    const fold = el.querySelector('.fold');
    const shut = folded.has(r.tab.id) && r.count > 0;
    fold.hidden = !r.count || top;
    fold.classList.toggle('shut', shut);
    fold.setAttribute('aria-expanded', String(!shut));
    fold.setAttribute('aria-label', `${shut ? 'Show' : 'Hide'} ${r.count === 1 ? 'the page' : `the ${r.count} pages`} opened from ${r.tab.title}`);
    fold.firstChild.textContent = shut ? r.count : '';
  });
  picks.hidden = !picked().length;
  const many = picked().length ? `${count(picked().length, 'tab')} selected` : '';
  if (pickedText.textContent !== many) pickedText.textContent = many;
  spaces.hidden = app.state.spaces.length < 2;
  reconcile(spaces, app.state.spaces, (s) => s.id, (s) => h('button.dot-button', {
    onclick: () => call('space', s.id),
    ondragover: (e) => { if (e.dataTransfer.types.includes('text/ygg-tab')) e.preventDefault(); },
    ondrop: (e) => { e.preventDefault(); e.stopPropagation(); call('move', e.dataTransfer.getData('text/ygg-tab'), null, s.id); },
  }, h('span.dot')), (el, s) => {
    el.title = s.name;
    el.setAttribute('aria-label', `World: ${s.name}`);
    el.setAttribute('aria-pressed', String(s.id === app.state.spaceId));
    el.firstChild.style.cssText = dotStyle(s);
  });
  const { unread } = app.watch;
  updates.lastChild.textContent = unread > 99 ? '99+' : unread || '';
  updates.title = unread ? `Updates, ${unread} unread` : 'Updates';
  updates.setAttribute('aria-label', updates.title);
  downloads.classList.toggle('busy', app.downloads.some((d) => d.state === 'progressing'));
}
const dotStyle = (s) => `--n:${s.hue ?? app.settings['look.hue']}`;

// ── Toolbar ───────────────────────────────────────────────────────────────

const back = iconButton('arrow-left', 'Back', command('page.back'));
const forward = iconButton('arrow-right', 'Forward', command('page.forward'));
for (const [el, way] of [[back, 'back'], [forward, 'forward']]) { // Held down or right-clicked, they show where the tab has been.
  const show = () => { const r = el.getBoundingClientRect(); call('trailMenu', way, { x: r.left, y: r.bottom + 4 }); };
  let held;
  el.addEventListener('contextmenu', (e) => { e.preventDefault(); clearTimeout(held); show(); });
  el.addEventListener('pointerdown', (e) => { if (e.button === 0) held = setTimeout(() => { el.addEventListener('click', (c) => { c.stopImmediatePropagation(); }, { capture: true, once: true }); show(); }, 450); });
  for (const end of ['pointerup', 'pointerleave', 'pointercancel']) el.addEventListener(end, () => clearTimeout(held));
}
const reload = iconButton('rotate-cw', 'Reload', command('page.reload'));
const address = h('button.address', { onclick: () => editAddress() });
const shield = h('button.shield', { onclick: () => openSite(), 'aria-haspopup': 'dialog' });
const wordsButton = h('button.login', { onclick: () => openTranslate(), 'aria-haspopup': 'dialog' }, icon('languages'));
const formButton = h('button.login', { onclick: () => openForms(), 'aria-haspopup': 'dialog' });
const keyButton = h('button.login', { onclick: () => openLogins(), 'aria-haspopup': 'dialog' });
const reader = iconButton('book-open', 'Reading mode', command('page.reader'));
const mark = iconButton('bookmark', 'Bookmark this page', command('page.bookmark'));
const chosen = h('div.group.chosen', { role: 'group', 'aria-label': 'Toolbar' });
const menuButton = iconButton('ellipsis-vertical', 'Main menu', () => openMenu(), { 'aria-haspopup': 'menu' });
const actions = h('div.group.actions-bar', { role: 'group', 'aria-label': 'Extensions' });
bar.append(h('div.group', back, forward, reload), h('div.where', shield, address, wordsButton, formButton, keyButton, reader, mark), h('div.group', actions, chosen, menuButton),
  ygg.mac ? '' : h('div.window', iconButton('minus', 'Minimise', () => call('minimize')), iconButton('square', 'Maximise', () => call('maximize')), iconButton('x', 'Close window', () => call('closeWindow'), { class: 'danger' })));

let notice = null;
let hover = '';

function drawBar() {
  const t = current();
  if (!t) return;
  back.disabled = !t.back;
  forward.disabled = !t.forward;
  const web = !t.page && /^https?:/.test(t.url);
  reload.disabled = !!t.page && t.page !== 'error';
  reader.disabled = !web;
  reader.hidden = !web;
  mark.hidden = !web;
  reader.setAttribute('aria-pressed', String(t.reader));
  mark.disabled = !web;
  mark.setAttribute('aria-pressed', String(t.saved));
  mark.setAttribute('aria-label', t.saved ? 'Remove bookmark' : 'Bookmark this page');
  const pressed = { split: app.state.visible.length > 1, watch: t.watched, reader: t.reader, focus: !!app.state.focus, speak: speaker.on, captions: app.state.captions, dictate: listener.kind === 'type', cast: tv.on };
  chosen.hidden = !!app.state.webapp;
  mark.hidden = mark.hidden || !!app.state.webapp;
  const forPages = new Set(['watch', 'reader', 'speak', 'captions', 'later', 'capture', 'snooze', 'devtools']);
  reconcile(chosen, app.settings['bar.items'].map((id) => BAR_BUTTONS.find((b) => b[0] === id)).filter(Boolean), (b) => b[0], ([, cmd, glyph, label]) => iconButton(glyph, label, command(cmd), { class: 'spare' }), (el, [id]) => {
    if (id in pressed) el.setAttribute('aria-pressed', String(!!pressed[id]));
    el.disabled = forPages.has(id) && !web;
  });
  keyButton.hidden = !web || !t.key;
  if (t.key) {
    const what = { fill: 'Fill a saved password', locked: 'Unlock passwords', new: 'Suggest a password' }[t.key];
    keyButton.title = what;
    keyButton.setAttribute('aria-label', what);
    keyButton.replaceChildren(icon('key-round'));
  }
  wordsButton.hidden = !web || !t.translate;
  if (t.translate) {
    const what = { offer: 'Translate this page', fetching: 'Downloading the language', working: 'Translating', done: 'Translated. Show options' }[t.translate];
    wordsButton.title = what;
    wordsButton.setAttribute('aria-label', what);
    wordsButton.classList.toggle('busy', t.translate === 'fetching' || t.translate === 'working');
    wordsButton.classList.toggle('done', t.translate === 'done');
  }
  formButton.hidden = !web || !t.fields;
  if (t.fields) {
    const what = t.fields === 'card' ? 'Fill in a card' : 'Fill in an address';
    formButton.title = what;
    formButton.setAttribute('aria-label', what);
    formButton.replaceChildren(icon(t.fields === 'card' ? 'credit-card' : 'map-pin'));
  }
  shield.hidden = !web;
  shield.classList.toggle('off', !t.shields);
  const label = t.shields ? `Shields on, ${t.blocked} blocked` : 'Shields off';
  shield.title = label;
  shield.setAttribute('aria-label', label);
  bar.classList.toggle('at-home', t.page === 'home' && !notice);
  shield.replaceChildren(icon(t.shields ? 'shield' : 'shield-off'), t.blocked ? h('span.num', t.blocked > 999 ? '999+' : String(t.blocked)) : '');
  address.classList.toggle('status', !!(notice || hover));
  // The address line doubles as the status line, so nothing ever pops up over a page.
  if (notice) address.replaceChildren(h('span.host', notice.text));
  else if (hover) address.replaceChildren(h('span.path', hover));
  else if (app.state.webapp && t.inside) address.replaceChildren(favicon(app.state.webapp.icon, t.url, 18), h('span.host', app.state.webapp.name));
  else if (t.app) address.replaceChildren(icon(t.app.icon, 16), h('span.host', t.app.name), h('span.path', t.title === t.app.name ? '' : t.title));
  else if (t.page && !['error', 'held'].includes(t.page)) address.replaceChildren(h('span.path', 'Search or enter address'));
  else {
    let u;
    try { u = new URL(t.url); } catch { /* blank */ }
    address.replaceChildren(u && web && u.protocol === 'http:' && !isHere(u.hostname) ? h('span.warn', icon('lock-open', 14), h('span', 'Not secure')) : '', h('span.host', { translate: 'no' }, u?.host.replace(/^www\./, '') || t.url), h('span.path', { translate: 'no' }, u?.host ? decode(u.pathname + u.search).replace(/^\/$/, '') : ''));
  }
  reconcile(actions, app.state.actions, (a) => a.id, ({ id }) => {
    const el = h('button.icon', { onclick: () => { const r = el.getBoundingClientRect(); call('extensionClick', id, { x: r.x, y: r.y, width: r.width, height: r.height }); } }, h('span.face'), h('span.badge'));
    return el;
  }, (el, a) => {
    el.title = a.title;
    el.setAttribute('aria-label', a.badge ? `${a.title}, ${a.badge}` : a.title);
    if (el.face !== a.icon) { el.face = a.icon; el.firstChild.replaceChildren(a.icon ? h('img', { src: a.icon, alt: '', width: 16, height: 16, draggable: 'false' }) : icon('puzzle')); }
    el.lastChild.textContent = a.badge;
  });
  actions.hidden = !app.state.actions.length;
  for (const el of bar.querySelectorAll('.act, .install')) el.remove();
  if (!notice && t.store) address.after(h('button.act', { disabled: t.store.added || !!app.state.adding, onclick: () => addExtension(t.store.id) }, t.store.added ? 'Added' : app.state.adding === t.store.id ? 'Adding…' : 'Add to Yggdrasil'));
  if (!notice && t.install) address.after(t.install === true ? iconButton('monitor-down', 'Install this site as an app', openInstall, { class: 'install' }) : h('button.act', { onclick: () => call('openApp', t.install) }, 'Open app'));
  if (!notice && t.app?.live) address.after(h('button.act', { title: t.app.live, onclick: () => call('go', t.app.live, true) }, 'Open live site'));
  if (notice?.action) address.after(h('button.act', { onclick: () => { const a = notice.action; notice = null; drawBar(); if (a.command) call('command', a.command); else if (a.download) call('download', a.download, 'show'); else call('go', a.url, true); } }, notice.action.label));
}
const decode = (s) => { try { return decodeURI(s); } catch { return s; } };

async function addExtension(id) {
  const result = await call('addExtension', id);
  if (result === 'added') say({ text: 'Extension added.' }); else if (result !== 'cancelled') say({ text: result });
}

function say(n) {
  clearTimeout(say.timer);
  notice = n;
  $('live').textContent = n.text;
  drawBar();
  say.timer = setTimeout(() => { notice = null; drawBar(); }, n.action ? 7000 : 3000);
}

// ── Strip: questions and find, which push the page down instead of covering it ──

let finding = false;
const listener = listening();
const tv = castRow();
const speaker = readAloud({ changed: () => { drawStrip(); drawBar(); }, say, spoken: (text) => { if (current()?.reader) call('readerDo', 'spoken', text); } });
const reading = readingRow((id) => call('command', id));
const found = h('span.num', { role: 'status' });
const findInput = h('input', { type: 'text', placeholder: 'Find in page', 'aria-label': 'Find in page', spellcheck: 'false',
  oninput() { if (!this.value) found.textContent = ''; call('find', this.value, { fresh: true }); },
  onkeydown(e) { if (e.key === 'Enter') { e.preventDefault(); call('find', this.value, { forward: !e.shiftKey }); } else if (e.key === 'Escape') stopFind(); } });
const findRow = h('div.find', icon('search'), findInput, found, iconButton('chevron-up', 'Previous match', () => call('find', findInput.value, { forward: false })), iconButton('chevron-down', 'Next match', () => call('find', findInput.value)), iconButton('x', 'Close find', () => stopFind()));
function startFind() {
  if (current()?.page) return;
  finding = true;
  drawStrip();
  findInput.focus();
  findInput.select();
  if (findInput.value) call('find', findInput.value, { fresh: true });
}
function stopFind() { finding = false; found.textContent = ''; call('find', ''); drawStrip(); call('focusPage'); }

function drawStrip() {
  const asks = app.state.asks.filter((a) => app.state.visible.includes(a.tabId));
  const offers = app.state.offers.filter((o) => app.state.visible.includes(o.tabId));
  const items = [...asks, ...offers, ...(current()?.reader ? [{ id: 'reading' }] : []), ...(speaker.on ? [{ id: 'speak' }] : []), ...(listener.on ? [{ id: 'listen' }] : []), ...(tv.on ? [{ id: 'tv' }] : []), ...(finding && !current()?.page ? [{ id: 'find' }] : [])];
  reconcile(strip, items, (a) => a.id, (a) => {
    if (a.id === 'find') return findRow;
    if (a.id === 'speak') return speaker.row;
    if (a.id === 'listen') return listener.row;
    if (a.id === 'tv') return tv.row;
    if (a.id === 'reading') return reading.row;
    if (a.verdict) return offerRow(a);
    if (a.form) return signInRow(a);
    const remember = h('input', { type: 'checkbox', checked: !app.state.isPrivate });
    return h('div.ask', { role: 'alertdialog', 'aria-label': 'Permission request' }, h('p', h('strong', a.host), a.yes ? ` ${a.text}` : ` wants to ${a.text}`, a.target ? h('span.sub', a.target.slice(0, 200)) : ''),
      app.state.isPrivate || a.once ? '' : h('label', remember, 'Remember'), h('button', { onclick: () => call('answer', a.id, false, remember.checked) }, a.no ?? 'Don’t allow'), h('button.primary', { onclick: () => call('answer', a.id, true, remember.checked) }, a.yes ?? 'Allow'));
  });
  if (current()?.reader) { reading.draw(); if (!current().loading) reading.outline(current().url); } else reading.forget();
  layout();
}

/** A site, or a proxy on the way to it, that asks for a name and password without a page of its own. */
function signInRow(a) {
  const user = h('input', { type: 'text', id: `user-${a.id}`, autocomplete: 'off', spellcheck: 'false', autocapitalize: 'none' });
  const password = h('input', { type: 'password', id: `pass-${a.id}`, autocomplete: 'off' });
  const row = h('form.ask.signin', { role: 'alertdialog', 'aria-label': `Sign in to ${a.host}`, 'aria-describedby': `why-${a.id}`, onsubmit(e) { e.preventDefault(); call('answer', a.id, true, false, { user: user.value, password: password.value }); } },
    h('p', { id: `why-${a.id}` }, h('strong', a.host), ` ${a.text}`), h('label', { for: user.id }, 'Name'), user, h('label', { for: password.id }, 'Password'), password,
    h('button', { type: 'button', onclick: () => call('answer', a.id, false) }, a.no), h('button.primary', { type: 'submit' }, a.yes));
  requestAnimationFrame(() => user.focus());
  return row;
}

function offerRow(o) {
  const answer = async (what) => {
    const state = await call('answerLogin', o.tabId, what);
    if (state === 'locked' || state === 'setup') openUnlock(state, () => call('answerLogin', o.tabId, 'save'));
  };
  return h('div.ask', { role: 'alertdialog', 'aria-label': 'Save password' }, h('p', o.verdict === 'update' ? 'Update the password for ' : 'Save the password for ', h('strong', o.user || o.host), o.user ? ` on ${o.host}?` : '?'),
    h('button', { onclick: () => answer('never') }, 'Never here'), h('button', { onclick: () => answer('no') }, 'Not now'), h('button.primary', { onclick: () => answer('save') }, o.verdict === 'update' ? 'Update' : 'Save'));
}

// ── Panes ─────────────────────────────────────────────────────────────────

const mounted = new Map(); // `${tab}:${page}` → page controller

function drawPanes() {
  const shown = app.state.visible.map((id) => app.state.tabs.find((t) => t.id === id)).filter(Boolean);
  const keep = new Set();
  reconcile(panes, shown, (t) => t.id, () => h('section.pane'), (el, t) => {
    el.classList.toggle('current', shown.length > 1 && t.id === app.state.active);
    el.onpointerdown = () => { if (t.id !== app.state.active) call('activate', t.id); };
    const key = t.page ? `${t.id}:${t.page}` : null;
    if (key) {
      keep.add(key);
      let page = mounted.get(key);
      if (!page) {
        page = PAGES[t.page](t);
        mounted.set(key, page);
        el.replaceChildren(page.el);
        if (t.id === app.state.active && !overlayOpen()) page.focus?.();
      } else page.update?.(t);
    } else el.replaceChildren();
  });
  for (const [k, p] of mounted) if (!keep.has(k)) { p.destroy?.(); mounted.delete(k); }
}

const panelBody = h('div.body');
const panelName = h('h2');
const panelWidth = { now: 360 };
const sizePanel = (w) => { panelWidth.now = Math.round(Math.min(innerWidth * 0.6, Math.max(280, w))); panel.style.width = `${panelWidth.now}px`; edge.setAttribute('aria-valuenow', panelWidth.now); layout(); };
const edge = h('div.edge', { role: 'separator', tabindex: 0, 'aria-orientation': 'vertical', 'aria-label': 'Side panel width', 'aria-valuemin': 280, 'aria-valuemax': 900, 'aria-valuenow': 360,
  onkeydown(e) { const by = { ArrowLeft: 20, ArrowRight: -20 }[e.key]; if (by) { e.preventDefault(); sizePanel(panelWidth.now + by); } },
  onpointerdown(e) { edge.setPointerCapture(e.pointerId); edge.onpointermove = (m) => sizePanel(panel.getBoundingClientRect().right - m.clientX); edge.onpointerup = () => { edge.onpointermove = null; }; } });
const panel = h('aside.beside', { hidden: true, 'aria-label': 'Side panel' }, edge, h('div.head', panelName, iconButton('x', 'Close side panel', () => call('closePanel'))), panelBody);
panel.style.width = '360px';
const row = h('div.row-of-panes');
panes.replaceWith(row);
row.append(panes, panel);
const marks = marksBar($('marks'), layout);
function drawPanel() {
  const p = app.state.panel;
  if (panel.hidden !== !p) { panel.hidden = !p; layout(); }
  if (p) panelName.textContent = p.name;
}

function layout() {
  const rect = (el) => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; };
  call('layout', { panes: [...panes.children].map(rect), overlay: overlayOpen(), panel: panel.hidden ? null : rect(panelBody) });
}
new ResizeObserver(layout).observe(panes);
addEventListener('resize', layout);

function message(title, text, ...buttons) { return h('div.page.message', h('div', h('h1', title), h('p', text), h('div.actions', buttons))); }

function errorPage(t) {
  const { kind, host, reason } = t.error;
  const again = h('button.primary', { onclick: command('page.reload') }, 'Try again');
  const el = {
    insecure: () => message(`${host} doesn’t support a secure connection`, 'Anyone on the same network could read or change what you send and receive.', h('button.primary', { onclick: command('page.back') }, 'Go back'), h('button', { onclick: () => call('proceedInsecure') }, 'Continue without encryption')),
    danger: () => {
      const more = h('details', h('summary', 'Why am I seeing this?'), h('p', `${t.error.listed} is on a public list of sites that steal passwords, run scams or spread malware. The list is kept on this computer, so nobody was told that you came here. Lists can be wrong.`),
        h('button', { onclick: () => call('proceedDanger') }, 'Open it anyway'));
      return Object.assign(message(`${host} is dangerous`, 'It has been reported for stealing passwords, scams or malware. Nothing from it was loaded.', h('button.primary', { onclick: command(t.back ? 'page.back' : 'tab.new') }, t.back ? 'Go back' : 'Go Home'), more), { role: 'alert' });
    },
    certificate: () => {
      const page = message(`${host} couldn’t prove who it is`, 'Its security certificate isn’t valid, so someone may be impersonating it. Yggdrasil won’t open the page.', again);
      if (t.error.local) page.firstChild.append(h('details', h('summary', 'Is this your own router, printer or test server?'), h('p', 'Devices on your own network often sign for themselves. If you’re sure it’s yours, you can open it until you quit.'), h('button', { onclick: () => call('proceedCertificate') }, 'Open it anyway')));
      return page;
    },
    crashed: () => message('This page stopped working', 'Other tabs aren’t affected.', h('button.primary', { onclick: command('page.reload') }, 'Reload')),
    failed: () => message(`Can’t reach ${host || 'this page'}`, REASONS[reason] ?? 'The site may be down, or the address may be wrong.', again, h('span.code', reason)),
  }[kind]();
  return { el, focus: () => el.querySelector('button').focus() };
}
const REASONS = {
  ERR_INTERNET_DISCONNECTED: 'You’re offline. Check your connection.', ERR_NAME_NOT_RESOLVED: 'No site was found at this address. Check it for typos.',
  ERR_CONNECTION_REFUSED: 'The server refused the connection.', ERR_CONNECTION_TIMED_OUT: 'The server took too long to answer.', ERR_FILE_NOT_FOUND: 'There’s no file at this address.',
};

function heldPage(t) {
  const left = h('strong');
  const show = () => { left.textContent = `${Math.max(1, Math.ceil(((app.state.focus?.until ?? 0) - Date.now()) / 60_000))} min`; };
  show();
  const timer = setInterval(show, 5000);
  const el = message(`${hostname(t.url)} can wait`, h('span', 'You’re in a focus session with ', left, ' left.'), h('button.primary', { onclick: command('tab.new') }, 'Go Home'), h('button', { onclick: () => call('focusSession') }, 'End session'));
  return { el, focus: () => el.querySelector('button').focus(), destroy: () => clearInterval(timer) };
}

// ── Overlay: the command bar and popovers ─────────────────────────────────

const overlayOpen = () => !overlay.hidden;

function openOverlay(content, anchor) {
  dismissed?.(); dismissed = null;
  overlay.replaceChildren(content);
  overlay.hidden = false;
  if (anchor) {
    const r = anchor.getBoundingClientRect();
    content.style.top = `${Math.min(r.bottom + 6, innerHeight - content.offsetHeight - 8)}px`;
    content.style.left = `${Math.max(8, Math.min(r.left, innerWidth - content.offsetWidth - 8))}px`;
  }
  layout();
}
let dismissed = null; // What to do when an overlay closes without an answer.
function closeOverlay(refocus = true) {
  if (overlay.hidden) return;
  overlay.hidden = true;
  dismissed?.(); dismissed = null;
  overlay.replaceChildren();
  layout();
  if (refocus) call('focusPage');
}
overlay.addEventListener('pointerdown', (e) => { if (e.target === overlay) closeOverlay(); });
addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && overlayOpen()) { e.preventDefault(); closeOverlay(); }
  if (e.key === 'Tab' && overlay.querySelector('[role="menu"]')) { e.preventDefault(); closeOverlay(); } // Arrow keys move in a menu.
  else if (e.key === 'Tab' && overlayOpen()) { // Keep focus inside the popover.
    const f = [...overlay.querySelectorAll('button:not(:disabled), input, textarea, select')];
    const edge = e.shiftKey ? f[0] : f.at(-1);
    if (document.activeElement === edge) { e.preventDefault(); (e.shiftKey ? f.at(-1) : f[0]).focus(); }
  }
});

// Tabbing into a large text box only brings its caret into view. Show the whole box.
addEventListener('focusin', (e) => {
  if (e.target.localName !== 'textarea' || !e.target.matches(':focus-visible')) return;
  const show = () => e.target.scrollIntoView({ block: 'nearest' });
  show(); requestAnimationFrame(show);
});

function openMenu() {
  if (app.state.webapp) { call('command', 'bar.menu'); return; }
  if (overlay.querySelector('.mainmenu')) { closeOverlay(); return; }
  const m = mainMenu(() => closeOverlay(false));
  openOverlay(m.el, menuButton);
  m.start();
  const r = menuButton.getBoundingClientRect();
  m.el.style.left = 'auto';
  m.el.style.right = `${Math.max(8, innerWidth - r.right)}px`;
}

async function openInstall() {
  const d = await call('appDetails');
  if (!d) { say({ text: 'Open a site first, in a normal window.' }); return; }
  if (d.known) { call('openApp', d.known); return; }
  const name = h('input', { type: 'text', value: d.name, 'aria-label': 'Name', required: true, maxlength: 60 });
  const shortcut = h('input.switch', { type: 'checkbox', role: 'switch', id: 'app-cut', checked: true });
  openOverlay(h('div.floating.popover', { role: 'dialog', 'aria-label': 'Install as an app' }, h('div.app-head', h('span.seat', favicon(d.icon, `https://${d.host}/`, 40)), h('div', h('h2', 'Install as an app'), h('p.help', d.host))),
    h('p.help', d.installable ? 'Opens in its own window and keeps your sign-in. Your shields still apply.' : 'This site wasn’t made to be an app, but it can still have its own window.'),
    h('form', { onsubmit: async (e) => { e.preventDefault(); closeOverlay(false); await call('installApp', { name: name.value, shortcut: shortcut.checked }); } }, h('label.field', 'Name', name),
      h('div.setting', h('div', h('label.label', { for: 'app-cut' }, 'Add to this computer’s apps'), h('p.help', window.ygg.mac ? 'In Applications, so Spotlight finds it.' : 'So you can start it like any other.')), shortcut),
      h('div.actions', h('button.primary', 'Install'), h('button.quiet', { type: 'button', onclick: () => closeOverlay() }, 'Not now')))), bar.querySelector('.install') ?? menuButton);
  name.focus();
}

/** Asks how to watch the page in front, or one part of it. */
function openWatch(part) {
  const t = current();
  if (app.state.isPrivate) { say({ text: 'Private windows don’t keep watches.' }); return; }
  if (t.page || !/^https?:/.test(t.url)) { call('command', 'open.updates'); return; }
  const known = app.watch.pages.find((p) => p.url === t.url && (p.selector ?? '') === (part?.selector ?? ''));
  const set = { every: known?.every ?? 60, when: known?.when ?? 'any' };
  const words = h('input', { type: 'text', value: known?.text ?? '', placeholder: 'on sale', 'aria-label': 'Words to look for' });
  const wordsRow = h('label.field', 'Words to look for', words);
  const show = () => { wordsRow.hidden = !['appears', 'gone'].includes(set.when); };
  show();
  openOverlay(h('div.floating.popover', { role: 'dialog', 'aria-label': 'Watch this page' }, h('h2', part ? 'Watch this part of the page' : 'Watch this page'),
    part ? h('blockquote', part.text) : h('p.help', 'Yggdrasil will tell you when it changes, and what changed.'),
    h('form', { onsubmit: async (e) => {
      e.preventDefault();
      if (!wordsRow.hidden && !words.value.trim()) { words.focus(); return; }
      closeOverlay();
      const id = await call('watchPage', { ...set, text: words.value.trim(), selector: part?.selector, about: part?.text });
      if (id) say({ text: known ? 'Watch updated.' : 'Watching. The first look is happening now.', action: { label: 'See all', command: 'open.updates' } });
    } },
    h('label.field', 'Tell me when', pick(WHEN, set.when, 'Tell me when', (v) => { set.when = v; show(); })), wordsRow, h('label.field', 'Look', pick(EVERY, set.every, 'How often to look', (v) => { set.every = v; })),
    h('div.actions', h('button.primary', known ? 'Save' : 'Watch'), known ? h('button.quiet', { type: 'button', onclick: () => { call('removeWatch', known.id); closeOverlay(); } }, 'Stop watching') : ''))), chosen.querySelector('[aria-label="Watch this page"]') ?? menuButton);
  overlay.querySelector('select').focus();
}

function openSnooze() {
  const t = current();
  if (t.page || t.app || app.state.isPrivate) { say({ text: app.state.isPrivate ? 'Private tabs can’t be snoozed.' : 'Open a page first, then snooze it.' }); return; }
  const go = (at) => { closeOverlay(false); call('snooze', t.id, at); };
  const h12 = app.settings['home.clock'] === '12';
  const own = h('input', { type: 'text', placeholder: 'friday 4pm', 'aria-label': 'Another time', oninput() { this.setCustomValidity(''); } });
  openOverlay(h('div.floating.popover', { role: 'dialog', 'aria-label': 'Snooze tab' }, h('h2', 'Bring this tab back'), h('div.menu', laterTimes().map(([label, at]) => h('button', { onclick: () => go(at) }, icon('alarm-clock'), h('span.title', label), h('span.num', sayWhen(at, new Date(), h12))))),
    h('form.inline', { onsubmit: async (e) => { e.preventDefault(); const due = await call('readWhen', own.value); if (due > Date.now()) go(due); else { own.setCustomValidity('Try “friday 4pm” or “in 2 hours”'); own.reportValidity(); } } }, own, h('button', 'Snooze'))), menuButton);
  overlay.querySelector('button').focus();
}

function openGroup(id) {
  const g = app.state.groups.find((x) => x.id === id);
  if (!g) return;
  const name = h('input', { type: 'text', value: g.name, placeholder: 'Name this group', 'aria-label': 'Group name', maxlength: 40 });
  const colours = hues(g.hue, (hue) => call('editGroup', id, { hue }), false);
  openOverlay(h('div.floating.popover', { role: 'dialog', 'aria-label': 'Tab group' }, h('h2', 'Tab group'), h('form', { onsubmit: (e) => { e.preventDefault(); call('editGroup', id, { name: name.value.trim() }); closeOverlay(); } }, name, colours,
    h('div.actions', h('button.primary', 'Done'), h('button.quiet', { type: 'button', onclick: () => { call('ungroup', id); closeOverlay(); } }, 'Ungroup')))), tabs.querySelector(`[data-key="g:${id}"]`) ?? spaceButton);
  name.focus();
  name.select();
}

function openName() {
  const name = h('input', { type: 'text', value: app.state.name, placeholder: 'Thesis, Client work', 'aria-label': 'Window name', maxlength: 60 });
  openOverlay(h('div.floating.popover', { role: 'dialog', 'aria-label': 'Name this window' }, h('h2', 'Name this window'), h('p.help', 'Shown at the top of the tabs and in your system’s window list.'), h('form', { onsubmit: (e) => { e.preventDefault(); call('nameWindow', name.value); closeOverlay(); } }, name, h('div.actions', h('button.primary', 'Save')))), spaceButton);
  name.focus();
  name.select();
}

/** F6: toolbar, tabs, strip, page, and round again. */
function movePane(to) {
  if (overlayOpen()) return;
  const stops = { bar: () => address.focus(), side: () => (side.querySelector('.tab.active .body') ?? newTab).focus(), page: () => { const p = mounted.get(`${app.state.active}:${current()?.page}`); if (p) p.focus?.(); else call('focusPage'); } };
  const order = ['bar', 'side', 'page'];
  if (stops[to]) { stops[to](); return; }
  const here = bar.contains(document.activeElement) ? 0 : side.contains(document.activeElement) ? 1 : 2;
  stops[order[(here + (to === 'back' ? 2 : 1)) % 3]]();
}

function openBar({ value = '', newTab: fresh = true } = {}) {
  const t = current();
  const field = commandField({ placeholder: 'Search or go anywhere', value, onDone: () => closeOverlay(false), newTab: () => fresh });
  openOverlay(h('div.floating.commandbar', { role: 'dialog', 'aria-label': 'Command bar' }, field.el));
  field.focus();
  if (!value || t.page || value === '@') field.refresh();
  if (value === '@') field.input.setSelectionRange(1, 1);
}
function editAddress() {
  if (app.state.webapp) return;
  const t = current();
  const page = mounted.get(`${t.id}:home`);
  if (page) page.focus(); else openBar({ value: t.page && t.page !== 'error' ? '' : t.url, newTab: false });
}

const SWATCHES = [null, 25, 60, 95, 145, 205, 255, 300, 345];
function hues(value, onpick, auto = true) {
  const group = h('div.hues', { role: 'radiogroup', 'aria-label': 'Colour' });
  const draw = (v) => group.replaceChildren(...SWATCHES.filter((n) => auto || n !== null).map((n) => h('button', { role: 'radio', type: 'button', 'aria-checked': String(n === v), 'aria-label': n === null ? 'Browser colour' : `Hue ${n}`, onclick: () => { draw(n); onpick(n); } }, h('span.dot', { style: `--n:${n ?? app.settings['look.hue']}`, class: n === null ? 'auto' : '' }))));
  draw(value);
  return group;
}

/** What a world is for, where a suite offers a choice. */
function kinds(value, onpick) {
  const all = app.suite?.kinds;
  return all && h('div.setting', h('label.label', { for: 'kind' }, 'For'), h('select', { id: 'kind', onchange() { onpick(all.find((k) => k.id === this.value)); } }, h('option', { value: '' }, 'Anything'), all.map((k) => h('option', { value: k.id, selected: k.id === value }, k.name))));
}

function openSpaces(adding = false) {
  const s = space();
  const panel = h('div.floating.popover', { role: 'dialog', 'aria-label': 'Worlds' });
  const addForm = () => {
    let hue = SWATCHES[1 + (app.state.spaces.length * 3) % 8];
    const name = h('input', { placeholder: 'Work, Research, Shopping', 'aria-label': 'Name', required: true, maxlength: 40 });
    const isolated = h('input.switch', { type: 'checkbox', role: 'switch', id: 'iso' });
    let kind = null; let named = '';
    const colours = h('div', hues(hue, (v) => { hue = v; }));
    const pick = (k) => {
      kind = k?.id ?? null;
      if (!name.value || name.value === named) { named = k?.name ?? ''; name.value = named; }
      if (k) { hue = k.hue; colours.replaceChildren(hues(hue, (v) => { hue = v; })); }
    };
    panel.replaceChildren(h('h2', 'New world'), h('form', { onsubmit: (e) => { e.preventDefault(); call('addSpace', { name: name.value, hue, isolated: isolated.checked, kind }); closeOverlay(); } },
      name, kinds('', pick) ?? '', colours, h('div.setting', h('div', h('label.label', { for: 'iso' }, 'Separate sign-ins'), h('p.help', 'Its own cookies and storage, so you can use a second account.')), isolated), h('div.actions', h('button.primary', 'Create world'))));
    name.focus();
  };
  if (adding) addForm();
  else {
    panel.append(h('div.menu', app.state.spaces.map((x) => h('button', { 'aria-current': x.id === s.id ? 'true' : null, onclick: () => { closeOverlay(); call('space', x.id); } }, h('span.dot', { style: dotStyle(x) }), h('span.title', x.name), h('span.num', String(app.state.tabs.filter((t) => t.spaceId === x.id).length)))),
      h('button', { onclick: addForm }, icon('plus'), 'New world')),
    h('h2', 'This world'), h('input', { value: s.name, 'aria-label': 'World name', maxlength: 40, onchange() { call('editSpace', s.id, { name: this.value }); } }), hues(s.hue, (hue) => call('editSpace', s.id, { hue })), kinds(s.kind, (k) => call('editSpace', s.id, { kind: k?.id ?? null })) ?? '',
    s.isolated ? h('p.help', 'Sign-ins here are separate from other worlds.') : '');
    if (app.state.spaces.length > 1) {
      const n = app.state.tabs.filter((t) => t.spaceId === s.id).length;
      const del = h('button.quiet', { onclick() {
        if (del.dataset.sure) { closeOverlay(); call('removeSpace', s.id); } else { del.dataset.sure = '1'; del.textContent = `Delete ${s.name} and close its ${n} ${n === 1 ? 'tab' : 'tabs'}?`; }
      } }, 'Delete world');
      panel.append(h('div.actions', del));
    }
  }
  openOverlay(panel, spaceButton);
  if (adding) panel.querySelector('input').focus(); else panel.querySelector('button').focus();
}

function openUnlock(state, then, vault) {
  openOverlay(h('div.floating.popover', { role: 'dialog', 'aria-label': 'Passwords' }, masterForm(state, () => { closeOverlay(false); then(); }, vault)), keyButton.hidden ? address : keyButton);
  overlay.querySelector('input').focus();
}

async function openLogins() {
  if (keyButton.hidden) return;
  const { state, host, items, fresh } = await call('logins');
  if (state === 'locked') { openUnlock('locked', openLogins); return; }
  const pick = (method, ...args) => () => { closeOverlay(false); call(method, ...args); };
  openOverlay(h('div.floating.popover', { role: 'dialog', 'aria-label': `Passwords for ${host}` }, h('h2', host),
    h('div.menu', items.map((i) => h('button', { onclick: pick('fillLogin', i.id) }, icon('key-round'), h('span.title', i.user || 'No username'), i.same ? '' : h('span.sub', hostname(i.origin)))),
      fresh ? h('button', { onclick: pick('suggestLogin') }, icon('plus'), 'Use a strong password') : '',
      h('button', { onclick: pick('command', 'open.passwords') }, icon('library'), 'All passwords'))), keyButton);
  overlay.querySelector('button').focus();
}

async function openTranslate() {
  const found = await call('translateOptions');
  if (!found) { say({ text: 'Open a page first, and check that translation is on in Settings, AI and translation.' }); return; }
  openOverlay(translatePanel(found, closeOverlay), wordsButton.hidden ? menuButton : wordsButton);
  overlay.querySelector('button.primary, select').focus();
}

/** What to share in a call. The page learns only what's picked. */
function openShare({ id, host, items, sound }) {
  const audio = h('input', { type: 'checkbox', id: 'share-sound' });
  const withSound = h('label.check', { hidden: true, for: audio.id }, audio, 'Share its sound too');
  const go = h('button.primary', { type: 'submit' }, 'Share');
  const pick = (item) => { withSound.hidden = !sound || !item.sound; };
  const tile = (item, i) => h('label.screen', h('input', { type: 'radio', name: 'source', value: item.id, required: true, id: `share-${i}`, onchange: () => pick(item) }),
    item.picture ? h('img', { src: item.picture, alt: '' }) : h('span.blank', item.kind === 'tab' ? favicon(item.icon, item.url, 24) : icon('app-window', 24)), h('span.name', item.name));
  const group = (kind, title) => { const own = items.map((x, i) => [x, i]).filter(([x]) => x.kind === kind); return own.length ? h('fieldset', h('legend', title), h('div.screens', own.map(([x, i]) => tile(x, i)))) : ''; };
  const form = h('form.floating.popover.share', { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'share-h', onsubmit(e) {
    e.preventDefault();
    const item = new FormData(form).get('source');
    dismissed = null;
    closeOverlay();
    call('shareWith', id, { item, sound: !withSound.hidden && audio.checked });
  } },
  h('h2', { id: 'share-h' }, `Share with ${host}`), h('p.help', items.length ? 'Pick what others will see. You can stop at any time in the call.' : 'There’s nothing to share. Your system may need to allow Yggdrasil to record the screen first.'),
  group('screen', 'Screens'), group('window', 'Windows'), group('tab', 'Tabs in this window'), withSound,
  h('div.actions', h('button', { type: 'button', onclick: () => closeOverlay() }, 'Cancel'), items.length ? go : ''));
  openOverlay(form);
  dismissed = () => call('shareWith', id, null);
  form.querySelector('input, button').focus();
}

/** Which device a page may use. The list keeps up with what's plugged in or found nearby. */
const DEVICE = { usb: ['USB device', 'usb'], hid: ['controller or keyboard', 'keyboard'], serial: ['serial port', 'cable'], bluetooth: ['Bluetooth device', 'bluetooth'] };
let deviceAsk = null;
function openDevices({ id, kind, host, items, gone }) {
  if (gone) { if (deviceAsk?.id === id) { dismissed = null; closeOverlay(); deviceAsk = null; } return; }
  if (deviceAsk?.id !== id) {
    const [what, sign] = DEVICE[kind];
    const list = h('div.rows', { role: 'radiogroup', 'aria-label': 'Devices' });
    const none = h('p.help', { role: 'status' });
    const go = h('button.primary', { type: 'submit' }, 'Connect');
    const form = h('form.floating.popover.devices', { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'devices-h', onsubmit(e) {
      e.preventDefault();
      const choice = new FormData(form).get('device');
      if (choice === null) return;
      dismissed = null; closeOverlay(); deviceAsk = null;
      call('useDevice', id, choice);
    } }, h('h2', { id: 'devices-h' }, `${host} wants to use a ${what}`), h('p.help', 'It only learns about the one you pick, and can read from it and change it until you quit.'), list, none,
    h('div.actions', h('button', { type: 'button', onclick: () => closeOverlay() }, 'Cancel'), go));
    openOverlay(form);
    dismissed = () => { deviceAsk = null; call('useDevice', id, null); };
    deviceAsk = { id, show(now) {
      reconcile(list, now, (x) => x.id, (x) => h('label.row.pick', h('input', { type: 'radio', name: 'device', value: x.id, required: true }), icon(sign, 18), h('span.title', { translate: 'no' })), (el, x) => { el.querySelector('.title').textContent = x.name; });
      none.textContent = now.length ? '' : kind === 'bluetooth' ? 'Looking for devices nearby. Check that Bluetooth is on.' : 'Nothing suitable is connected. Plug it in and it will show here.';
      go.disabled = !now.length;
    } };
    deviceAsk.show(items);
    form.querySelector('input, button').focus();
  } else deviceAsk.show(items);
}

async function openForms() {
  const found = await call('formOptions');
  if (!found) return;
  if (found.state === 'locked') { openUnlock('locked', openForms, true); return; }
  openOverlay(formChoices(found, (method, ...args) => () => { closeOverlay(false); call(method, ...args); }), formButton);
  overlay.querySelector('button').focus();
}

async function openSite() {
  if (shield.hidden) return;
  const s = await call('site');
  const total = s.blocked.reduce((a, [, n]) => a + n, 0);
  const allowed = Object.entries(s.permissions);
  const css = h('textarea', { rows: 3, value: s.css, placeholder: 'body { max-width: 60em }', 'aria-label': `CSS for ${s.site}`, spellcheck: 'false' });
  const panel = h('div.floating.popover', { role: 'dialog', 'aria-label': `Settings for ${s.site}` },
    h('h2', s.site), h('p.help', s.secure ? 'Your connection is encrypted.' : s.here ? 'This runs on your own computer, so nothing crosses a network.' : 'This connection isn’t encrypted. Others on the network could read it.'),
    h('div.setting', h('div', h('label.label', { for: 'site-on' }, 'Shields'), h('p.help', s.master ? 'Turn off if something on this site looks broken.' : 'Shields are off for all sites in Settings.')), h('input.switch', { id: 'site-on', type: 'checkbox', role: 'switch', checked: s.on, disabled: !s.master, onchange() { call('setSite', { on: this.checked }); closeOverlay(); } })),
    s.on ? h('div', h('h3', total ? `${total} blocked on this page` : 'Nothing blocked on this page'), h('div.rows.short', s.blocked.slice(0, 30).map(([host, n]) => h('div.row', h('span.title', host), h('span.num', String(n)))))) : '',
    allowed.length ? h('div', h('h3', 'Permissions'), h('div.rows', allowed.map(([what, ok]) => h('div.row', h('span.title', what), h('span.num', ok ? 'Allowed' : 'Not allowed')))), h('button.quiet', { onclick: () => { call('setSite', { permissions: null }); closeOverlay(); } }, 'Reset permissions')) : '',
    s.devices.length ? h('div', h('h3', 'Devices it can use'), h('div.rows', s.devices.map((d) => h('div.row', h('span.title', { translate: 'no' }, d.name)))), h('button.quiet', { onclick: () => { call('forgetDevices'); closeOverlay(); } }, 'Disconnect them')) : '',
    s.secure && s.stay !== null ? h('div.setting', h('div', h('label.label', { for: 'site-stay' }, 'Keep running for messages'), h('p.help', 'Stays connected after you close it, so its notifications arrive. Uses some memory.')), h('input.switch', { id: 'site-stay', type: 'checkbox', role: 'switch', checked: s.stay, onchange() { call('toggleStay').then((now) => { this.checked = !!now; }); } })) : '',
    h('details', { open: !!s.css }, h('summary', 'Restyle this site'), css, h('div.actions', h('button', { onclick: () => { call('setSite', { css: css.value }); closeOverlay(); } }, 'Apply'))),
    h('div.actions', h('button.quiet', { onclick: () => { call('clearSite'); closeOverlay(); } }, 'Clear cookies and data for this site')));
  openOverlay(panel, shield);
  panel.querySelector('input').focus();
}

// ── Wiring ────────────────────────────────────────────────────────────────

let last = '';
function draw() {
  dress();
  if (last !== app.state.active) { last = app.state.active; hover = ''; if (finding) { finding = false; found.textContent = ''; } }
  drawSide();
  drawBar();
  marks.draw();
  drawPanes();
  drawPanel();
  drawStrip();
}

// Until the first snapshot arrives there's nothing to draw. News about data is already in it; the rest waits.
const early = [];
const inSnapshot = new Set(['state', 'settings', 'saved', 'downloads', 'updates', 'drm', 'theme', 'watch', 'picture']);
const refresh = (...pages) => { for (const [k, p] of mounted) if (pages.includes(k.split(':').pop())) p.update?.(); };
const on = (name, fn) => ygg.on(name, (data) => { if (app.state) fn(data); else if (!inSnapshot.has(name)) early.push(() => fn(data)); });

on('state', (s) => { app.state = s; draw(); });
on('settings', async (s) => {
  const custom = app.settings['search.custom'] !== s['search.custom'];
  app.settings = s;
  if (custom) app.engines = await call('engines');
  draw();
});
on('saved', (s) => { app.saved = s; marks.draw(); for (const p of mounted.values()) p.update?.(); });
on('downloads', (d) => { app.downloads = d; drawSide(); for (const [k, p] of mounted) if (k.endsWith(':library')) p.update(); });
on('updates', (u) => { Object.assign(app.updates, u); for (const [k, p] of mounted) if (k.endsWith(':settings')) p.update(); });
on('drm', (d) => { app.drm = d; for (const [k, p] of mounted) if (k.endsWith(':settings')) p.update(); });
on('nameCollection', (id) => setTimeout(() => { for (const [k, p] of mounted) if (k.endsWith(':library')) p.name?.(id); }, 90));
on('push', () => { for (const [k, p] of mounted) if (k.endsWith(':settings')) p.push?.(); });
on('stay', () => { for (const [k, p] of mounted) if (k.endsWith(':settings')) p.stay?.(); });
on('extensions', () => { for (const [k, p] of mounted) if (k.endsWith(':settings')) p.extensions(); });
on('theme', (d) => { app.dark = d; dress(); });
on('hover', (u) => { hover = u; drawBar(); });
on('notice', say);
on('share', openShare);
on('devices', openDevices);
on('found', ({ index, total }) => { found.textContent = total ? `${index} of ${total}` : 'No matches'; });
on('bar', (value) => (overlayOpen() ? closeOverlay() : openBar({ value: value ?? '' })));
on('watch', (w) => { app.watch = w; drawSide(); refresh('home', 'updates'); });
on('picture', (at) => { app.picture = at; refresh('home', 'settings'); });
on('menu', openMenu);
on('installApp', openInstall);
on('webapps', (a) => { app.webapps = a; refresh('home', 'library'); });
on('watchPage', openWatch);
on('snooze', openSnooze);
on('editGroup', openGroup);
on('nameWindow', openName);
on('pane', movePane);
on('passkey', passkeyDialog({ open: (el, away) => { openOverlay(el); dismissed = away; el.querySelector('button').focus(); }, close: () => { dismissed = null; closeOverlay(); } }));
on('passkeyAccounts', (a) => { openOverlay(accountPicker(a, { close: () => { dismissed = null; closeOverlay(); } })); dismissed = () => call('passkeyAccount', null); });
let castAsk = null;
on('cast', ({ list, first }) => {
  if (first) {
    castAsk = castDialog({ close: (done) => { if (done) { dismissed = null; castAsk = null; } closeOverlay(); } });
    castAsk.show(list);
    openOverlay(castAsk.form);
    dismissed = () => { castAsk = null; call('castClose'); };
    castAsk.form.querySelector('input:checked, button').focus();
  } else castAsk?.show(list);
});
on('casting', (n) => { const was = tv.on; tv.update(n); if (tv.on !== was) { drawStrip(); drawBar(); } });
on('speech', (s) => { const was = [listener.on, listener.kind].join(); listener.update(s); if ([listener.on, listener.kind].join() !== was) { drawStrip(); drawBar(); } });
on('speak', ({ text, lang }) => (speaker.on ? speaker.stop() : speaker.start(text, lang)));
addEventListener('go-section', (e) => setTimeout(() => { for (const [k, p] of mounted) if (k.endsWith(':settings')) p.go(e.detail); }, 80));
addEventListener('show-update', (e) => setTimeout(() => { for (const [k, p] of mounted) if (k.endsWith(':updates')) p.show(e.detail); }, 80));
on('address', editAddress);
on('pasteGo', (text) => { closeOverlay(false); call('input', text); });
on('findStep', (by) => { if (!findInput.value || !finding) startFind(); if (findInput.value) call('find', findInput.value, { forward: by > 0 }); });
addEventListener('edit-mark', (e) => editById(e.detail));
on('editMark', editById);
function editById(id) { const b = app.saved.bookmarks.find((x) => x.id === id); if (b) editMark(b, { open: (el) => openOverlay(el, $('marks').hidden ? mark : $('marks')), close: closeOverlay, say });
}
on('find', startFind);
on('site', openSite);
on('logins', openLogins);
on('forms', openForms);
on('translate', openTranslate);
on('unlockForms', (state) => openUnlock(state, () => call('resumeForm'), true));
on('sync', () => { for (const [k, p] of mounted) if (/:(library|settings)$/.test(k)) p.sync?.(); });
on('passwords', () => { for (const [k, p] of mounted) if (/:(library|settings)$/.test(k)) p.passwords?.(); });
on('newSpace', () => openSpaces(true));
on('section', (id) => setTimeout(() => { for (const [k, p] of mounted) if (/:(settings|library|notes)$/.test(k)) p.go(id); }, 60));
on('notes', () => { for (const [k, p] of mounted) if (k.endsWith(':notes')) p.notes(); });

Object.assign(app, await call('boot'));
listener.update(app.speech);
tv.update(app.casting);
datesIn(app.settings['look.language'], navigator.languages);
await speak(pickLanguage(app.settings['look.language'], [app.language]), (lang) => call('words', lang));
if (app.suite) { // See docs/ARCHITECTURE.md.
  const { join } = await import('/suite/ui/index.js');
  join({ PAGES, TAB_GLYPH, home: homeParts, menu: MAIN, foot: side.querySelector('.foot-tools'), glyphs: GLYPH, clearers });
}
draw();
call('drawn'); // The window stays hidden until now, so nobody sees it half made.
for (const run of early) run();
