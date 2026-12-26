import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { launch, serve, until, wait } from './harness.js';
import { makeCrx, newKey } from './crx-maker.js';

// Extension workers only get the added chrome.* APIs inside Chromium's sandbox, which root can't use.
const sandboxed = { skip: process.getuid?.() === 0 && 'needs the sandbox: run as a normal user' };
const key = newKey();
const build = (version, extra = {}) => makeCrx({
  'manifest.json': JSON.stringify({ manifest_version: 3, name: '__MSG_name__', default_locale: 'en', version, permissions: ['storage', 'cookies', 'contextMenus', 'tabs', 'declarativeNetRequest'], host_permissions: ['http://page.test/*'], background: { service_worker: 'bg.js' },
    action: { default_title: 'Do the thing', default_popup: 'popup.html' }, options_page: 'options.html', content_scripts: [{ matches: ['http://*/*'], js: ['content.js'] }], ...extra }),
  '_locales/en/messages.json': '{"name":{"message":"Test Helper"}}',
  'popup.html': '<title>Popup</title><style>body{margin:0}#a{width:220px;height:90px}</style><div id=a>Hello</div><script src=popup.js></script>', 'popup.js': "setTimeout(() => { document.getElementById('a').style.height = '300px'; }, 700);", 'options.html': '<title>Options here</title>options',
  'content.js': `document.documentElement.dataset.ext='${version}'; chrome.runtime.sendMessage({ hi: 1 }).then((r) => { document.documentElement.dataset.reply = JSON.stringify(r); });`,
  'bg.js': `chrome.runtime.onMessage.addListener((m, s, reply) => { (async () => {
    const { n = 0 } = await chrome.storage.local.get('n'); await chrome.storage.local.set({ n: n + 1 });
    const cookie = chrome.cookies ? (await chrome.cookies.get({ url: s.url, name: 'me' }))?.value : 'no api';
    const tabs = (await chrome.tabs.query({})).length;
    reply({ n: n + 1, cookie, tabs, menus: !!chrome.contextMenus, windows: !!chrome.windows });
  })(); return true; });
  chrome.action.setBadgeText({ text: '7' });`,
}, key);
const v1 = build('1.0');
let net; let k;
const offer = (crx, updates = '') => k.main((_e, a) => {
  const x = globalThis.yggBrowser.extensions;
  globalThis.asked = [];
  x.download = async (url) => { globalThis.asked.push(url); return Buffer.from(url.includes('response=updatecheck') ? a.updates : a.crx, url.includes('response=updatecheck') ? 'utf8' : 'base64'); };
}, { crx: crx.toString('base64'), updates });
const mark = () => k.page('document.documentElement.dataset.ext ?? null');
const settings = { 'shields.https': false };

before(async () => {
  net = await serve({ 'page.test/': { headers: { 'set-cookie': 'me=ada; Path=/' }, body: '<title>Page</title>page' }, 'page.test/two': '<title>Two</title>' });
  k = await launch({ port: net.port, settings });
});
after(async () => { await k?.close(); await net?.close(); });

test('without extensions, pages carry no extension machinery', async () => {
  await k.go('http://page.test/');
  assert.equal(await k.main(() => globalThis.yggBrowser.extensions.hosts.size), 0);
  assert.equal(await k.ui.getByRole('group', { name: 'Extensions' }).isHidden(), true);
});

test('adding one says what it can do, and Cancel adds nothing', async () => {
  await offer(v1.crx);
  const result = k.call('addExtension', `https://chromewebstore.google.com/detail/test/${v1.id}`);
  const ask = k.ui.getByRole('alertdialog');
  await ask.getByText('will be able to read and change everything').waitFor();
  assert.match(await ask.textContent(), /Test Helper/);
  await ask.getByRole('button', { name: 'Cancel' }).click();
  assert.equal(await result, 'cancelled');
  assert.deepEqual(await k.call('extensions'), []);
  assert.deepEqual(fs.readdirSync(path.join(k.profile, 'yggdrasil/extensions/incoming')), []);
});

test('a package signed by someone else never gets as far as asking', async () => {
  await offer(makeCrx({ 'manifest.json': '{"name":"Fake","version":"1","manifest_version":3}' }, newKey(), v1.id).crx);
  assert.match(await k.call('addExtension', v1.id), /isn’t signed by its developer/);
  assert.deepEqual((await k.state()).asks, []);
});

test('an added extension runs at once in open windows', async () => {
  await offer(v1.crx);
  const result = k.call('addExtension', v1.id);
  await k.ui.getByRole('button', { name: 'Add extension' }).click();
  assert.equal(await result, 'added');
  await k.go('http://page.test/');
  await until(async () => await mark() === '1.0');
  await until(async () => (await k.page('document.documentElement.dataset.reply ?? ""')).includes('"n":'));
});

test('its background worker gets cookies, tabs, menus and windows', sandboxed, async () => {
  const reply = JSON.parse(await k.page('document.documentElement.dataset.reply'));
  assert.equal(reply.cookie, 'ada');
  assert.ok(reply.tabs >= 1);
  assert.ok(reply.menus && reply.windows);
});

