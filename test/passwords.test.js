import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../src/main/store.js';
import { Vault, generatePassword, leaked } from '../src/main/vault.js';
import { parseCsv, parsePasswords, toPasswordsCsv } from '../src/shared/csv.js';

const chain = (on = true) => ({ available: async () => on, encrypt: async (s) => Buffer.from(s).toString('hex'), decrypt: async (s) => Buffer.from(s, 'hex').toString() });
const fresh = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ygg-vault-')), 'passwords.json');
const at = (file, keychain = chain()) => new Vault({ store: new Store(file, {}), keychain });

test('the vault survives a restart and leaks nothing on disk', async () => {
  const file = fresh();
  const v = at(file);
  assert.equal(await v.open(), 'open');
  v.put({ url: 'https://secret-site.test/login', user: 'ada', pass: 'hunter2hunter2' });
  v.store.flush();
  const raw = fs.readFileSync(file, 'utf8');
  for (const s of ['secret-site', 'ada', 'hunter2']) assert.ok(!raw.includes(s), s);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  const again = at(file);
  await Promise.all([again.open(), again.open()]);
  assert.equal(again.matches('https://secret-site.test')[0].pass, 'hunter2hunter2');
});

test('a master password replaces the keychain and is required', async () => {
  const file = fresh();
  const v = at(file);
  await v.open();
  v.put({ url: 'https://a.test', user: 'ada', pass: 'one' });
  const oldKey = Buffer.from(v.key);
  assert.equal(await v.setPassword('short'), 'short');
  assert.equal(await v.setPassword('correct horse'), 'ok');
  assert.notDeepEqual(v.key, oldKey, 'an old keychain copy must not open new data');
  assert.equal(v.store.data.wraps.os, undefined);
  const again = at(file);
  assert.equal(await again.open(), 'locked');
  assert.deepEqual(again.matches('https://a.test'), []);
  assert.equal(await again.unlock('wrong horse'), false);
  assert.equal(await again.setPassword('another one', 'wrong horse'), 'wrong');
  assert.equal(await again.setPassword('another one', 'correct horse'), 'ok');
  again.lock();
  assert.equal(await again.unlock('correct horse'), false);
  assert.equal(await again.unlock('another one'), true);
  assert.equal(again.list().length, 1);
  assert.equal(await again.removePassword('another one'), 'ok');
  again.store.flush();
  assert.equal(await at(file).open(), 'open');
});

test('without a keychain nothing is stored until there is a master password', async () => {
  const v = at(fresh(), chain(false));
  assert.equal(await v.open(), 'setup');
  assert.equal(v.put({ url: 'https://a.test', pass: 'x' }), false);
  assert.equal(await v.setPassword('correct horse'), 'ok');
  assert.equal(await v.open(), 'open');
  assert.equal(await v.removePassword('correct horse'), 'keychain');
});

test('a tampered vault is refused and left alone', async () => {
  const file = fresh();
  const v = at(file);
  await v.open();
  v.put({ url: 'https://a.test', pass: 'x' });
  v.store.flush();
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  raw.box.ct = `AAAA${raw.box.ct.slice(4)}`;
  fs.writeFileSync(file, JSON.stringify(raw));
  const bad = at(file);
  await assert.rejects(bad.open());
  assert.equal(bad.isOpen, false);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), raw);
});

test('accounts are only offered where they belong', async () => {
  const v = at(fresh());
  await v.open();
  v.put({ url: 'https://login.bank.test', user: 'a', pass: '1' });
  v.put({ url: 'https://ada.github.io', user: 'b', pass: '2' });
  const names = (o) => v.matches(o).map((i) => i.user).join();
  assert.equal(names('https://www.bank.test'), 'a', 'same site');
  assert.equal(names('http://login.bank.test'), '', 'never without encryption');
  assert.equal(names('https://bank.test.evil.test'), '');
  assert.equal(names('https://mallory.github.io'), '', 'shared hosting');
  assert.equal(names('null'), '', 'sandboxed frames');
  assert.equal(names('file:///etc'), '');
});

