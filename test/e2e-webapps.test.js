import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launch, serve, until } from './harness.js';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'ygg-apphome-'));
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'ygg-appprofile-'));
let k; let net; let host;
const options = () => ({ profile, port: net.port, env: { YGG_TEST_HOME: HOME } });
const windows = () => k.main(() => [...globalThis.yggBrowser.windows].map((w) => ({ app: w.webapp?.name ?? null, tabs: w.tabs.map((t) => t.url) })));

before(async () => {
  net = await serve({
    // Manifests count on secure pages and on this computer's own.
    '/': '<title>Plain site</title><p>Hello',
    '/app/': `<title>Inbox</title><link rel="manifest" href="m.json"><p id="mode"></p><a href="/app/two">two</a> <a id="out" href="/away" target="_blank">away</a><script>mode.textContent = matchMedia('(display-mode: standalone)').matches + ' ' + matchMedia('(display-mode: browser)').matches + ' ' + matchMedia('(min-width: 1px)').matches</script>`,
    '/app/two': '<title>Two</title>two',
    '/away': '<title>Away</title>away',
    '/app/m.json': { headers: { 'content-type': 'application/manifest+json' }, body: JSON.stringify({ name: 'Post Office', start_url: './', scope: './', display: 'standalone', theme_color: '#3344cc', icons: [{ src: 'i.png', sizes: '512x512', type: 'image/png' }] }) },
    '/app/i.png': { headers: { 'content-type': 'image/png' }, body: PNG },
  });
  host = `http://localhost:${net.port}`;
  k = await launch(options());
});
after(async () => { await k?.close(); await net?.close(); fs.rmSync(HOME, { recursive: true, force: true }); });

test('a site with a manifest offers to be installed, and nothing is fetched until asked', async () => {
  await k.go(`${host}/`);
  assert.equal(await k.ui.locator('.install').count(), 0);
  await k.go(`${host}/app/`);
  await k.ui.locator('.install').waitFor();
  assert.equal(await k.page('mode.textContent'), 'false true true');
  assert.ok(!net.seen.some((r) => r.path === '/app/m.json'));
});

test('installing opens its own window and adds it to the system’s apps', async () => {
  await k.ui.locator('.install').click();
  const box = k.ui.getByRole('dialog', { name: 'Install as an app' });
  assert.equal(await box.getByLabel('Name', { exact: true }).inputValue(), 'Post Office');
  await box.getByLabel('Name', { exact: true }).fill('Post "Office" $(x) %u');
  await box.getByRole('button', { name: 'Install' }).click();
  await until(async () => (await windows()).some((w) => w.app), 'the app’s window');
  const made = fs.readdirSync(HOME, { recursive: true }).map(String);
  if (process.platform === 'linux') {
    const file = made.find((f) => f.endsWith('.desktop'));
    const entry = fs.readFileSync(path.join(HOME, file), 'utf8');
    assert.match(entry, /^Name=Post "Office" \$\(x\) %u$/m);
    assert.match(entry, /^Exec=".*" "--ygg-app=[0-9a-f]{8}"$/m);
  } else if (process.platform === 'darwin') assert.ok(made.some((f) => f.endsWith('.app/Contents/MacOS/open')));
  assert.equal(await until(() => k.main(() => [...globalThis.yggBrowser.windows].find((w) => w.webapp).current.view.webContents.executeJavaScript('window.mode?.textContent')), 'the page'), 'true false true');
});

test('its links stay inside, and others go to the browser', async () => {
  const inside = (code) => k.main((_e, c) => [...globalThis.yggBrowser.windows].find((w) => w.webapp).current.view.webContents.executeJavaScript(c, true), code);
  await inside("document.querySelector('a').click()");
  await until(async () => (await windows()).some((w) => w.app && w.tabs[0].endsWith('/app/two')), 'the second page');
  await inside("history.back()");
  await until(() => inside('!!window.out'), 'going back');
  await k.main(() => { [...globalThis.yggBrowser.windows].find((w) => w.webapp).current.gestureAt = Date.now(); }); // As a real click would.
  await inside('out.click()');
  await until(async () => (await windows()).some((w) => !w.app && w.tabs.some((u) => u.endsWith('/away'))), 'the link in the browser');
  assert.equal((await windows()).find((w) => w.app).tabs.length, 1);
  // Commands that make no sense in it happen in a browser window.
  await k.main(() => { const b = globalThis.yggBrowser; b.commands.run('open.settings', [...b.windows].find((w) => w.webapp)); });
  assert.equal((await windows()).find((w) => w.app).tabs.length, 1);
});

test('starting from its icon opens only the app, and the browser’s tabs are kept', async () => {
  const id = await k.main(() => globalThis.yggBrowser.webapps.store.data[0].id);
  await k.close();
  k = await launch({ ...options(), args: [`--ygg-app=${id}`] });
  assert.deepEqual((await windows()).map((w) => !!w.app), [true]);
  assert.equal(await k.ui.locator('#side').isVisible(), false);
  await k.main(() => { globalThis.yggBrowser.normalWindow(); });
  await until(async () => (await windows()).some((w) => !w.app && w.tabs.some((u) => u.endsWith('/away'))), 'last time’s tabs');
});

test('removing it takes its window and its icon away', async () => {
  await k.main(() => { const b = globalThis.yggBrowser; b.webapps.remove(b.webapps.store.data[0].id); });
  await until(async () => (await windows()).every((w) => !w.app), 'the window to close');
  assert.ok(!fs.readdirSync(HOME, { recursive: true }).some((f) => /\.desktop$|\.app$/.test(String(f))));
});

test('an app without a picture of its own still gets an icon', async () => {
  const size = await k.main(() => {
    const { webapps } = globalThis.yggBrowser; const fs = process.getBuiltinModule('fs'); const path = process.getBuiltinModule('path');
    const it = { ...{ id: 'feedbeef', name: 'Plain', url: 'https://plain.example/', scope: 'https://plain.example/' }, icon: null };
    webapps.store.data.push(it);
    const made = webapps.addShortcut(it.id);
    const icon = process.platform === 'darwin' ? path.join(webapps.shortcutPath(it), 'Contents/Resources/icon.icns') : path.join(webapps.dir, `${it.id}.${process.platform === 'win32' ? 'ico' : 'png'}`);
    const bytes = made && fs.existsSync(icon) ? fs.statSync(icon).size : 0;
    webapps.remove(it.id);
    return bytes;
  });
  assert.ok(size > 2000, `${size} bytes`);
});

test('nothing went wrong along the way', () => assert.deepEqual(k.problems, []));