test('its toolbar button opens its popup, even from Home', async () => {
  const button = k.ui.getByRole('button', { name: /Do the thing/ });
  await button.waitFor();
  const popups = () => k.main((e) => e.webContents.getAllWebContents().filter((c) => c.getURL().endsWith('/popup.html')).length);
  await button.click();
  await until(async () => await popups() === 1);
  const seen = () => k.main(({ BrowserWindow }) => { const p = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('/popup.html')); return p?.isVisible() && p.getBounds(); });
  await until(async () => (await seen())?.width === 220 && (await seen()).height === 90, 'a popup the size of its content');
  await until(async () => (await seen()).height === 300, 'the popup to grow');
  await button.click();
  await until(async () => await popups() === 0);
  await k.call('command', 'tab.new');
  await button.click();
  await until(async () => await popups() === 1);
  assert.equal((await k.current()).page, 'home');
  assert.equal((await k.current()).forward, false);
  await button.click();
});

test('its badge shows', sandboxed, async () => { await until(async () => (await k.state()).actions[0].badge === '7'); });

test('its options open in a tab', async () => {
  await k.call('extensionOptions', v1.id);
  await until(async () => (await k.current()).title === 'Options here');
  await k.call('close', (await k.state()).active);
});

test('private windows have no extensions; spaces with separate sign-ins do', async () => {
  await k.call('command', 'window.private');
  await until(() => k.main(() => globalThis.yggBrowser.lastWindow.isPrivate));
  const inPrivate = await k.main(async () => {
    const w = globalThis.yggBrowser.lastWindow;
    w.load(w.current, 'http://page.test/');
    await new Promise((r) => { setTimeout(r, 1500); });
    const seen = await w.current.view.webContents.executeJavaScript('document.title + (document.documentElement.dataset.ext ?? " none")');
    const actions = w.state().actions.length;
    w.win.close();
    return [seen, actions];
  });
  assert.deepEqual(inPrivate, ['Page none', 0]);
  await until(() => k.main(() => !globalThis.yggBrowser.lastWindow.isPrivate));
  await k.call('addSpace', { name: 'Work', hue: 25, isolated: true });
  await k.go('http://page.test/');
  await until(async () => await mark() === '1.0');
});

test('updates install quietly, unless they want more access', async () => {
  const feed = (v) => `<gupdate><app appid="${v1.id}" status="ok"><updatecheck status="ok" codebase="https://store.test/x.crx?a=1&amp;b=2" version="${v}"/></app></gupdate>`;
  await offer(build('1.1').crx, feed('1.1'));
  assert.equal(await k.call('updateExtensions'), 1);
  assert.deepEqual(fs.readdirSync(path.join(k.profile, 'yggdrasil/extensions', v1.id)), ['1.1']);
  await k.go('http://page.test/two');
  await until(async () => await mark() === '1.1');
  await offer(build('1.2', { permissions: ['storage', 'cookies', 'contextMenus', 'tabs', 'declarativeNetRequest', 'nativeMessaging'] }).crx, feed('1.2'));
  assert.equal(await k.call('updateExtensions'), 0);
  const [x] = await k.call('extensions');
  assert.deepEqual([x.version, x.review], ['1.1', '1.2']);
  await offer(build('1.0').crx, feed('1.0'));
  assert.equal(await k.call('updateExtensions'), 0, 'never downgrades');
  const urls = await k.main(() => globalThis.asked);
  assert.match(decodeURIComponent(urls[0]), new RegExp(`id=${v1.id}&v=1\\.1&uc`));
});

test('the store page offers to add it, right in the address bar', async () => {
  await k.main((_e, id) => { const w = globalThis.yggBrowser.lastWindow; w.current.url = `https://chromewebstore.google.com/detail/x/${id.replace(/./, (c) => (c === 'a' ? 'b' : 'a'))}`; w.changed(); }, v1.id);
  await k.ui.getByRole('button', { name: 'Add to Yggdrasil' }).waitFor();
  await k.main((_e, id) => { const w = globalThis.yggBrowser.lastWindow; w.current.url = `https://chromewebstore.google.com/detail/x/${id}`; w.changed(); }, v1.id);
  assert.equal(await k.ui.getByRole('button', { name: 'Added', exact: true }).isDisabled(), true);
});

test('Settings turns one off and removes it with its files', async () => {
  await k.call('command', 'open.extensions');
  await k.ui.getByRole('switch', { name: 'Test Helper' }).click();
  await until(async () => (await k.state()).actions.length === 0);
  await k.go('http://page.test/');
  await wait(400);
  assert.equal(await mark(), null);
  await k.call('command', 'open.extensions');
  await k.ui.getByRole('switch', { name: 'Test Helper' }).click();
  await until(async () => (await k.call('extensions'))[0].on);
});

test('it survives a restart, then goes for good', async () => {
  const { profile } = k;
  await k.call('command', 'tab.new');
  await k.go('http://page.test/');
  assert.deepEqual(k.problems, []);
  await k.close();
  k = await launch({ port: net.port, profile });
  // The restored page starts loading while the extension does. It must wait, or its request is lost.
  await until(async () => (await k.current()).title === 'Page' && await mark() === '1.1', 'the restored page');
  await k.call('command', 'open.extensions');
  await k.ui.getByRole('button', { name: 'Remove', exact: true }).click();
  await k.ui.getByRole('button', { name: 'Remove Test Helper and its data?' }).click();
  await until(async () => (await k.call('extensions')).length === 0);
  assert.equal(fs.existsSync(path.join(profile, 'yggdrasil/extensions', v1.id)), false);
  assert.deepEqual(k.problems, []);
});
