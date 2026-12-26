import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { launch, until } from './harness.js';

let k; let id;
const file = (...p) => path.join(k.profile, ...p);
before(async () => { k = await launch({ settings: { 'look.density': 'roomy' } }); });
after(async () => { await k?.close().catch(() => {}); });

const pid = () => Number(fs.readFileSync(file('Profiles', id, 'yggdrasil/running'), 'utf8'));
const alive = () => { try { process.kill(pid(), 0); return true; } catch { return false; } };

test('a new profile opens as its own copy, with nothing of this one but its settings', async () => {
  await k.call('addBookmark', { text: 'https://mine.example/' });
  await k.call('command', 'open.profiles');
  await k.ui.getByLabel('Name for the new profile').fill('Work');
  await k.ui.getByRole('button', { name: 'Create' }).click();
  id = await until(() => JSON.parse(fs.readFileSync(file('profiles.json'), 'utf8')).list.find((p) => p.name === 'Work')?.id, 'the profile');
  await until(alive, 'its process', 20_000);
  assert.notEqual(pid(), Number(fs.readFileSync(file('yggdrasil/running'), 'utf8')));
  const settings = JSON.parse(fs.readFileSync(file('Profiles', id, 'yggdrasil/settings.json'), 'utf8'));
  assert.equal(settings['look.density'], 'roomy');
  assert.ok(!fs.existsSync(file('Profiles', id, 'yggdrasil/saved.json')) || !/mine\.example/.test(fs.readFileSync(file('Profiles', id, 'yggdrasil/saved.json'), 'utf8')));
  await until(async () => /Main/.test(await k.ui.locator('.space').innerText()), 'this one’s name');
});

test('one that’s open can’t be removed; closed, it can', async () => {
  assert.match(await k.call('removeProfile', id), /Close/);
  assert.match(await k.call('removeProfile', 'main'), /can’t/);
  assert.match(await k.call('removeProfile', '../../x'), /can’t/);
  process.kill(pid(), 'SIGTERM');
  await until(async () => !(await k.call('profiles')).find((p) => p.id === id).running, 'it to quit', 15_000);
  const r = await k.call('removeProfile', id);
  // Machines without a desktop have no bin, and then nothing may be lost.
  if (r === true) assert.ok(!fs.existsSync(file('Profiles', id))); else assert.ok(/nothing was removed/.test(r) && fs.existsSync(file('Profiles', id)), r);
});

test('the profile used last opens next time', async () => {
  const { profile } = k;
  if (!(await k.call('profiles')).some((p) => p.id === id)) id = await k.main(() => globalThis.yggBrowser.profiles.add({ name: 'Home' }));
  await k.close();
  const saved = JSON.parse(fs.readFileSync(path.join(profile, 'profiles.json'), 'utf8'));
  fs.writeFileSync(path.join(profile, 'profiles.json'), JSON.stringify({ ...saved, last: id }));
  k = await launch({ profile });
  assert.equal((await k.call('profiles')).find((p) => p.current).id, id);
  assert.equal((await k.main(() => globalThis.yggBrowser.bookmarks)).length, 0);
});

test('restarting brings it back, in the same profile', { skip: process.platform === 'win32' }, async () => {
  const mine = pid();
  assert.deepEqual(k.problems, []);
  const gone = until(() => { try { process.kill(mine, 0); return false; } catch { return true; } }, 'it to quit', 15_000);
  await k.main(() => { setTimeout(() => globalThis.yggBrowser.relaunch(), 50); });
  await k.close().catch(() => {});
  await gone;
  await until(() => alive() && pid() !== mine, 'the next copy', 20_000);
  process.kill(pid(), 'SIGTERM');
  await until(() => !alive(), 'the next copy to quit', 15_000);
});
