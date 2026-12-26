import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openCrx, unzip } from '../src/main/crx.js';
import { abilities, compareVersions, missing, storeId, wantsMore } from '../src/shared/extensions.js';
import { makeCrx, makeZip, newKey } from './crx-maker.js';

const files = { 'manifest.json': '{"name":"x","version":"1"}', 'js/a.js': 'let a = 1;'.repeat(200) };
const out = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ygg-crx-')), 'x');

test('a signed package opens and unpacks', () => {
  const key = newKey();
  const { id, crx } = makeCrx(files, key);
  const got = openCrx(crx, id);
  assert.equal(got.id, id);
  assert.match(id, /^[a-p]{32}$/);
  const dir = out();
  unzip(got.zip, dir);
  assert.equal(fs.readFileSync(path.join(dir, 'js/a.js'), 'utf8'), files['js/a.js']);
});

test('tampered, mismatched and unsigned packages are refused', () => {
  const key = newKey();
  const { id, crx } = makeCrx(files, key);
  const flipped = Buffer.from(crx);
  flipped[flipped.length - 40] ^= 1;
  assert.throws(() => openCrx(flipped, id), /signature is wrong/);
  assert.throws(() => openCrx(crx, 'a'.repeat(32)), /different extension/);
  // Signed properly, but by someone else claiming this id.
  assert.throws(() => openCrx(makeCrx(files, newKey(), id).crx, id), /isn’t signed by its developer/);
  assert.throws(() => openCrx(makeCrx(files, null, id).crx, id), /isn’t signed by its developer/);
  assert.throws(() => openCrx(crx.subarray(0, 60), id));
  assert.throws(() => openCrx(Buffer.from('PK\x03\x04 plain zip archive'), id), /Not a Chrome/);
});

test('hostile archives can’t write outside their folder or swell', () => {
  for (const name of ['../up.txt', '/etc/x', 'a/../../b', 'c:\\x', 'a\\..\\b']) assert.throws(() => unzip(makeZip({ [name]: 'x' }), out()), /Unsafe/, name);
  assert.throws(() => unzip(makeZip({ a: 'x' }, { mode: 0o120777 }), out()), /link/);
  assert.throws(() => unzip(makeZip({ a: '0'.repeat(100_000) }, { size: 10 }), out()));
  assert.throws(() => unzip(makeZip({ a: 'x' }, { size: 2 ** 31 }), out()), /too large/);
  assert.throws(() => unzip(makeZip({ a: 'hello' }, { crc: 1 }), out()), /Damaged/);
  assert.throws(() => unzip(Buffer.alloc(30), out()), /Damaged/);
});

test('store links', () => {
  const id = 'eimadpbcbfnmbkopoojfekhnkhdbieeh';
  for (const s of [id, `https://chromewebstore.google.com/detail/dark-reader/${id}`, `https://chromewebstore.google.com/detail/dark-reader/${id}?hl=en`, `https://chromewebstore.google.com/detail/${id}`, `https://chrome.google.com/webstore/detail/x/${id}/reviews`]) assert.equal(storeId(s), id, s);
  for (const s of ['', 'dark reader', `https://evil.test/detail/x/${id}`, `https://chromewebstore.google.com.evil.test/detail/x/${id}`, 'https://chromewebstore.google.com/category/extensions']) assert.equal(storeId(s), null, s);
});

test('what an extension can do, in words', () => {
  assert.deepEqual(abilities({ host_permissions: ['<all_urls>'], permissions: ['storage', 'cookies'] }), ['read and change everything on every site you visit', 'read and change cookies']);
  assert.deepEqual(abilities({ content_scripts: [{ matches: ['https://*.a.com/*', 'https://b.org/x'] }] }), ['read and change everything on a.com, b.org']);
  assert.deepEqual(abilities({ permissions: ['*://*/*'] }), ['read and change everything on every site you visit']);
  assert.deepEqual(abilities({ permissions: ['storage'] }), []);
  assert.equal(wantsMore({ permissions: ['tabs'] }, { permissions: ['tabs', 'storage'] }), false);
  assert.equal(wantsMore({ permissions: ['tabs'] }, { permissions: ['tabs'], host_permissions: ['https://*/*'] }), true);
  assert.deepEqual(missing({ permissions: ['declarativeNetRequest', 'webRequestBlocking', 'tabs'] }), ['block or change requests']);
});

test('extension versions', () => {
  assert.ok(compareVersions('1.10', '1.9') > 0);
  assert.ok(compareVersions('2', '2.0.0.1') < 0);
  assert.equal(compareVersions('1.0', '1'), 0);
});
