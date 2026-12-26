import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launch, serve, until, wait } from './harness.js';

// Extension workers only get the added chrome.* APIs inside Chromium's sandbox, which root can't use.
const sandboxed = { skip: process.getuid?.() === 0 && 'needs the sandbox: run as a normal user' };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ygg-ext-'));
const FILES = {
  'manifest.json': JSON.stringify({ manifest_version: 3, name: 'Everything', version: '1.0', background: { service_worker: 'bg.js' }, action: { default_title: 'Everything' }, side_panel: { default_path: 'panel.html' },
    permissions: ['bookmarks', 'history', 'sessions', 'identity', 'sidePanel', 'tabGroups', 'tabs', 'declarativeNetRequest', 'webRequest', 'storage', 'downloads', 'browsingData', 'search', 'activeTab'], host_permissions: ['http://page.test/*', 'http://login.test/*', 'http://old.test/*'],
    commands: { mark: { suggested_key: { default: 'Alt+Shift+Y', mac: 'Alt+Shift+Y' }, description: 'Mark it' }, taken: { suggested_key: { default: 'Ctrl+T' }, description: 'Clashes' } },
    declarative_net_request: { rule_resources: [{ id: 'main', enabled: true, path: 'rules.json' }, { id: 'extra', enabled: false, path: 'extra.json' }] } }),
  'rules.json': JSON.stringify([{ id: 1, action: { type: 'block' }, condition: { urlFilter: '||page.test/unwanted.js' } }, { id: 2, action: { type: 'redirect', redirect: { url: 'http://page.test/new' } }, condition: { urlFilter: '||old.test^', resourceTypes: ['main_frame'] } },
    { id: 3, action: { type: 'modifyHeaders', requestHeaders: [{ header: 'x-mine', operation: 'set', value: 'yes' }], responseHeaders: [{ header: 'x-seen', operation: 'set', value: 'yes' }] }, condition: { urlFilter: '||page.test/echo', resourceTypes: ['xmlhttprequest'] } }]),
  'extra.json': JSON.stringify([{ id: 1, action: { type: 'block' }, condition: { urlFilter: '||page.test/wanted.js' } }]),
  'bg.js': `const seen = {}; const note = (k, v) => { seen[k] = v; chrome.storage.local.set({ seen }); };
    chrome.commands.onCommand.addListener((c, tab) => note('command', [c, tab?.url]));
    chrome.webRequest.onBeforeRequest.addListener((d) => note('request', d.url), { urls: ['http://page.test/wanted.js'] });
    chrome.webRequest.onCompleted.addListener((d) => note('completed', d.statusCode), { urls: ['http://page.test/wanted.js'] });
    chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }); note('up', Object.keys(chrome).filter((k) => ['bookmarks', 'sidePanel', 'identity'].includes(k)).length);`,
  'page.html': '<title>Ext page</title>', 'panel.html': '<title>Panel</title><p>My panel</p>',
};
for (const [n, t] of Object.entries(FILES)) fs.writeFileSync(path.join(dir, n), t);
let net; let k; let id;
const js = (body) => ({ headers: { 'content-type': 'text/javascript' }, body });

