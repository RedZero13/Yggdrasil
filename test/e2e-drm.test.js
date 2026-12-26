import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { launch, serve, until, wait } from './harness.js';

// Widevine itself comes from Google, so these cover everything up to the download.
let net; let k;
const play = "navigator.requestMediaKeySystemAccess('com.widevine.alpha', [{ initDataTypes: ['cenc'], videoCapabilities: [{ contentType: 'video/mp4; codecs=\"avc1.42E01E\"' }] }]).then(() => 'played', (e) => e.name)";
before(async () => {
  net = await serve({ 'localhost/': '<title>Films</title>' });
  k = await launch({ port: net.port, settings: { 'shields.https': false } });
});
after(async () => { await k?.close(); await net?.close(); });

// The standard engine has no Widevine at all: what matters there is that the way to the other build is clear.
const standard = !!process.env.ELECTRON_OVERRIDE_DIST_PATH;
if (standard) test('without the engine for it, a site that needs protected video offers the other build', async () => {
  await k.main(() => { const { updates } = globalThis.yggBrowser; updates.supported = true; updates.check = async () => {}; });
  await k.go(`http://localhost:${net.port}/`);
  assert.equal(await k.page(play), 'NotSupportedError');
  await k.main(() => globalThis.yggBrowser.settings.set('updates.channel', 'fixes'));
  await k.ui.locator('#bar').getByRole('button', { name: 'Switch build' }).click();
  await until(() => k.main(() => globalThis.yggBrowser.settings.get('updates.channel') === 'video' && globalThis.yggBrowser.settings.get('media.drm')));
  assert.deepEqual(k.problems, []);
});
else {
test('protected video is off, and a site that needs it brings up a question', async () => {
  await k.go(`http://localhost:${net.port}/`);
  assert.equal(await k.page(play), 'NotSupportedError', 'the page sees the usual answer');
  const ask = k.ui.getByRole('alertdialog');
  await ask.getByText('wants to play protected video').waitFor();
  assert.match(await ask.textContent(), /closed-source player module made by Google/);
});

test('“Don’t allow” is remembered for the site', async () => {
  await k.ui.getByRole('button', { name: 'Don’t allow' }).click();
  await k.call('command', 'tab.new'); // Yggdrasil asks once per tab, so a new one shows whether it remembers.
  await k.go(`http://localhost:${net.port}/`);
  await k.page(play);
  await wait(300);
  assert.deepEqual((await k.state()).asks, []);
  assert.equal(await k.main(() => globalThis.yggBrowser.settings.get('media.drm')), false);
});

test('Allow turns it on and asks for a restart', async () => {
  await k.call('setSite', { permissions: null });
  await k.call('command', 'tab.new');
  await k.go(`http://localhost:${net.port}/`);
  await k.page(play);
  await k.ui.getByRole('button', { name: 'Allow', exact: true }).click();
  await k.ui.locator('#bar').getByText('Restart Yggdrasil to play protected video').waitFor();
  assert.equal(await k.main(() => globalThis.yggBrowser.settings.get('media.drm')), true);
});

test('after the restart it downloads, and a failure can be retried', async () => {
  const { profile } = k;
  await k.close();
  k = await launch({ port: net.port, profile });
  await until(() => k.main(() => globalThis.yggBrowser.drm.phase === 'error'), 'the blocked download to fail');
  await k.main(() => {
    const { drm } = globalThis.yggBrowser;
    drm.components = { WIDEVINE_CDM_ID: 'w', status: () => ({ w: { status: 'updated' } }), whenReady: async () => [] };
  });
  await k.call('command', 'open.settings');
  await k.ui.getByRole('button', { name: 'Privacy' }).click();
  await k.ui.getByRole('button', { name: 'Try again' }).click();
  await k.ui.getByText('Protected video is ready.').waitFor();
  assert.deepEqual(k.problems, []);
});
}
