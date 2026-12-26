import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { launch, serve, until } from './harness.js';

// Linux only: an AppImage is a single file, so a shell script can stand in for a whole release.
const linux = { skip: process.platform !== 'linux' };
const NEW = '#!/bin/sh\necho updated > "$(dirname "$0")/ran"\n';

async function setup({ version = '9.9.9', served = NEW, published = true, settings }) {
  const hash = createHash('sha512').update(NEW).digest('base64');
  const net = await serve({
    '/latest-linux.yml': !published ? { status: 404 } : { headers: { 'content-type': 'text/yaml' }, body: `version: ${version}\nfiles:\n  - url: ygg.AppImage\n    sha512: ${hash}\n    size: ${NEW.length}\npath: ygg.AppImage\nsha512: ${hash}\nreleaseDate: '2026-12-25T00:00:00.000Z'\n` },
    '/fixes-linux.yml': !published ? { status: 404 } : { headers: { 'content-type': 'text/yaml' }, body: `version: ${version}\nfiles:\n  - url: fixes.AppImage\n    sha512: ${hash}\n    size: ${NEW.length}\npath: fixes.AppImage\nsha512: ${hash}\nreleaseDate: '2026-12-25T00:00:00.000Z'\n` },
    '/fixes.AppImage': { headers: { 'content-type': 'application/octet-stream' }, body: served },
    '/ygg.AppImage': { headers: { 'content-type': 'application/octet-stream' }, body: served },
  });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ygg-app-'));
  const installed = path.join(dir, 'ygg.AppImage');
  fs.writeFileSync(installed, 'old version', { mode: 0o755 });
  const config = path.join(dir, 'app-update.yml');
  fs.writeFileSync(config, `provider: generic\nurl: http://127.0.0.1:${net.port}\nupdaterCacheDirName: ygg-updater\n`);
  const k = await launch({ settings, env: { YGG_UPDATE_CONFIG: config, APPIMAGE: installed, XDG_CACHE_HOME: path.join(dir, 'cache') } });
  await k.call('command', 'app.update');
  const phase = (p) => until(() => k.main(() => globalThis.yggBrowser.updates.status).then((s) => s.phase === p && s), `phase ${p}`);
  return { net, k, dir, installed, phase };
}

test('a new version downloads, asks to restart, installs and relaunches', linux, async () => {
  const { net, k, dir, installed, phase } = await setup({});
  await phase('ready');
  await k.ui.getByText('Version 9.9.9 is ready. It installs').waitFor();
  assert.equal(fs.readFileSync(installed, 'utf8'), 'old version', 'nothing changes until the user restarts');
  await k.main(() => { setTimeout(() => globalThis.yggBrowser.restartToUpdate(), 50); });
  k.detach();
  await k.exited;
  assert.equal(fs.readFileSync(installed, 'utf8'), NEW);
  await until(() => fs.existsSync(path.join(dir, 'ran')), 'new version to start');
  await net.close();
});

test('a tampered download is refused', linux, async () => {
  const { net, k, installed, phase } = await setup({ served: NEW.replace('updated', 'hacked!') });
  assert.match((await phase('error')).error, /checksum/i);
  await k.close();
  assert.equal(fs.readFileSync(installed, 'utf8'), 'old version');
  await net.close();
});

test('an older version is never offered', linux, async () => {
  const { net, k, phase } = await setup({ version: '0.0.1' });
  await phase('current');
  assert.ok(!net.seen.some((r) => r.path.includes('AppImage')));
  await k.close();
  await net.close();
});

test('when nothing is published, the reason is in plain words', linux, async () => {
  const { net, k, phase } = await setup({ published: false });
  const { error } = await phase('error');
  assert.match(error, /^No published version was found/);
  await k.ui.getByText(error).waitFor();
  await k.close();
  await net.close();
});

test('choosing the other edition fetches it even at the same version, and choosing back leaves things alone', linux, async () => {
  const { version } = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const { net, k, phase, installed } = await setup({ version });
  await phase('current');
  const edition = await k.main(() => globalThis.yggBrowser.updates.constructor.edition);
  const other = edition === 'video' ? 'fixes' : 'video';
  await k.call('set', 'updates.channel', other);
  assert.equal((await phase('ready')).version, version);
  assert.ok(net.seen.some((r) => r.path.includes(other === 'fixes' ? 'fixes.AppImage' : 'ygg.AppImage')));
  await k.call('set', 'updates.channel', edition);
  await phase('current');
  await k.close();
  assert.equal(fs.readFileSync(installed, 'utf8'), 'old version', 'the edition no longer wanted isn’t installed on quit');
  await net.close();
});

test('the other edition is never an older version', linux, async () => {
  const { net, k, phase } = await setup({ version: '0.0.1' });
  await phase('current');
  for (const c of ['fixes', 'video']) {
    await k.call('set', 'updates.channel', c);
    await phase('current');
  }
  assert.ok(!net.seen.some((r) => r.path.includes('AppImage')));
  await k.close();
  await net.close();
});
