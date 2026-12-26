import { WebContentsView } from 'electron';
import { randomUUID } from 'node:crypto';
import { detect } from '../shared/languages.js';

const HTTP = /^https?:/;
const BAR = '1'; // Chrome keeps bookmarks in fixed folders. All of ours are in this one.
const COLOURS = { grey: 0, blue: 255, red: 25, yellow: 95, green: 145, pink: 345, purple: 300, cyan: 205, orange: 60 };
const nearest = (hue) => Object.entries(COLOURS).reduce((a, b) => (Math.abs(b[1] - hue) < Math.abs(a[1] - hue) ? b : a))[0];

/** The parts of chrome.* the library leaves out. Each call says which permission it needs, and it's checked here, not in the extension's process. */
export function addApis({ browser, ses, partition, api, net }) {
  const { router } = api.ctx;
  const on = (name, permission, fn) => router.handle(name, ({ extension, sender }, ...args) => {
    const granted = api.api.permissions.permissionMap.get(extension.id)?.permissions ?? extension.manifest.permissions ?? [];
    if (permission && ![permission].flat().some((p) => granted.includes(p))) throw new Error(`This needs the “${[permission].flat()[0]}” permission`);
    return fn({ extension, sender }, ...args);
  });
  const tell = (event, ...args) => router.broadcastEvent(event, ...args);
  const normal = () => [...browser.windows].filter((w) => !w.isPrivate && !w.webapp);
  const windowOf = (id) => normal().find((w) => w.win.id === id) ?? (browser.lastWindow && !browser.lastWindow.isPrivate ? browser.lastWindow : normal()[0]) ?? browser.newWindow();
  const find = (id) => { const o = browser.tabsByContents.get(id); return o && !o.win.isPrivate && o.win.partition(o.tab) === partition ? o : null; };
  const tabOf = (id) => { const o = id === undefined || id === null ? (() => { const w = windowOf(); return w.current?.view ? find(w.current.view.webContents.id) : null; })() : find(id); if (!o) throw new Error(`No tab with id: ${id ?? 'current'}.`); return o; };
  const details = (tab) => api.api.tabs.getTabDetails(tab.view.webContents);
  const allowedUrl = (url) => { if (!HTTP.test(url ?? '')) throw new Error('Invalid URL'); return url; };

  // ── Bookmarks. Ours name their folder, "Outer / Inner"; Chrome's are a tree. ──

  const folders = (browser.emptyFolders ??= new Set()); // Made by an extension and still empty.
  const folderId = (name) => (name ? `f:${name}` : BAR);
  const nameOf = (id) => { if (id === undefined || id === BAR || id === '0' || id === '2') return ''; if (String(id).startsWith('f:')) return id.slice(2); throw new Error('Can’t find that folder.'); };
  const node = (b) => ({ id: b.id, parentId: folderId(b.folder), title: b.title, url: b.url, dateAdded: b.at, syncing: false });
  const allFolders = () => { const all = new Set(folders); for (const { folder } of browser.bookmarks) if (folder) { const p = folder.split(' / '); for (let i = 1; i <= p.length; i++) all.add(p.slice(0, i).join(' / ')); } return [...all]; };
  const isIn = (inner, outer) => (outer ? inner.startsWith(`${outer} / `) && !inner.slice(outer.length + 3).includes(' / ') : !inner.includes(' / '));
  const folder = (name, deep = true) => ({ id: folderId(name), parentId: name ? folderId(name.split(' / ').slice(0, -1).join(' / ')) : '0', title: name ? name.split(' / ').at(-1) : 'Bookmarks', syncing: false, ...(deep && { children: children(name, true) }) });
  const children = (name, deep = false) => [...allFolders().filter((f) => isIn(f, name)).map((f) => folder(f, deep)), ...browser.bookmarks.filter((b) => (b.folder ?? '') === name).map(node)].map((n, index) => ({ ...n, index }));
  const mark = (id) => browser.bookmarks.find((b) => b.id === id);
  const one = (id) => { const b = mark(id); if (b) return node(b); const name = nameOf(id); if (name && !allFolders().includes(name)) throw new Error('Can’t find that bookmark.'); return folder(name, false); };
  const saved = () => { browser.savedChanged(); browser.refreshAll(); };
  on('bookmarks.getTree', 'bookmarks', () => [{ id: '0', title: '', children: [folder(''), { id: '2', parentId: '0', title: 'Other bookmarks', index: 1, children: [] }] }]);
  on('bookmarks.getSubTree', 'bookmarks', (_e, id) => [mark(id) ? one(id) : folder(nameOf(id))]);
  on('bookmarks.getChildren', 'bookmarks', (_e, id) => (id === '0' ? [folder('', false), { id: '2', parentId: '0', title: 'Other bookmarks', index: 1 }] : id === '2' ? [] : children(nameOf(id))));
  on('bookmarks.get', 'bookmarks', (_e, ids) => [ids].flat().map(one));
  on('bookmarks.getRecent', 'bookmarks', (_e, n) => browser.bookmarks.toSorted((a, b) => b.at - a.at).slice(0, Math.max(1, n | 0)).map(node));
  on('bookmarks.search', 'bookmarks', (_e, q) => {
    const { query = '', url, title } = typeof q === 'string' ? { query: q } : q ?? {};
    const words = String(query).toLowerCase().split(/\s+/).filter(Boolean);
    return browser.bookmarks.filter((b) => (!url || b.url === url || b.url === `${url}/`) && (!title || b.title === title) && words.every((w) => `${b.title} ${b.url}`.toLowerCase().includes(w))).map(node);
  });
  on('bookmarks.create', 'bookmarks', (_e, { parentId, title = '', url } = {}) => {
    const into = nameOf(parentId);
    let made;
    if (url) {
      const b = { id: randomUUID(), url: allowedUrl(url), title: String(title).slice(0, 300) || url, at: Date.now(), ...(into && { folder: into }) };
      browser.bookmarks.unshift(b);
      made = node(b);
    } else {
      const name = [into, String(title).replaceAll(' / ', ' - ').slice(0, 100) || 'Folder'].filter(Boolean).join(' / ');
      folders.add(name);
      made = folder(name, false);
    }
    saved();
    tell('bookmarks.onCreated', made.id, made);
    return made;
  });
  on('bookmarks.update', 'bookmarks', (_e, id, { title, url } = {}) => {
    const b = mark(id);
    if (!b) throw new Error('Can’t find that bookmark.');
    if (title !== undefined) b.title = String(title).slice(0, 300);
    if (url !== undefined) b.url = allowedUrl(url);
    saved();
    tell('bookmarks.onChanged', id, { title: b.title, url: b.url });
    return node(b);
  });
  on('bookmarks.move', 'bookmarks', (_e, id, { parentId } = {}) => {
    const b = mark(id);
    if (!b) throw new Error('Can’t find that bookmark.');
    const from = folderId(b.folder);
    if (parentId !== undefined) { const to = nameOf(parentId); if (to) b.folder = to; else delete b.folder; }
    saved();
    tell('bookmarks.onMoved', id, { parentId: folderId(b.folder), index: 0, oldParentId: from, oldIndex: 0 });
    return node(b);
  });
  const remove = (id, deep) => {
    const gone = one(id);
    if (gone.url) browser.saved.data.bookmarks = browser.bookmarks.filter((b) => b.id !== id);
    else {
      const name = nameOf(id);
      if (!name) throw new Error('This folder can’t be removed.');
      const inside = (f) => f === name || f?.startsWith(`${name} / `);
      if (!deep && browser.bookmarks.some((b) => inside(b.folder))) throw new Error('This folder isn’t empty.');
      browser.saved.data.bookmarks = browser.bookmarks.filter((b) => !inside(b.folder));
      for (const f of folders) if (inside(f)) folders.delete(f);
    }
    saved();
    tell('bookmarks.onRemoved', id, { parentId: gone.parentId, index: 0, node: gone });
  };
  on('bookmarks.remove', 'bookmarks', (_e, id) => remove(id, false));
  on('bookmarks.removeTree', 'bookmarks', (_e, id) => remove(id, true));

  // ── History ──

  const visit = (v) => ({ id: v.url, url: v.url, title: v.title, lastVisitTime: v.at, visitCount: v.visits, typedCount: 0 });
  on('history.search', 'history', (_e, { text = '', startTime = Date.now() - 86_400_000, endTime = Infinity, maxResults = 100 } = {}) => browser.history.recent(String(text), Infinity).filter((v) => v.at >= startTime && v.at <= (endTime ?? Infinity)).slice(0, maxResults || Infinity).map(visit));
  on('history.getVisits', 'history', (_e, { url } = {}) => { const v = browser.history.entries[url]; return v ? [{ id: url, visitId: '1', visitTime: v.at, referringVisitId: '0', transition: 'link', isLocal: true }] : []; });
  on('history.addUrl', 'history', (_e, { url } = {}) => browser.history.visit(allowedUrl(url)));
  const forgot = (urls) => tell('history.onVisitRemoved', { allHistory: !urls, urls: urls ?? [] });
  on('history.deleteUrl', 'history', (_e, { url } = {}) => { browser.history.remove(url); forgot([url]); });
  on('history.deleteRange', 'history', (_e, { startTime, endTime } = {}) => { const urls = Object.entries(browser.history.entries).filter(([, v]) => v.at >= startTime && v.at <= endTime).map(([u]) => u); for (const u of urls) browser.history.remove(u); forgot(urls); });
  on('history.deleteAll', 'history', () => { browser.history.clear(); forgot(null); });

  // ── Closed tabs ──

  on('sessions.getDevices', ['sessions', 'tabs'], () => []);
  on('sessions.getRecentlyClosed', 'sessions', (_e, { maxResults = 25 } = {}) => { const w = windowOf(); return w.closed.map((t, i) => ({ lastModified: Math.floor(Date.now() / 1000), tab: { sessionId: String(i), url: t.url, title: t.title, index: 0, active: false, pinned: false, highlighted: false, incognito: false, windowId: w.win.id } })).reverse().slice(0, maxResults); });
  on('sessions.restore', 'sessions', (_e, id) => { windowOf().reopen(id === undefined ? undefined : Number(id)); });

  // ── Signing in ──

  on('identity.getProfileUserInfo', 'identity', () => ({ email: '', id: '' }));
  on('identity.getAuthToken', 'identity', () => { throw new Error('Yggdrasil has no Google account of its own. Use launchWebAuthFlow.'); });
  on('identity.removeCachedAuthToken', 'identity', () => undefined);
  on('identity.clearAllCachedAuthTokens', 'identity', () => undefined);
  on('identity.launchWebAuthFlow', 'identity', ({ extension }, { url, interactive = false, timeoutMsForNonInteractive: patience = 10_000 } = {}) => new Promise((resolve, reject) => {
    allowedUrl(url);
    const back = `https://${extension.id}.chromiumapp.org/`;
    let done = false;
    let wc; let close; let timer;
    const end = (fn, value) => { if (done) return; done = true; clearTimeout(timer); setImmediate(close); fn(value); };
    if (interactive) { // In a tab, so the address it's asking from can be seen.
      const w = windowOf();
      const tab = w.open({ url, spaceId: browser.partitionOf(w.spaceId) === partition ? w.spaceId : browser.spaces.find((s) => browser.partitionOf(s.id) === partition)?.id });
      wc = tab.view.webContents;
      close = () => { if (w.get(tab.id)) w.close(tab.id); };
    } else {
      const view = new WebContentsView({ webPreferences: { session: ses, sandbox: true } });
      wc = view.webContents;
      wc.setWindowOpenHandler(() => ({ action: 'deny' }));
      close = () => wc.close();
      timer = setTimeout(() => end(reject, new Error('User interaction required.')), Math.min(60_000, patience));
      wc.on('did-stop-loading', () => { if (!wc.getURL().startsWith('about:')) setTimeout(() => end(reject, new Error('User interaction required.')), 1000); });
    }
    const look = (d) => { if (d.isMainFrame !== false && d.url.startsWith(back)) { d.preventDefault?.(); end(resolve, d.url); } };
    for (const e of ['will-redirect', 'will-navigate', 'did-start-navigation']) wc.on(e, look);
    wc.once('destroyed', () => end(reject, new Error('The user did not approve access.')));
    if (!interactive) wc.loadURL(url).catch(() => {});
  }));

  // ── Side panel ──

  const panels = browser.extensions.panels;
  const panel = (extension) => { if (!panels.has(extension.id)) panels.set(extension.id, { path: extension.manifest.side_panel?.default_path, enabled: true, onClick: false, tabs: new Map() }); return panels.get(extension.id); };
  on('sidePanel.setOptions', 'sidePanel', ({ extension }, { tabId, path, enabled } = {}) => {
    const p = panel(extension);
    const now = tabId === undefined ? p : p.tabs.get(tabId) ?? {};
    if (path !== undefined) now.path = String(path);
    if (enabled !== undefined) now.enabled = !!enabled;
    if (tabId !== undefined) p.tabs.set(tabId, now);
    browser.extensions.panelChanged(extension.id);
  });
  on('sidePanel.getOptions', 'sidePanel', ({ extension }, { tabId } = {}) => { const p = panel(extension); const t = p.tabs.get(tabId); return { path: t?.path ?? p.path, enabled: t?.enabled ?? p.enabled, ...(tabId !== undefined && { tabId }) }; });
  on('sidePanel.setPanelBehavior', 'sidePanel', ({ extension }, { openPanelOnActionClick } = {}) => { if (openPanelOnActionClick !== undefined) panel(extension).onClick = !!openPanelOnActionClick; });
  on('sidePanel.getPanelBehavior', 'sidePanel', ({ extension }) => ({ openPanelOnActionClick: panel(extension).onClick }));
  on('sidePanel.open', 'sidePanel', ({ extension }, { tabId, windowId } = {}) => { panel(extension); if (!browser.extensions.openPanel(tabId === undefined ? windowOf(windowId) : tabOf(tabId).win, extension.id)) throw new Error('This extension has no side panel to open.'); });
  on('sidePanel.close', 'sidePanel', ({ extension }) => { for (const w of normal()) if (w.panel?.id === extension.id) w.closePanel(); });

  // ── Tabs and groups ──

  on('tabs.captureVisibleTab', null, async ({ extension }, ...args) => {
    const o = args.find((a) => a && typeof a === 'object') ?? {};
    const { tab } = (() => { const w = windowOf(args.find(Number.isInteger)); return w.current?.view ? tabOf(w.current.view.webContents.id) : tabOf(-1); })();
    const may = net.sites.get(extension.id);
    const wc = tab.view.webContents;
    if (!may?.(wc.getURL()) && !extension.manifest.permissions?.includes('activeTab')) throw new Error('The “activeTab” permission or access to this site is needed.');
    const image = await wc.capturePage();
    return o.format === 'png' ? image.toDataURL() : `data:image/jpeg;base64,${image.toJPEG(Math.min(100, Math.max(1, o.quality ?? 92))).toString('base64')}`;
  });
  on('tabs.duplicate', null, (_e, id) => { const { tab, win } = tabOf(id); return details(win.open({ url: tab.url, spaceId: tab.spaceId, after: tab.id })); });
  on('tabs.discard', null, (_e, id) => { const { tab, win } = tabOf(id); if (win.active !== tab.id) win.sleep?.(tab.id); });
  on('tabs.move', null, (_e, ids, { index } = {}) => { const out = [ids].flat().map((id) => { const { tab, win } = tabOf(id); const from = win.tabs.indexOf(tab); win.tabs.splice(from, 1); win.tabs.splice(index < 0 ? win.tabs.length : index, 0, tab); win.changed(); return details(tab); }); return Array.isArray(ids) ? out : out[0]; });
  on('tabs.highlight', null, (_e, { tabs, windowId } = {}) => { const w = windowOf(windowId); const t = w.tabs[[tabs].flat()[0]]; if (t) w.activate(t.id); });
  on('tabs.detectLanguage', null, async (_e, id) => {
    const { tab } = tabOf(id);
    if (tab.language) return tab.language;
    return detect(await tab.view.webContents.executeJavaScriptInIsolatedWorld(996, [{ code: 'document.body?.innerText.slice(0, 6000) ?? ""' }])) || 'und';
  });
  const numbers = (browser.groupNumbers ??= new Map()); // Chrome's group ids are numbers.
  const number = (id) => { if (!numbers.has(id)) numbers.set(id, numbers.size + 1); return numbers.get(id); };
  const groupOf = (n) => { for (const w of normal()) for (const g of w.groups) if (number(g.id) === n) return { w, g }; throw new Error(`No group with id: ${n}.`); };
  const group = ({ w, g }) => ({ id: number(g.id), title: g.name, color: nearest(g.hue), collapsed: g.folded, windowId: w.win.id });
  on('tabs.group', null, (_e, { tabIds, groupId } = {}) => { const found = [tabIds].flat().map(tabOf); const { win } = found[0]; const id = win.group(found.filter((o) => o.win === win).map((o) => o.tab.id), groupId === undefined ? null : groupOf(groupId).g.id); return id ? number(id) : -1; });
  on('tabs.ungroup', null, (_e, ids) => { for (const id of [ids].flat()) { const { tab, win } = tabOf(id); tab.group = null; win.changed(); } });
  on('tabGroups.get', 'tabGroups', (_e, id) => group(groupOf(id)));
  on('tabGroups.query', 'tabGroups', (_e, q = {}) => normal().flatMap((w) => w.groups.map((g) => group({ w, g }))).filter((g) => ['title', 'color', 'collapsed', 'windowId'].every((k) => q[k] === undefined || q[k] === g[k])));
  on('tabGroups.update', 'tabGroups', (_e, id, { title, color, collapsed } = {}) => {
    const o = groupOf(id);
    o.w.editGroup(o.g.id, { ...(title !== undefined && { name: String(title).slice(0, 100) }), ...(color in COLOURS && { hue: COLOURS[color] }), ...(typeof collapsed === 'boolean' && { folded: collapsed }) });
    const now = group(o);
    tell('tabGroups.onUpdated', now);
    return now;
  });
  on('tabGroups.move', 'tabGroups', (_e, id) => group(groupOf(id)));

  // ── Downloads ──

  const STATES = { completed: 'complete', progressing: 'in_progress', paused: 'in_progress' };
  const ids = (browser.downloadNumbers ??= new Map());
  const item = (d) => { if (!ids.has(d.id)) ids.set(d.id, ids.size + 1); return { id: ids.get(d.id), url: d.url, finalUrl: d.url, filename: d.path, startTime: new Date(d.at).toISOString(), state: STATES[d.state] ?? 'interrupted', paused: d.state === 'paused', bytesReceived: d.got, totalBytes: d.size, fileSize: d.size, exists: true, danger: 'safe', incognito: false, mime: '' }; };
  const entry = (id) => { const d = browser.downloads.store.data.find((x) => item(x).id === id); if (!d) throw new Error('Invalid download id'); return d; };
  on('downloads.download', 'downloads', ({ extension }, { url } = {}) => new Promise((resolve, reject) => {
    if (!/^(https?|data|blob):/.test(url ?? '') || (url.startsWith('blob:') && !url.startsWith(`blob:chrome-extension://${extension.id}/`))) return void reject(new Error('Invalid URL'));
    const timer = setTimeout(() => reject(new Error('The download didn’t start.')), 30_000);
    ses.once('will-download', () => { clearTimeout(timer); setImmediate(() => { const d = browser.downloads.store.data[0]; if (d) { resolve(item(d).id); tell('downloads.onCreated', item(d)); } else reject(new Error('The download was refused.')); }); });
    ses.downloadURL(url);
  }));
  on('downloads.search', 'downloads', (_e, q = {}) => browser.downloads.store.data.map(item).filter((d) => ['id', 'url', 'state', 'filename'].every((k) => q[k] === undefined || q[k] === d[k]) && [q.query ?? []].flat().every((w) => `${d.filename} ${d.url}`.toLowerCase().includes(String(w).toLowerCase()))).slice(0, q.limit || 1000));
  for (const [name, what] of [['cancel', 'cancel'], ['pause', 'pause'], ['resume', 'resume'], ['show', 'show']]) on(`downloads.${name}`, 'downloads', (_e, id) => { browser.downloads.act(entry(id).id, what); });
  on('downloads.erase', 'downloads', (_e, q = {}) => { const gone = browser.downloads.store.data.filter((d) => (q.id === undefined || item(d).id === q.id) && (q.url === undefined || d.url === q.url) && (q.state === undefined || item(d).state === q.state)); for (const d of gone) browser.downloads.act(d.id, 'forget'); return gone.map((d) => item(d).id); });
  on('downloads.open', 'downloads', () => { throw new Error('Open downloads yourself, from the Downloads list.'); }); // Running a file is the person's decision.
  on('downloads.removeFile', 'downloads', () => { throw new Error('Yggdrasil leaves your files alone.'); });
  on('downloads.showDefaultFolder', 'downloads', () => undefined);

  // ── The rest ──

  on('rules.changed', ['declarativeNetRequest', 'declarativeNetRequestWithHostAccess'], ({ extension }, sets) => net.change(extension, { dynamic: [sets?.dynamic ?? []].flat(), session: [sets?.session ?? []].flat(), enable: [sets?.enable ?? []].flat(), disable: [sets?.disable ?? []].flat() }));
  on('rules.on', ['declarativeNetRequest', 'declarativeNetRequestWithHostAccess'], ({ extension }) => net.setsOn(extension));
  on('webRequest.watch', 'webRequest', ({ extension }, event) => { if (/^on[A-Z]\w+$/.test(event) && typeof ses.webRequest[event] === 'function') net.watch(extension.id, event); });
  on('commands.list', null, ({ extension }) => browser.extensions.shortcuts().filter((c) => c.extension === extension.id).map(({ name, description, key }) => ({ name, description, shortcut: key.replace('Mod', process.platform === 'darwin' ? '⌘' : 'Ctrl') })));
  on('search.query', 'search', (_e, { text, disposition = 'CURRENT_TAB', tabId } = {}) => { const url = browser.searchFor(String(text ?? '')); if (disposition === 'CURRENT_TAB') { const { tab, win } = tabOf(tabId); win.load(tab, url); } else windowOf().open({ url }); });
  const clear = async ({ since = 0 } = {}, what = {}) => {
    if (what.history) { browser.history.clear(since); forgot(null); }
    if (what.cache) await ses.clearCache();
    const storages = Object.entries({ cookies: 'cookies', localStorage: 'localstorage', indexedDB: 'indexdb', serviceWorkers: 'serviceworkers', cacheStorage: 'cachestorage' }).filter(([k]) => what[k]).map(([, v]) => v);
    if (!storages.length) return;
    const own = browser.extensions.list.map((x) => `chrome-extension://${x.id}`);
    await ses.clearData({ dataTypes: storages.map((s) => ({ cookies: 'cookies', localstorage: 'localStorage', indexdb: 'indexedDB', serviceworkers: 'serviceWorkers', cachestorage: 'cache' })[s]), excludeOrigins: own }); // An extension may clear sites, not other extensions.
  };
  on('browsingData.remove', 'browsingData', (_e, o, what) => clear(o, what));
  for (const [name, key] of [['Cache', 'cache'], ['Cookies', 'cookies'], ['History', 'history'], ['LocalStorage', 'localStorage'], ['CacheStorage', 'cacheStorage'], ['IndexedDB', 'indexedDB'], ['ServiceWorkers', 'serviceWorkers']]) on(`browsingData.remove${name}`, 'browsingData', (_e, o) => clear(o, { [key]: true }));
  for (const name of ['Downloads', 'FormData', 'Passwords']) on(`browsingData.remove${name}`, 'browsingData', () => { throw new Error('Yggdrasil doesn’t let extensions delete these.'); });
  on('browsingData.settings', 'browsingData', () => ({ options: { since: 0, originTypes: { unprotectedWeb: true } }, dataToRemove: {}, dataRemovalPermitted: {} }));
}
