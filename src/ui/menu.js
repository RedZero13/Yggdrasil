import { h, icon, iconButton } from './dom.js';
import { app, call } from './state.js';
import { prettyKey } from '/shared/keys.js';

const { ygg } = window;

/** Each entry is a command id with a short name, or a page of more. */
const MORE = {
  passwords: ['Passwords and sign-ins', 'key-round', [['open.passwords', 'All passwords', 'key-round'], ['open.forms', 'Addresses and cards', 'credit-card'], ['page.login', 'Fill a password here', 'text-cursor-input'], ['set:passwords', 'Password settings', 'settings']]],
  tabs: ['Tabs and groups', 'layers', [['tab.search', 'Search tabs', 'search'], ['tab.reopen', 'Reopen closed tab', 'history'], '-', ['tab.group', 'Group this tab', 'folder-plus'], ['tab.groupSites', 'Group tabs by site', 'list-tree'], ['tab.snooze', 'Snooze this tab', 'alarm-clock'], ['tab.split', 'Split view', 'columns-2'], '-', ['tab.pin', 'Pin or unpin', 'pin'], ['tab.mute', 'Mute or unmute', 'volume-x']]],
  save: ['Save, capture and share', 'file-down', [['page.save', 'Save page as', 'file-down'], ['page.pdf', 'Save as PDF', 'file-text'], '-', ['page.shot', 'Capture the whole page', 'camera'], ['page.shotView', 'Capture what’s on screen', 'image'], '-', ['page.copy', 'Copy address', 'link'], ['page.later', 'Save for later', 'list-plus'], ['page.bookmark', 'Bookmark', 'bookmark'], '-', ['app.install', 'Install as an app', 'monitor-down'], ['open.webapps', 'Web apps', 'app-window']]],
  tools: ['More tools', 'sparkles', [['page.reader', 'Reading mode', 'book-open'], ['page.speak', 'Read aloud', 'volume-1'], ['page.captions', 'Live captions', 'captions'], ['page.cast', 'Play on a TV', 'cast'], ['page.dictate', 'Dictate', 'mic'], ['page.translateHere', 'Translate this page', 'languages'], ['page.translate', 'Translate with Google', 'external-link'], '-', ['window.name', 'Name this window', 'app-window'], ['window.vertical', 'Move tabs to the side or top', 'panel-left'], ['open.customise', 'Customise', 'palette'], '-', ['tab.sleep', 'Free up memory', 'zap'], ['open.manager', 'Task manager', 'gauge'], '-', ['page.source', 'View page source', 'file-text'], ['page.devtools', 'Developer tools', 'code']]],
  help: ['Help', 'circle-help', [['open.keys', 'Keyboard shortcuts', 'terminal'], ['app.update', 'Check for updates', 'refresh-cw'], ['app.about', 'About Yggdrasil', 'info']]],
};
export const MAIN = [
  ['open.history', 'History', 'history'], ['open.downloads', 'Downloads', 'download'], ['open.bookmarks', 'Bookmarks', 'bookmark'], '>passwords', '>tabs', ['open.extensions', 'Extensions', 'puzzle'], ['data.clear', 'Clear browsing data', 'trash-2'], '-',
  ['open.notes', 'Notes', 'notebook-pen'], ['open.updates', 'Updates', 'bell'], ['page.watch', 'Watch this page', 'bell-ring'], '-', 'zoom', '-',
  ['page.print', 'Print', 'printer'], ['page.find', 'Find in page', 'search'], '>save', '>tools', '-', ['open.settings', 'Settings', 'settings'], ['open.profiles', 'Profiles', 'users'], ['open.sync', 'Sync', 'refresh-cw'], '>help', ['app.quit', 'Quit', 'log-out'],
];

