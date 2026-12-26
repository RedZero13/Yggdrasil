import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { launch, serve, typing, until, wait } from './harness.js';

// As on a machine without a keychain, which is the harder path: everything needs a master password.
let net; let k;
const login = '<title>Sign in</title><form action="/in"><input id="u" name="u" type="email"><input id="p" type="password"><button id="go">Sign in</button></form>';
before(async () => {
  net = await serve({
    'shop.test/': login, 'shop.test/in': '<title>Welcome</title>hi', 'other.test/': login.replace('Sign in', 'Other'), 'other.test/in': '<title>In</title>',
    'shop.test/join': '<title>Join</title><form action="/in"><input id="u" type="email"><input id="p" type="password" autocomplete="new-password"><input id="q" type="password" autocomplete="new-password"><button id="go">Join</button></form>',
    'spa.test/': '<title>Spa</title><input id="u" type="text"><input id="p" type="password"><button id="go" onclick="document.body.innerHTML=\'<h1>In</h1>\'">Go</button>',
    'wrong.test/': `${login}`.replace('/in', '/'),
    'evil.test/': '<title>Evil</title><iframe src="http://shop.test/" width="400" height="200"></iframe>',
  });
  k = await launch({ port: net.port, env: { YGG_KEYCHAIN: 'off' }, settings: { 'shields.https': false } });
});
after(async () => { await k?.close(); await net?.close(); });

const { type, submit } = typing(() => k);
const click = async () => {
  const r = await k.page(`(() => { const r = document.getElementById('go').getBoundingClientRect(); return { x: Math.round(r.x + 5), y: Math.round(r.y + 5) }; })()`);
  await k.main((_e, p) => { const wc = globalThis.yggBrowser.lastWindow.current.view.webContents; for (const type of ['mouseDown', 'mouseUp']) wc.sendInputEvent({ type, ...p, button: 'left', clickCount: 1 }); }, r);
};
const offers = async () => (await k.state()).offers;
const key = async () => (await k.current()).key;
const value = (id) => k.page(`document.getElementById('${id}').value`);

test('signing in offers to save; without a keychain that asks for a master password first', async () => {
  await k.go('http://shop.test/');
  assert.equal(await key(), null, 'nothing saved, nothing to offer');
  await type('u', 'ada@shop.test');
  await type('p', 'first-pass-1');
  await submit();
  await k.ui.getByRole('alertdialog', { name: 'Save password' }).getByRole('button', { name: 'Save', exact: true }).click();
  const box = k.ui.getByRole('dialog', { name: 'Passwords' });
  await box.getByLabel('Master password').fill('correct horse');
  await box.getByLabel('Repeat it').fill('correct horse');
  await box.getByRole('button', { name: 'Create' }).click();
  await until(async () => (await offers()).length === 0 && (await k.call('passwords')).items.length === 1);
});

test('nothing is filled until an account is chosen', async () => {
  await k.go('http://shop.test/');
  await until(async () => await key() === 'fill');
  await wait(300);
  assert.equal(await value('p'), '');
  await k.ui.getByRole('button', { name: 'Fill a saved password' }).click();
  await k.ui.getByRole('button', { name: 'ada@shop.test' }).click();
  await until(async () => await value('p') === 'first-pass-1');
  assert.equal(await value('u'), 'ada@shop.test');
  await submit();
  await until(async () => (await k.current()).title === 'Welcome');
  await wait(900);
  assert.equal((await offers()).length, 0, 'an unchanged password is not offered again');
});

test('a changed password is offered as an update', async () => {
  await k.go('http://shop.test/');
  await type('u', 'ada@shop.test');
  await type('p', 'second-pass-2');
  await submit();
  await k.ui.getByRole('button', { name: 'Update', exact: true }).click();
  const { items } = await until(async () => { const p = await k.call('passwords'); return p.items.length === 1 && p; });
  await until(async () => await k.call('password', items[0].id) === 'second-pass-2');
});