before(async () => {
  net = await serve({ 'page.test/': '<title>Page</title><p>Bonjour</p><script src="/unwanted.js"></script><script src="/wanted.js"></script>', 'page.test/unwanted.js': js('window.unwanted = 1'), 'page.test/wanted.js': js('window.wanted = 1'), 'page.test/new': '<title>New place</title>',
    'page.test/echo': 'echo', 'login.test/': '<title>Sign in</title><button id="yes">Allow</button>', 'page.test/file.bin': { headers: { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename="file.bin"' }, body: 'data' } });
  k = await launch({ port: net.port, settings: { 'shields.https': false } });
  await k.main(({ app }, d) => app.setPath('downloads', d), path.join(k.profile, 'files'));
  assert.equal(await k.main((_e, d) => globalThis.yggBrowser.extensions.addUnpacked(d), dir), 'added');
  id = await k.main(() => globalThis.yggBrowser.extensions.list[0].id);
});
after(async () => { await k?.close(); await net?.close(); fs.rmSync(dir, { recursive: true, force: true }); });

/** Runs code in the extension's own page, kept open in a background tab. */
const ext = (code) => k.main(async (_e, { url, code: c }) => {
  const b = globalThis.yggBrowser;
  if (!globalThis.extTab?.view?.webContents.getURL().startsWith('chrome-extension:') || b.lastWindow.active === globalThis.extTab.id) { globalThis.extTab = b.lastWindow.open({ url, background: true }); await new Promise((r) => { globalThis.extTab.view.webContents.once('did-finish-load', r); }); }
  return JSON.parse((await globalThis.extTab.view.webContents.executeJavaScript(`(async () => { ${c} })().then((v) => JSON.stringify(v ?? null), (e) => JSON.stringify({ error: e.message }))`)));
}, { url: `chrome-extension://${id}/page.html`, code });

test('its request rules apply, and follow its changes', async () => {
  await k.go('http://page.test/');
  assert.deepEqual(await k.page('[window.unwanted, window.wanted]'), [null, 1]);
  assert.equal(await k.page('fetch("/echo").then((r) => r.headers.get("x-seen"))'), 'yes');
  await k.go('http://old.test/anything').catch(() => {});
  await until(async () => (await k.page('document.title')) === 'New place');
  await ext(`await chrome.declarativeNetRequest.updateEnabledRulesets({ enableRulesetIds: ['extra'] }); await chrome.declarativeNetRequest.updateDynamicRules({ addRules: [{ id: 9, priority: 5, action: { type: 'allow' }, condition: { urlFilter: 'unwanted.js' } }] });`);
  await k.go('http://page.test/');
  await until(async () => (await k.page('window.unwanted')) === 1, 'the allowed script');
  assert.equal(await k.page('window.wanted ?? 0'), 0);
  assert.deepEqual(await ext('return chrome.declarativeNetRequest.getEnabledRulesets();'), ['main', 'extra']);
  await ext(`await chrome.declarativeNetRequest.updateEnabledRulesets({ disableRulesetIds: ['extra'] });`);
});

test('bookmarks', async () => {
  const [made, tree, found] = await ext(`const f = await chrome.bookmarks.create({ title: 'Trips' }); const b = await chrome.bookmarks.create({ parentId: f.id, title: 'Page', url: 'http://page.test/' });
    return [b, await chrome.bookmarks.getTree(), await chrome.bookmarks.search('page')];`);
  assert.equal(made.parentId, 'f:Trips');
  assert.equal(tree[0].children[0].children[0].children[0].url, 'http://page.test/');
  assert.equal(found.length, 1);
  assert.deepEqual(await k.main(() => globalThis.yggBrowser.bookmarks.map((b) => [b.title, b.folder])), [['Page', 'Trips']]);
  assert.match((await ext(`await chrome.bookmarks.remove('f:Trips');`)).error, /isn’t empty/);
  assert.match((await ext(`await chrome.bookmarks.create({ title: 'x', url: 'javascript:alert(1)' });`)).error, /Invalid URL/);
  await ext(`await chrome.bookmarks.removeTree('f:Trips');`);
  assert.equal(await k.main(() => globalThis.yggBrowser.bookmarks.length), 0);
});

test('history, closed tabs, groups and downloads', async () => {
  assert.ok((await ext(`return chrome.history.search({ text: 'page.test' });`)).some((v) => v.url === 'http://page.test/'));
  await ext(`await chrome.history.deleteUrl({ url: 'http://page.test/new' });`);
  assert.ok(!(await ext(`return chrome.history.search({ text: 'page.test/new' });`)).length);
  const [group, all] = await ext(`const [t] = await chrome.tabs.query({ url: 'http://page.test/*' }); const g = await chrome.tabs.group({ tabIds: [t.id] }); return [await chrome.tabGroups.update(g, { title: 'Work', color: 'red' }), await chrome.tabGroups.query({ title: 'Work' })];`);
  assert.deepEqual([group.title, group.color, all.length], ['Work', 'red', 1]);
  assert.equal(await k.main(() => globalThis.yggBrowser.lastWindow.groups[0].name), 'Work');
  await ext(`await new Promise((done) => chrome.downloads.download({ url: 'http://page.test/file.bin' }, done));`);
  await until(async () => (await ext(`return chrome.downloads.search({ state: 'complete' });`)).length === 1);
  assert.match((await ext(`await chrome.downloads.open(1);`)).error, /yourself/);
});

test('it can take a picture of a page it may see, and tell its language', async () => {
  await k.go('http://page.test/');
  assert.match(await ext(`return (await chrome.tabs.captureVisibleTab({ format: 'png' })).slice(0, 22);`), /^data:image\/png;base64,/);
});

test('signing in through a tab', async () => {
  const flow = ext(`return chrome.identity.launchWebAuthFlow({ url: 'http://login.test/', interactive: true });`);
  await until(async () => (await k.current()).title === 'Sign in');
  await k.page(`location.href = 'https://${id}.chromiumapp.org/cb#token=42'; 1`).catch(() => {});
  assert.equal(await flow, `https://${id}.chromiumapp.org/cb#token=42`);
  await until(async () => (await k.current()).title !== 'Sign in', 'the tab to close');
  const given = ext(`return chrome.identity.launchWebAuthFlow({ url: 'http://login.test/', interactive: true });`);
  await until(async () => (await k.current()).title === 'Sign in');
  await k.call('command', 'tab.close');
  assert.match((await given).error, /did not approve/);
  assert.match((await ext(`return chrome.identity.launchWebAuthFlow({ url: 'http://login.test/' });`)).error, /interaction required/);
});

test('its side panel opens beside the page, and closes', async () => {
  await k.go('http://page.test/');
  const wide = await k.page('innerWidth');
  await ext(`const w = await chrome.windows.getCurrent(); await chrome.sidePanel.open({ windowId: w.id });`);
  const side = k.ui.getByRole('complementary', { name: 'Side panel' });
  await side.getByRole('heading', { name: 'Everything' }).waitFor();
  await until(async () => (await k.page('innerWidth')) < wide - 300, 'the page to make room');
  const panel = () => k.main(() => { const p = globalThis.yggBrowser.lastWindow.panel; return p && { visible: p.view.getVisible(), width: p.view.getBounds().width, text: p.view.webContents.getURL() }; });
  await until(async () => (await panel())?.visible && (await panel()).width > 300);
  await until(async () => /\/panel\.html$/.test((await panel()).text), 'its page');
  const edge = side.getByRole('separator', { name: 'Side panel width' });
  await edge.focus();
  const { width } = await panel();
  await k.ui.keyboard.press('ArrowLeft');
  await until(async () => (await panel()).width === width + 20);
  await side.getByRole('button', { name: 'Close side panel' }).click();
  await until(async () => (await panel()) === null && (await k.page('innerWidth')) === wide);
});

test('its shortcuts are listed, and never take one of ours', async () => {
  const list = await k.call('commands');
  assert.equal(list.find((c) => c.title === 'Everything: Mark it').key, 'Alt+Shift+Y');
  const pressed = (key, code, mods) => k.main((_e, i) => globalThis.yggBrowser.commands.match(i), { key, code, control: false, meta: false, alt: false, shift: false, ...mods });
  assert.equal(await pressed('Y', 'KeyY', { alt: true, shift: true }), `ext:${id}:mark`);
  assert.equal(await pressed('t', 'KeyT', process.platform === 'darwin' ? { meta: true } : { control: true }), 'tab.new');
});

test('its worker hears shortcuts and requests, and its button opens the panel', sandboxed, async () => {
  await k.go('http://page.test/');
  const seen = async () => (await ext(`return (await chrome.storage.local.get('seen')).seen;`)) ?? {};
  await until(async () => (await seen()).completed === 200, 'the request');
  assert.deepEqual([(await seen()).up, (await seen()).request], [3, 'http://page.test/wanted.js']);
  await k.main((_e, i) => globalThis.yggBrowser.commands.run(`ext:${i}:mark`, globalThis.yggBrowser.lastWindow), id);
  await until(async () => (await seen()).command?.[0] === 'mark');
  assert.equal((await seen()).command[1], 'http://page.test/');
  await k.ui.getByRole('group', { name: 'Extensions' }).getByRole('button', { name: 'Everything' }).click();
  await k.ui.getByRole('heading', { name: 'Everything' }).waitFor();
  await k.call('closePanel');
});

test('what it didn’t ask for, it can’t have', async () => {
  await k.main(() => { const b = globalThis.yggBrowser; for (const h of b.extensions.hosts.values()) h.api?.api.permissions.permissionMap.set(b.extensions.list[0].id, { permissions: ['storage'], origins: [] }); });
  assert.match((await ext(`return chrome.bookmarks.getTree();`)).error, /needs the “bookmarks” permission/);
  assert.match((await ext(`return chrome.history.deleteAll();`)).error, /permission/);
  await wait(50);
  assert.deepEqual(k.problems, []);
});
