import { accelerator } from '../shared/keys.js';
import { Menu } from 'electron';
import { sayMenu } from './language.js';
import { Suite } from './suite.js';

const mac = process.platform === 'darwin';
const tell = (name, data = null) => (w) => { w.ui.webContents.focus(); w.send(name, data); };
const library = (view) => (w) => { w.show('library'); w.send('section', view); };
const notes = (view) => (w) => { w.show('notes'); w.send('section', view); };
const setting = (section) => (w) => { w.show('settings'); w.send('section', section); };
/** Option types letters like π on a Mac, so shortcuts there always hold Command too. */
const on = (other, apple) => (mac ? apple : other);

/** Everything the browser can do by name. The command bar, shortcuts and menus all read from this list. */
const LIST = [
  ['bar.open', 'Open the command bar', 'Mod+K', tell('bar')],
  ['bar.address', 'Edit address', 'Mod+L', tell('address')],
  ['bar.menu', 'Open the main menu', on('Alt+E', ''), tell('menu')],
  ['tab.new', 'New tab', 'Mod+T', (w) => { if (w.current?.page === 'home' && !w.current.view) w.focusContent(); else w.open(); }],
  ['tab.close', 'Close tab', 'Mod+W', (w) => w.together('close', w.chosen())],
  ['tab.reopen', 'Reopen closed tab', 'Mod+Shift+T', (w) => w.reopen()],
  ['tab.detach', 'Move tab to a new window', '', (w, b) => b.handOver(w.current, w)],
  ['tab.duplicate', 'Duplicate tab', '', (w) => { const t = w.current; if (t.url) w.open({ url: t.url, after: t.id, spaceId: t.spaceId }); }],
  ['tab.all', 'Select all tabs', '', (w) => w.pick(w.inSpace().map((t) => t.id))],
  ['tab.search', 'Search open tabs', 'Mod+Shift+A', tell('bar', '@')],
  ['tab.next', 'Next tab', on('Mod+Tab', 'Ctrl+Tab'), (w) => w.step(1)],
  ['tab.previous', 'Previous tab', on('Mod+Shift+Tab', 'Ctrl+Shift+Tab'), (w) => w.step(-1)],
  ['tab.earlier', 'Move tab earlier', 'Mod+Shift+PageUp', (w) => w.nudge(w.active, -1)],
  ['tab.later', 'Move tab later', 'Mod+Shift+PageDown', (w) => w.nudge(w.active, 1)],
  ['tab.pin', 'Pin or unpin tab', on('Alt+P', 'Mod+Alt+P'), (w) => w.together('pin', w.chosen())],
  ['tab.mute', 'Mute or unmute tab', on('Alt+M', 'Mod+Alt+M'), (w) => w.together('mute', w.chosen())],
  ['tab.split', 'Split view', 'Mod+Alt+S', (w) => w.toggleSplit()],
  ['tab.group', 'Group this tab', 'Mod+Alt+G', (w) => w.together('group', w.chosen().length > 1 ? w.chosen() : w.family(w.active).map((id) => w.get(id)))],
  ['tab.groupSites', 'Group tabs by site', '', (w) => { const n = w.groupSites(); w.send('notice', { text: n ? `${n} ${n === 1 ? 'group' : 'groups'} made.` : 'No two loose tabs share a site.' }); }],
  ['tab.snooze', 'Snooze tab', 'Mod+Shift+Z', tell('snooze')],
  ['tab.sleep', 'Free up memory now', '', (w, b) => { const n = b.sleepOthers(); w.send('notice', { text: n ? `${n} ${n === 1 ? 'tab' : 'tabs'} asleep.` : 'No other tabs were awake.' }); }],
  ['tab.clean', 'Clean up heavy pages', '', async (w, b) => { const n = await b.memory.cleanAll(); w.send('notice', { text: n > 20e6 ? `${n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.round(n / 1e6)} MB`} freed. Nothing was reloaded.` : 'There was nothing to clean up.' }); }],
  ['page.back', 'Back', on('Alt+Left', 'Mod+['), (w) => w.back()],
  ['page.forward', 'Forward', on('Alt+Right', 'Mod+]'), (w) => w.forward()],
  ['page.reload', 'Reload', 'Mod+R', (w) => w.reload()],
  ['page.hardReload', 'Reload without cache', 'Mod+Shift+R', (w) => w.reload(true)],
  ['page.find', 'Find in page', 'Mod+F', tell('find')],
  ['page.findNext', 'Find next', 'Mod+G', tell('findStep', 1)],
  ['page.findPrevious', 'Find previous', 'Mod+Shift+G', tell('findStep', -1)],
  ['page.open', 'Open a file', 'Mod+O', (w, b) => b.openFile(w)],
  ['page.pip', 'Picture in picture', '', (w) => w.floatVideo()],
  ['page.reader', 'Reading mode', on('Alt+R', 'Mod+Alt+R'), (w) => w.reader()],
  ['page.speak', 'Read page aloud', on('Alt+A', 'Mod+Alt+A'), (w, b) => b.pages.speak(w)],
  ['page.cast', 'Play on a TV', '', (w, b) => { b.cast.open(w).catch(console.error); }],
  ['page.captions', 'Live captions', on('Alt+C', 'Mod+Alt+C'), (w, b) => { b.speech.captions(w).catch(console.error); }],
  ['page.dictate', 'Dictate into a text field', on('Alt+V', 'Mod+Alt+V'), (w, b) => { b.speech.dictate(w).catch(console.error); }],
  ['speech.forget', 'Delete downloaded speech languages', '', (w, b) => { b.speech.forget(); w.send('notice', { text: 'Downloaded languages deleted.' }); }],
  ['page.watch', 'Watch this page for changes', 'Mod+Shift+U', (w) => w.sendFocused('watchPage')],
  ['page.follow', 'Follow this site’s posts', '', (w, b) => b.pages.follow(w)],
  ['page.bookmark', 'Bookmark this page', 'Mod+D', (w, b) => b.toggleBookmark(w)],
  ['page.bookmarkAll', 'Bookmark all tabs', '', (w, b) => b.bookmarkAll(w)],
  ['page.later', 'Save page for later', 'Mod+Shift+S', (w, b) => b.saveCurrentLater(w)],
  ['page.collect', 'Add this page to a collection', '', (w, b) => { const t = w.current; if (!t.page && !w.isPrivate) Menu.buildFromTemplate(sayMenu(b.collections.menu(w, () => w.pagesOf([t])))).popup({ window: w.win }); }],
  ['tab.collect', 'Save open tabs as a collection', '', (w, b) => { if (!w.isPrivate) b.collections.add(w, null, w.pagesOf(w.inSpace())); }],
  ['collection.undo', 'Bring back the collection I deleted', '', (_w, b) => b.collections.undo()],
  ['page.save', 'Save page as', 'Mod+S', (w, b) => b.pages.save(w)],
  ['page.pdf', 'Save page as PDF', '', (w, b) => b.pages.pdf(w)],
  ['page.shot', 'Capture the whole page', 'Mod+Shift+X', (w, b) => b.pages.capture(w, true)],
  ['page.shotView', 'Capture what’s on screen', '', (w, b) => b.pages.capture(w, false)],
  ['page.copy', 'Copy address', 'Mod+Shift+C', (w, b) => b.pages.copyAddress(w)],
  ['page.translateHere', 'Translate this page', '', (w) => w.send('translate')],
  ['translate.forget', 'Delete downloaded languages', '', (w, b) => { b.translate.forget(); w.send('notice', { text: 'Downloaded languages deleted.' }); }],
  ['page.translate', 'Translate with Google', '', (w, b) => b.pages.translate(w)],
  ['page.site', 'Shields and site settings', on('Alt+S', 'Mod+Alt+Y'), tell('site')],
  ['page.stay', 'Keep this site running for its messages', '', (w, b) => {
    const now = b.stay.toggle(w.current, w);
    w.send('notice', { text: now === null ? 'Open the site in an ordinary tab first.' : now ? `${w.current.title || 'This site'} keeps running, even with no tab open.` : 'This site stops when you close it.' });
  }],
  ['page.form', 'Fill in an address or card', '', (w) => (w.current.fields ? w.sendFocused('forms') : w.send('notice', { text: 'Click into an address or card field on the page first.' }))],
  ['page.login', 'Fill a password', 'Mod+Shift+L', (w, b) => b.passwords.shortcut(w)],
  ['page.zoomIn', 'Zoom in', 'Mod+Plus', (w) => w.zoom(0.1)],
  ['page.zoomOut', 'Zoom out', 'Mod+-', (w) => w.zoom(-0.1)],
  ['page.zoomReset', 'Reset zoom', 'Mod+0', (w) => w.zoom(0)],
  ['page.print', 'Print', 'Mod+P', (w) => w.current.view?.webContents.print()],
  ['page.source', 'View page source', on('Mod+U', 'Mod+Alt+U'), (w) => w.viewSource()],
  ['page.devtools', 'Developer tools', on('F12', 'Mod+Alt+I'), (w) => w.devtools()],
  ['space.next', 'Next world', on('Mod+Alt+Right', 'Mod+Ctrl+Right'), (w, b) => { const i = b.spaces.findIndex((s) => s.id === w.spaceId); w.setSpace(b.spaces[(i + 1) % b.spaces.length].id); }],
  ['space.new', 'New world', '', tell('newSpace')],
  ['window.new', 'New window', 'Mod+N', (_w, b) => b.newWindow()],
  ['window.private', 'New private window', 'Mod+Shift+N', (_w, b) => b.newWindow({ isPrivate: true })],
  ['window.close', 'Close window', 'Mod+Shift+W', (w) => w.win.close()],
  ['window.name', 'Name this window', '', tell('nameWindow')],
  ['window.fullscreen', 'Full screen', on('F11', 'Mod+Ctrl+F'), (w) => w.win.setFullScreen(!w.win.isFullScreen())],
  ['window.sidebar', 'Collapse or expand the sidebar', 'Mod+B', (_w, b) => b.setSetting('tabs.rail', !b.settings.get('tabs.rail'))],
  ['window.vertical', 'Move tabs to the side or the top', '', (_w, b) => b.setSetting('tabs.position', b.settings.get('tabs.position') === 'top' ? 'left' : 'top')],
  ['window.marks', 'Show or hide the bookmarks bar', 'Mod+Shift+B', (_w, b) => b.setSetting('tabs.marks', !b.settings.get('tabs.marks'))],
  ['window.pane', 'Move to the next part of the window', 'F6', (w) => w.nextPane()],
  ['window.paneBack', 'Move to the previous part of the window', 'Shift+F6', (w) => w.nextPane(true)],
  ['focus.toggle', 'Start or end a focus session', on('Alt+F', 'Mod+Alt+F'), (_w, b) => b.toggleFocus()],
  ['open.updates', 'Updates', 'Mod+Shift+E', (w) => w.show('updates')],
  ['open.notes', 'Notes', 'Mod+Shift+M', notes('note')],
  ['note.new', 'New note', '', notes('new')],
  ['open.memos', 'Memos', '', notes('memo')],
  ['open.journal', 'Today’s journal', 'Mod+Shift+J', notes('journal')],
  ['note.lock', 'Lock notes', '', (w, b) => { if (b.notes.vault.hasPassword) b.notes.vault.lock(); w.send('notice', { text: b.notes.vault.hasPassword ? 'Notes are locked.' : 'Notes have no password yet. You can set one in Notes.' }); }],
  ...Suite.commands,
  ['open.manager', 'Task manager', on('Shift+Esc', ''), (w) => w.show('manager')],
  ['open.history', 'History', on('Mod+H', 'Mod+Y'), library('history')],
  ['open.bookmarks', 'Bookmarks', on('Mod+Shift+O', 'Mod+Alt+B'), library('bookmarks')],
  ['open.collections', 'Collections', '', library('collections')],
  ['open.later', 'Saved for later', '', library('later')],
  ['open.downloads', 'Downloads', on('Mod+J', 'Mod+Alt+L'), library('downloads')],
  ['open.passwords', 'Passwords', '', library('passwords')],
  ['open.forms', 'Addresses and cards', '', library('forms')],
  ['app.install', 'Install this site as an app', '', (w) => w.sendFocused('installApp')],
  ['open.webapps', 'Web apps', '', library('webapps')],
  ['open.profiles', 'Profiles', '', setting('profiles')],
  ['open.sync', 'Sync', '', setting('sync')],
  ['open.devices', 'Tabs on other devices', '', library('devices')],
  ['open.import', 'Import from another browser', '', setting('import')],
  ['open.settings', 'Settings', 'Mod+,', (w) => w.show('settings')],
  ['open.customise', 'Customise Yggdrasil', '', setting('look')],
  ['open.keys', 'Keyboard shortcuts', '', setting('keys')],
  ['data.clear', 'Clear browsing data', on('Mod+Shift+Delete', 'Mod+Shift+Backspace'), setting('privacy')],
  ['app.update', 'Check for updates', '', (w, b) => { setting('updates')(w); b.updates.check(); }],
  ['app.restart', 'Restart to update', '', (w, b) => (b.updates.status.phase === 'ready' ? b.restartToUpdate() : b.commands.run('app.update', w))],
  ['open.extensions', 'Extensions', '', setting('extensions')],
  ['open.store', 'Chrome Web Store', '', (w) => w.open({ url: 'https://chromewebstore.google.com/category/extensions' })],
  ['app.relaunch', 'Restart Yggdrasil', '', (_w, b) => b.relaunch()],
  ['app.video', 'Turn on protected video', '', (w, b) => { b.setSetting('updates.channel', 'video'); b.setSetting('media.drm', true); if (!b.drm.supported) w.send('notice', { text: 'Fetching the build that plays protected video. You’ll be asked to restart.' }); }],
  ['app.default', 'Make Yggdrasil the default browser', '', (w, b) => w.send('notice', { text: b.makeDefault() ? 'Yggdrasil is your default browser.' : 'Choose Yggdrasil as the default browser in your system settings.' })],
  ['app.about', 'About Yggdrasil', '', (w) => w.about()],
  ['app.quit', 'Quit', 'Mod+Q', (_w, b) => b.quit()],
];

/** Other keys people's fingers know from Chrome, Firefox and Safari. A command's own key, or a changed one, comes first. */
const ALSO = mac ? {
  'Mod+Alt+Right': 'tab.next', 'Mod+Alt+Left': 'tab.previous', 'Mod+Shift+]': 'tab.next', 'Mod+Shift+[': 'tab.previous', 'Mod+Alt+J': 'page.devtools',
} : {
  F5: 'page.reload', 'Shift+F5': 'page.hardReload', 'Mod+F5': 'page.hardReload', 'Mod+PageDown': 'tab.next', 'Mod+PageUp': 'tab.previous', 'Mod+F4': 'tab.close',
  F3: 'page.findNext', 'Shift+F3': 'page.findPrevious', 'Alt+D': 'bar.address', 'Mod+Shift+I': 'page.devtools', 'Mod+Shift+J': 'page.devtools',
};

/** What makes sense in a web app's own window. Anything else happens in a browser window. */
const IN_APPS = /^(page\.|tab\.(close|mute)$|window\.(fullscreen|new|private)|app\.)/;

export class Commands {
  constructor(browser) {
    this.browser = browser;
    this.byId = new Map(LIST.map(([id, title, key, run]) => [id, { id, title, key, run }]));
  }

  key(id) { return this.browser.settings.get('keys.map')[id] ?? this.byId.get(id).key; }
  title(id) { return this.byId.get(id).title; }
  list() { return [...[...this.byId.values()].map(({ id, title, key }) => ({ id, title, key: this.key(id), original: key })), ...this.browser.extensions.shortcuts().map(({ id, title, key, original }) => ({ id, title, key, original }))]; }

  match(input, { capturing = false } = {}) {
    if (capturing) return null; // Settings is recording a new shortcut.
    const acc = accelerator({ key: input.key, code: input.code, ctrl: input.control, meta: input.meta, alt: input.alt, shift: input.shift }, mac);
    if (!acc) return null;
    const digit = acc.match(/^Mod\+([1-9])$/);
    if (digit) return `tab.at.${digit[1]}`;
    for (const id of this.byId.keys()) if (this.key(id) === acc) return id;
    return this.browser.extensions.shortcuts().find((c) => c.key === acc)?.id ?? ALSO[acc] ?? null;
  }

  run(id, win) {
    if (id.startsWith('ext:')) return this.browser.extensions.runShortcut(id, win);
    const n = id.match(/^tab\.at\.(\d)$/)?.[1];
    if (n) {
      const s = win.inSpace().toSorted((a, b) => b.pinned - a.pinned);
      const tab = n === '9' ? s.at(-1) : s[n - 1];
      return tab && win.activate(tab.id);
    }
    if (win.webapp && id === 'bar.menu') return win.appMenu();
    if (win.webapp && !IN_APPS.test(id)) { win = this.browser.normalWindow(); win.win.focus(); }
    return this.byId.get(id)?.run(win, this.browser);
  }
}

/** The menu bar on a Mac, where people expect to find everything. */
export function menuBar(commands, run) {
  const item = (id) => (id === '-' ? { type: 'separator' } : { label: commands.title(id), accelerator: commands.key(id).replace('Mod', 'Cmd') || undefined, click: () => run(id) });
  const menu = (label, ...ids) => ({ label, submenu: ids.map(item) });
  return [
    { label: 'Yggdrasil', submenu: [item('app.about'), item('app.update'), { type: 'separator' }, item('open.settings'), item('app.default'), { type: 'separator' }, { role: 'services' }, { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, item('app.quit')] },
    menu('File', 'tab.new', 'window.new', 'window.private', 'page.open', '-', 'bar.open', 'bar.address', '-', 'page.save', 'page.pdf', 'page.shot', 'page.print', 'app.install', '-', 'open.profiles', '-', 'tab.reopen', 'tab.close', 'window.close'),
    { label: 'Edit', submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'pasteAndMatchStyle' }, { role: 'selectAll' }, { type: 'separator' }, item('page.dictate'), { type: 'separator' }, item('page.find'), item('page.findNext'), item('page.findPrevious'), item('page.copy')] },
    menu('View', 'page.reload', 'page.hardReload', '-', 'page.zoomIn', 'page.zoomOut', 'page.zoomReset', '-', 'page.reader', 'page.speak', 'page.captions', 'page.cast', 'page.translateHere', '-', 'window.sidebar', 'window.vertical', 'window.marks', 'page.pip', 'window.fullscreen', '-', 'page.source', 'page.devtools'),
    menu('History', 'page.back', 'page.forward', '-', 'open.history', 'open.later', 'open.downloads', '-', 'data.clear'),
    menu('Bookmarks', 'page.bookmark', 'page.bookmarkAll', 'page.later', 'open.bookmarks', '-', 'page.collect', 'tab.collect', 'open.collections', '-', 'open.import'),
    menu('Tabs', 'tab.next', 'tab.previous', 'tab.search', 'tab.all', '-', 'tab.pin', 'tab.mute', 'tab.duplicate', 'tab.detach', 'tab.split', 'tab.group', 'tab.groupSites', 'tab.snooze', '-', 'space.next', 'space.new'),
    menu('Tools', 'open.updates', 'page.watch', 'page.follow', 'open.notes', 'open.memos', 'open.journal', '-', ...Suite.menu, 'focus.toggle', '-', 'open.passwords', 'open.extensions', '-', 'open.manager', 'tab.clean', 'tab.sleep'),
    { role: 'windowMenu' },
    { label: 'Help', role: 'help', submenu: [item('open.keys'), item('app.about')] },
  ];
}
