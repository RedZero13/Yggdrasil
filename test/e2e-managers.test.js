import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launch, serve, typing, until, wait } from './harness.js';
import { fakeManagers } from './fake-managers.js';

const skip = process.platform === 'win32' && 'the stand-ins are shell scripts';
const login = '<title>Sign in</title><form action="/in"><input id="u" name="u" type="text"><input id="p" type="password"><button id="go">Sign in</button></form>';
let net; let k; let m;
before(async () => {
  if (skip) return;
  net = await serve({ 'shop.test/': login, 'shop.test/in': '<title>Welcome</title>hi', 'new.test/': login, 'new.test/in': '<title>Welcome</title>hi' });
  m = fakeManagers(fs.mkdtempSync(path.join(os.tmpdir(), 'ygg-managers-')));
  k = await launch({ port: net.port, settings: { 'shields.https': false, 'passwords.where': '1password' }, env: { PATH: `${m.dir}${path.delimiter}${process.env.PATH}` } });
});
after(async () => { await k?.close(); await net?.close(); if (m) fs.rmSync(m.dir, { recursive: true, force: true }); });

const value = (id) => k.page(`document.getElementById('${id}').value`);
const { type, submit } = typing(() => k);
const signIn = async (user, pass) => {
  await until(() => k.page('!!document.getElementById("p")'), 'the form');
  await type('u', user);
  await type('p', pass);
  await submit();
};
const kept = () => fs.readdirSync(path.join(k.profile, 'yggdrasil'), { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => fs.readFileSync(path.join(f.parentPath, f.name), 'latin1')).join('\n');

test('1Password: unlocks in its own window, then fills', { skip }, async () => {
  await k.go('http://shop.test/');
  await until(async () => (await k.current()).key === 'locked', 'the locked key');
  await k.call('command', 'open.passwords');
  await k.ui.getByRole('button', { name: 'Unlock 1Password' }).click();
  await k.ui.getByText('sam', { exact: true }).waitFor();
  await k.go('http://shop.test/');
  await until(async () => (await k.current()).key === 'fill', 'the key');
  await k.call('fillLogin', 'op1');
  await until(async () => await value('p') === 'op secret', 'the password');
  assert.equal(await value('u'), 'sam');
});

test('1Password: a changed password and a new one are saved there', { skip }, async () => {
  await k.go('http://shop.test/');
  await signIn('sam', 'changed secret');
  await k.ui.getByRole('alertdialog').getByRole('button', { name: /^(Save|Update)$/ }).click();
  await until(() => m.items('op')[0].fields[1].value === 'changed secret', 'the change');
  assert.equal(m.items('op')[0].title, 'Shop', 'the rest of the item is kept');
  await k.go('http://new.test/');
  await signIn('kit', 'brand new secret');
  await k.ui.getByRole('alertdialog').getByRole('button', { name: 'Save', exact: true }).click();
  await until(() => m.items('op').length === 2, 'the new item');
  assert.equal(m.items('op')[1].urls[0].href, 'http://new.test');
});

test('the manager saying no is passed on', { skip }, async () => {
  await k.call('lock');
  m.set('op', { refuse: true });
  assert.equal(await k.call('unlock', ''), false);
  assert.match((await k.call('passwords')).manager.problem, /1Password says: authorization prompt dismissed/);
});

test('Bitwarden: its password goes to its own tool, and fills afterwards', { skip }, async () => {
  await k.call('command', 'open.settings');
  await k.call('set', 'passwords.where', 'bitwarden');
  assert.equal((await k.call('passwords')).items.length, 0, 'nothing is left of the last one');
  assert.equal(await k.call('unlock', 'wrong'), false);
  assert.equal((await k.call('passwords')).manager.problem, 'That password isn’t right.');
  await k.call('command', 'open.passwords');
  await k.ui.getByLabel('Bitwarden master password').fill('open sesame');
  await k.ui.getByRole('button', { name: 'Unlock Bitwarden' }).click();
  await until(async () => { const r = await k.call('passwords'); return r.items.length === 1; }, 'the list');
  await k.go('http://shop.test/');
  await until(async () => (await k.current()).key === 'fill', 'the key');
  await k.call('fillLogin', 'bw1');
  await until(async () => await value('p') === 'bw secret', 'the password');
  await k.go('http://new.test/');
  await signIn('kit', 'another secret');
  await k.ui.getByRole('alertdialog').getByRole('button', { name: 'Save', exact: true }).click();
  await until(() => m.items('bw').some((i) => i.login?.password === 'another secret'), 'the new item');
});

test('no secret reaches a command line, or Yggdrasil’s own files', { skip }, () => {
  const secrets = /op secret|bw secret|changed secret|brand new secret|another secret|open sesame|key123/;
  assert.doesNotMatch(m.log(), secrets);
  assert.doesNotMatch(kept(), secrets);
});

test('a missing tool is explained, and with an extension Yggdrasil stays quiet', { skip }, async () => {
  fs.rmSync(path.join(m.dir, 'op'));
  await k.call('set', 'passwords.where', '1password');
  await k.call('command', 'open.passwords');
  await k.ui.getByRole('heading', { name: 'Connect 1Password' }).waitFor();
  await k.call('set', 'passwords.where', 'other');
  await k.go('http://new.test/');
  await signIn('kit', 'yet another');
  await until(async () => (await k.current()).title === 'Welcome', 'signing in');
  await wait(1200);
  assert.equal((await k.state()).offers.length, 0);
  assert.equal((await k.current()).key, null);
});

test('nothing went wrong along the way', { skip }, () => assert.deepEqual(k.problems, []));