/** The main menu. Arrow keys move, right opens a page of more, left goes back. */
export function mainMenu(close) {
  const keys = new Map(app.commands.map((c) => [c.id, c.key]));
  const el = h('div.floating.mainmenu', { role: 'menu', 'aria-label': 'Main menu', tabindex: '-1' });
  const run = (id) => { close(); if (id.startsWith('set:')) call('command', 'open.settings').then(() => window.dispatchEvent(new CustomEvent('go-section', { detail: id.slice(4) }))); else call('command', id); };
  const tab = app.state.tabs.find((t) => t.id === app.state.active);

  function zoomRow() {
    const now = h('span.now', `${Math.round((tab?.zoom ?? 1) * 100)}%`);
    const by = (id) => async () => { await call('command', id); setTimeout(() => { const t = app.state.tabs.find((x) => x.id === app.state.active); now.textContent = `${Math.round((t?.zoom ?? 1) * 100)}%`; }, 60); };
    const page = !!tab?.page;
    return h('div.zoom', { role: 'group', 'aria-label': 'Zoom' }, icon('zoom-in', 18), h('span.title', 'Zoom'), iconButton('minus', 'Zoom out', by('page.zoomOut'), { role: 'menuitem', tabindex: '-1', disabled: page }), now, iconButton('plus', 'Zoom in', by('page.zoomIn'), { role: 'menuitem', tabindex: '-1', disabled: page }),
      iconButton('maximize-2', 'Full screen', () => run('window.fullscreen'), { role: 'menuitem', tabindex: '-1' }));
  }
  const entry = (e) => {
    if (e === '-') return h('hr', { role: 'separator' });
    if (e === 'zoom') return zoomRow();
    if (typeof e === 'string') {
      const [title, glyph] = MORE[e.slice(1)];
      return h('button', { role: 'menuitem', tabindex: '-1', 'aria-haspopup': 'menu', 'data-more': e.slice(1), onclick: () => draw(e.slice(1)) }, icon(glyph, 18), h('span.title', title), icon('chevron-right', 16));
    }
    const [id, title, glyph] = e;
    const unread = id === 'open.updates' && app.watch.unread;
    return h('button', { role: 'menuitem', tabindex: '-1', onclick: () => run(id) }, icon(glyph, 18), h('span.title', title), unread ? h('span.count', String(unread)) : keys.get(id) ? h('kbd', prettyKey(keys.get(id), ygg.mac)) : '');
  };
  const items = () => [...el.querySelectorAll('[role="menuitem"]:not(:disabled)')];

  function draw(more = null, from = null) {
    const quick = (id, glyph, title) => h('button', { role: 'menuitem', tabindex: '-1', onclick: () => run(id) }, icon(glyph, 20), h('span', title));
    el.replaceChildren(...(more
      ? [h('button.up', { role: 'menuitem', tabindex: '-1', onclick: () => draw(null, more) }, icon('arrow-left', 18), h('span.title', MORE[more][0])), h('hr', { role: 'separator' }), ...MORE[more][2].map(entry)]
      : [app.updates.phase === 'ready' ? h('button.ready', { role: 'menuitem', tabindex: '-1', onclick: () => run('app.restart') }, icon('refresh-cw', 18), h('span.title', `Restart to update to ${app.updates.version}`)) : '',
        h('div.quick', { role: 'group', 'aria-label': 'New' }, quick('tab.new', 'plus', 'New tab'), quick('window.new', 'app-window', 'New window'), quick('window.private', 'hat-glasses', 'Private')), ...MAIN.map(entry)]));
    (from ? el.querySelector(`[data-more="${from}"]`) : more ? items()[1] : el).focus();
    el.dataset.more = more ?? '';
  }
  el.onkeydown = (e) => {
    const all = items();
    const i = all.indexOf(document.activeElement);
    const go = (n) => { e.preventDefault(); all[(n + all.length) % all.length].focus(); };
    if (e.key === 'ArrowDown') go(i + 1);
    else if (e.key === 'ArrowUp') go(i < 0 ? all.length - 1 : i - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(all.length - 1);
    else if (e.key === 'ArrowRight') { if (document.activeElement.dataset.more) document.activeElement.click(); else if (i >= 0) go(i + 1); }
    else if (e.key === 'ArrowLeft') { if (el.dataset.more) draw(null, el.dataset.more); else if (i > 0) go(i - 1); }
    else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey) { const next = [...all.slice(i + 1), ...all.slice(0, i + 1)].find((b) => b.textContent.trim().toLowerCase().startsWith(e.key.toLowerCase())); next?.focus(); }
  };
  return { el, start: () => draw() };
}