test('a sign-in that failed is not offered', async () => {
  await k.go('http://wrong.test/');
  await type('u', 'bob');
  await type('p', 'mistyped');
  await submit();
  await wait(1500);
  assert.deepEqual(await offers(), []);
});

test('sign-in without a page load, and "never"', async () => {
  await k.go('http://spa.test/');
  await type('u', 'cy');
  await type('p', 'spa-pass');
  await click();
  await until(async () => (await offers())[0]?.host === 'spa.test');
  await k.ui.getByRole('button', { name: 'Never here' }).click();
  await until(async () => (await k.call('passwords')).never.includes('http://spa.test'));
});

test('a new account gets a strong password, which is offered for saving', async () => {
  await k.go('http://shop.test/join');
  await type('u', 'new@shop.test');
  await k.call('suggestLogin');
  const made = await until(() => value('p'));
  assert.equal(made.length, 20);
  assert.equal(await value('q'), made);
  await click();
  await until(async () => (await offers())[0]?.user === 'new@shop.test');
  await k.ui.getByRole('button', { name: 'Save', exact: true }).click();
  await until(async () => (await k.call('passwords')).items.length === 2);
});

test('an embedded site gets no passwords', async () => {
  await k.go('http://evil.test/');
  await wait(800);
  assert.equal(await key(), null);
  assert.equal(await k.call('fillLogin', (await k.call('passwords')).items[0].id), false);
});

test('page scripts can neither see the bridge nor trigger a save', async () => {
  await k.go('http://other.test/');
  assert.equal(await k.page('typeof require + typeof ipcRenderer + typeof ygg'), 'undefinedundefinedundefined');
  await k.main(() => globalThis.yggBrowser.lastWindow.current.view.webContents.executeJavaScript(`document.getElementById('p').value='planted'; document.getElementById('go').click()`));
  await until(async () => (await k.current()).title === 'In');
  await wait(900);
  assert.deepEqual(await offers(), []);
});

test('locking hides everything, and unlocking brings the accounts back', async () => {
  await k.call('lock');
  assert.equal((await k.call('passwords')).state, 'locked');
  await k.go('http://shop.test/');
  await until(async () => await key() === 'locked');
  await k.ui.getByRole('button', { name: 'Unlock passwords' }).click();
  await k.ui.getByLabel('Master password').fill('wrong wrong');
  await k.ui.getByRole('button', { name: 'Unlock', exact: true }).click();
  await k.ui.getByText('That password isn’t right.').waitFor();
  await k.ui.getByLabel('Master password').fill('correct horse');
  await k.ui.getByRole('button', { name: 'Unlock', exact: true }).click();
  await k.ui.getByRole('button', { name: 'ada@shop.test' }).waitFor();
  await k.ui.keyboard.press('Escape');
});

test('the Passwords page shows, edits and deletes', async () => {
  await k.call('command', 'open.passwords');
  const row = k.ui.locator('.row', { hasText: 'ada@shop.test' });
  await row.hover();
  await row.getByRole('button', { name: 'Show the password' }).click();
  await row.getByText('second-pass-2').waitFor();
  await row.getByRole('button', { name: 'Edit the password' }).click();
  await k.ui.getByLabel('Username').fill('ada2@shop.test');
  await k.ui.getByRole('button', { name: 'Save', exact: true }).click();
  const changed = k.ui.locator('.row', { hasText: 'ada2@shop.test' });
  await changed.hover();
  const bin = changed.getByRole('button', { name: 'Delete the password' });
  await bin.click();
  await bin.click();
  await until(async () => (await k.call('passwords')).items.length === 1);
});

test('nothing readable reaches the disk, and nothing broke', async () => {
  await k.main(() => globalThis.yggBrowser.flush());
  const raw = fs.readFileSync(path.join(k.profile, 'yggdrasil', 'passwords.json'), 'utf8');
  for (const s of ['shop.test', 'ada', 'second-pass']) assert.ok(!raw.includes(s));
  assert.deepEqual(k.problems, []);
});