test('what saving would do', async () => {
  const v = at(fresh());
  await v.open();
  const o = 'https://a.test';
  assert.equal(v.verdict(o, 'ada', '1'), 'add');
  v.put({ url: o, user: 'ada', pass: '1' });
  assert.equal(v.verdict(o, 'ada', '1'), null);
  assert.equal(v.verdict(o, 'ada', '2'), 'update');
  assert.equal(v.verdict(o, '', '2'), 'update', 'change-password pages often omit the name');
  v.put({ url: o, user: '', pass: '2' });
  assert.deepEqual(v.data.items.map((i) => [i.user, i.pass]), [['ada', '2']]);
  assert.equal(v.verdict(o, 'bob', '3'), 'add');
  v.never(o);
  assert.equal(v.verdict(o, 'bob', '3'), null);
});

test('lists flag weak and reused passwords and never contain one', async () => {
  const v = at(fresh());
  await v.open();
  v.put({ url: 'https://a.test', user: 'x', pass: 'same-same-same' });
  v.put({ url: 'https://b.test', user: 'x', pass: 'same-same-same' });
  v.put({ url: 'https://c.test', user: 'x', pass: 'tiny' });
  assert.deepEqual(v.list().map((i) => [i.reused, i.weak]), [[true, false], [true, false], [false, true]]);
  assert.ok(!JSON.stringify(v.list()).includes('same-same'));
});

test('generated passwords', () => {
  const all = Array.from({ length: 200 }, () => generatePassword());
  assert.equal(new Set(all).size, 200);
  for (const p of all) assert.ok(p.length === 20 && /[a-z]/.test(p) && /[A-Z]/.test(p) && /\d/.test(p) && /[-_.!#*]/.test(p), p);
});

test('password CSV from other browsers', async () => {
  assert.deepEqual(parseCsv('a,"b ""q"", c"\r\n"x\ny",z'), [['a', 'b "q", c'], ['x\ny', 'z']]);
  const chrome = parsePasswords('name,url,username,password,note\na,https://a.test/login,ada,"p,1""",\n');
  assert.deepEqual(chrome, [{ url: 'https://a.test/login', user: 'ada', pass: 'p,1"' }]);
  assert.equal(parsePasswords('"url","username","password","httpRealm"\n"https://b.test","u","p",""')[0].user, 'u');
  assert.equal(parsePasswords('folder,favorite,type,name,login_uri,login_username,login_password\n,,login,x,"https://c.test,https://d.test",u,p')[0].url, 'https://c.test');
  assert.equal(parsePasswords('hello\nworld'), null);
  const v = at(fresh());
  await v.open();
  const rows = [...chrome, { url: 'android://xyz@com.app/', user: 'u', pass: 'p' }];
  assert.equal(v.import(rows), 1, 'apps are skipped');
  assert.equal(v.import(rows), 0, 'importing twice adds nothing');
  assert.equal(parsePasswords(toPasswordsCsv(v.data.items))[0].pass, 'p,1"', 'export round-trips');
});

test('the leak check sends five characters, and finds what has leaked', async () => {
  const asked = [];
  // "password" is 5BAA61E4C9B93F3F0682250B6CF8331B7EE68FD8. Padding adds lines seen 0 times.
  const fetch = async (url, { credentials }) => { asked.push(url); assert.equal(credentials, 'omit'); return new Response('1E4C9B93F3F0682250B6CF8331B7EE68FD8:9659365\r\n0018A45C4D1DEF81644B54AB7F969B88D65:0\r\n'); };
  const found = await leaked(['password', 'password', 'gJ8-kq2!vR'], fetch);
  assert.deepEqual([...found], [['password', 9659365]]);
  assert.equal(asked.length, 2, 'the same password is asked about once');
  assert.ok(asked.every((u) => /^https:\/\/api\.pwnedpasswords\.com\/range\/[0-9A-F]{5}$/.test(u)), asked.join());
  await assert.rejects(leaked(['x'], async () => new Response('', { status: 503 })), /503/);
});

test('a leaked password is flagged until it’s changed', async () => {
  const v = at(fresh());
  await v.open();
  v.put({ url: 'https://a.test', user: 'ada', pass: 'password' });
  v.data.items[0].leaks = 5;
  assert.equal(v.list()[0].leaked, true);
  v.put({ url: 'https://a.test', user: 'ada', pass: 'something-new' });
  assert.equal(v.list()[0].leaked, false);
});
