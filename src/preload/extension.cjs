// Runs in extensions' own pages and workers, and nowhere else. The library beside it provides the common chrome.* functions;
// this adds the rest. It runs before the library, which seals `chrome` when it's done, and finishes at that moment.
const { contextBridge, ipcRenderer } = require('electron');

const PORT = 'crx-msg'; // The library's own channel, so its checks on who may call what apply here too.
const bridge = {
  ask: async (id, name, ...args) => {
    try { return { value: await ipcRenderer.invoke(PORT, id, name, ...args) }; } catch (err) { return { error: String(err.message).replace(/^Error invoking remote method '[^']+': (\w*Error: )?/, '') }; }
  },
  listen: (id, name, fn) => { ipcRenderer.send('crx-add-listener', id, name); ipcRenderer.on(`crx-${name}`, (_e, ...args) => fn(...args)); },
};

/** In the extension's own world. Self-contained. */
function add(electron) {
  const { chrome } = globalThis;
  const id = chrome?.runtime?.id;
  if (!id) return;
  const manifest = chrome.runtime.getManifest();
  const has = (p) => manifest.permissions?.includes(p) || manifest.optional_permissions?.includes(p);
  // Everything here takes a callback or returns a promise, as Chrome's do.
  const call = (name) => (...args) => {
    const done = typeof args.at(-1) === 'function' ? args.pop() : null;
    const answer = electron.ask(id, name, ...args).then(({ value, error }) => { if (error) throw new Error(error); return value; });
    if (!done) return answer;
    answer.then(done, (err) => { console.error(`${name}: ${err.message}`); done(); });
    return undefined;
  };
  const calls = (space, names) => Object.fromEntries(names.map((n) => [n, call(`${space}.${n}`)]));
  const event = (name, fits = () => true, onAdd) => {
    const own = new Map();
    let listening = false;
    return {
      addListener(fn, ...rest) {
        own.set(fn, rest);
        onAdd?.(...rest);
        if (!listening) { listening = true; electron.listen(id, name, (...a) => { for (const [f, r] of own) if (fits(a, r)) f(...a); }); }
      },
      removeListener: (fn) => { own.delete(fn); }, hasListener: (fn) => own.has(fn), hasListeners: () => own.size > 0,
    };
  };
  const events = (space, names) => Object.fromEntries(names.map((n) => [n, event(`${space}.${n}`)]));
  const define = (name, value) => Object.defineProperty(chrome, name, { value, enumerable: true, configurable: true });

  if (has('bookmarks')) define('bookmarks', { ...calls('bookmarks', ['get', 'getChildren', 'getRecent', 'getTree', 'getSubTree', 'search', 'create', 'move', 'update', 'remove', 'removeTree']), ...events('bookmarks', ['onCreated', 'onRemoved', 'onChanged', 'onMoved', 'onChildrenReordered', 'onImportBegan', 'onImportEnded']) });
  if (has('history')) define('history', { ...calls('history', ['search', 'getVisits', 'addUrl', 'deleteUrl', 'deleteRange', 'deleteAll']), ...events('history', ['onVisited', 'onVisitRemoved']) });
  if (has('sessions')) define('sessions', { MAX_SESSION_RESULTS: 25, ...calls('sessions', ['getRecentlyClosed', 'getDevices', 'restore']), ...events('sessions', ['onChanged']) });
  if (has('identity')) define('identity', { ...calls('identity', ['launchWebAuthFlow', 'getProfileUserInfo', 'getAuthToken', 'removeCachedAuthToken', 'clearAllCachedAuthTokens']), getRedirectURL: (p = '') => `https://${id}.chromiumapp.org/${String(p).replace(/^\//, '')}`, ...events('identity', ['onSignInChanged']) });
  if (has('sidePanel')) define('sidePanel', { ...calls('sidePanel', ['open', 'close', 'setOptions', 'getOptions', 'setPanelBehavior', 'getPanelBehavior']), ...events('sidePanel', ['onOpened', 'onClosed']) });
  if (has('tabGroups')) define('tabGroups', { TAB_GROUP_ID_NONE: -1, Color: Object.fromEntries(['grey', 'blue', 'red', 'yellow', 'green', 'pink', 'purple', 'cyan', 'orange'].map((c) => [c.toUpperCase(), c])), ...calls('tabGroups', ['get', 'query', 'update', 'move']), ...events('tabGroups', ['onCreated', 'onUpdated', 'onRemoved', 'onMoved']) });
  if (has('browsingData')) define('browsingData', calls('browsingData', ['remove', 'removeCache', 'removeCookies', 'removeHistory', 'removeLocalStorage', 'removeCacheStorage', 'removeIndexedDB', 'removeServiceWorkers', 'removeDownloads', 'removeFormData', 'removePasswords', 'settings']));
  if (has('search')) define('search', calls('search', ['query']));
  // The library copies what's in here before adding its own.
  if (chrome.tabs) define('tabs', { ...chrome.tabs, TAB_ID_NONE: -1, ...calls('tabs', ['captureVisibleTab', 'duplicate', 'group', 'ungroup', 'move', 'highlight', 'detectLanguage', 'discard']), ...events('tabs', ['onMoved', 'onHighlighted', 'onAttached', 'onDetached', 'onZoomChange']) });

  const { freeze } = Object;
  Object.freeze = (o) => {
    if (o !== chrome) return freeze(o);
    Object.freeze = freeze;
    finish();
    return freeze(o);
  };

  /** Replaces what the library only pretends to do. */
  function finish() {
    const patch = (o, more) => { for (const [k, v] of Object.entries(more)) { try { Object.defineProperty(o, k, { value: v, enumerable: true, configurable: true, writable: true }); } catch { /* Chromium's own. */ } } };
    const rules = chrome.declarativeNetRequest;
    if (rules) {
      const tell = async (sets) => { const [dynamic, session] = await Promise.all([rules.getDynamicRules(), rules.getSessionRules()]); await call('rules.changed')({ dynamic, session, enable: sets?.enableRulesetIds, disable: sets?.disableRulesetIds }); };
      patch(rules, { getEnabledRulesets: call('rules.on') });
      for (const name of ['updateDynamicRules', 'updateSessionRules', 'updateEnabledRulesets']) {
        const real = rules[name]?.bind(rules);
        if (real) patch(rules, { [name]: (o, done) => { const p = real(o).then(() => tell(o)); if (typeof done !== 'function') return p; p.then(() => done(), (err) => { console.error(err.message); done(); }); return undefined; } });
      }
    }
    if (chrome.webRequest && (has('webRequest'))) {
      const glob = (p) => { const m = /^(\*|[\w-]+):\/\/(\*|(?:\*\.)?[^/*]*)(\/.*)$/.exec(p); const e = (s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&'); return p === '<all_urls>' ? /./ : m ? new RegExp(`^${m[1] === '*' ? '(https?|wss?)' : m[1]}://${m[2] === '*' ? '[^/]+' : m[2].startsWith('*.') ? `([^/]+\\.)?${e(m[2].slice(2))}` : e(m[2])}(:\\d+)?${e(m[3]).replace(/\*/g, '.*')}$`) : /$^/; };
      const made = new Map();
      const fits = ([d], [f]) => { if (!f) return true; if (!made.has(f)) made.set(f, (f.urls ?? []).map(glob)); return (!f.urls?.length || made.get(f).some((r) => r.test(d.url))) && (!f.types || f.types.includes(d.type)) && (f.tabId === undefined || f.tabId === d.tabId); };
      patch(chrome.webRequest, Object.fromEntries(['onBeforeRequest', 'onBeforeSendHeaders', 'onSendHeaders', 'onHeadersReceived', 'onResponseStarted', 'onBeforeRedirect', 'onCompleted', 'onErrorOccurred'].map((n) => [n, event(`webRequest.${n}`, fits, () => call('webRequest.watch')(n))])));
    }
    if (chrome.downloads && has('downloads')) patch(chrome.downloads, { ...calls('downloads', ['download', 'search', 'cancel', 'pause', 'resume', 'erase', 'open', 'show', 'showDefaultFolder', 'removeFile']), ...events('downloads', ['onCreated', 'onChanged', 'onErased']) });
    if (chrome.commands) patch(chrome.commands, { getAll: call('commands.list') });
  }
}

if (process.type === 'service-worker' || location.protocol === 'chrome-extension:') contextBridge.executeInMainWorld({ func: add, args: [bridge] });
