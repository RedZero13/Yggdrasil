import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCipheriv, pbkdf2Sync } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { findBrowsers, merge, readBrowser, readFile } from '../src/main/importer.js';
import { der } from '../src/main/logins.js';
import { History } from '../src/shared/history.js';
import { fakeHome, lock, zipOf } from './fake-browsers.js';

const FIXTURES = path.join(import.meta.dirname, 'fixtures');
const ALL = ['bookmarks', 'history', 'passwords', 'extensions'];
const find = (home, id, platform = 'linux') => findBrowsers(home, platform).find((x) => x.browser === id);

test('finds each browser and names profiles only when there’s a choice', (t) => {
  const home = fakeHome(t);
  assert.deepEqual(findBrowsers(home, 'linux').map((x) => [x.name, x.profile]), [['Google Chrome', 'Astrid'], ['Google Chrome', 'Work'], ['Brave', ''], ['Opera', ''], ['Firefox', '']]);
  assert.deepEqual(findBrowsers(fakeHome(t, 'darwin'), 'darwin').map((x) => x.browser), ['chrome', 'chrome', 'brave', 'opera', 'firefox']);
  assert.deepEqual(findBrowsers(fs.mkdtempSync(path.join(os.tmpdir(), 'ygg-empty-')), 'linux'), []);
});

test('reads Chrome: folders, history, passwords, extensions', async (t) => {
  const home = fakeHome(t);
  const got = await readBrowser(find(home, 'chrome'), ALL, { platform: 'linux', ask: async () => 'from the keyring' });
  assert.deepEqual(got.bookmarks.map((b) => [b.title, b.folder]), [['Example', ''], ['Knots', 'Craft / Rope'], ['Elsewhere', 'Other bookmarks']]);
  assert.equal(new Date(got.bookmarks[0].at).getUTCFullYear(), 2025);
  assert.deepEqual(got.history.map(({ url, n, at }) => [url, n, new Date(at).toISOString()]), [['https://example.org/', 7, '2026-01-02T03:04:05.000Z']]);
  assert.deepEqual(got.passwords, [{ url: 'https://example.org/login', user: 'astrid', pass: 'plain one' }, { url: 'https://bank.example/', user: 'astrid', pass: 'ring one ✨' }]);
  assert.deepEqual(got.problems, ['1 password couldn’t be read. Export them from Google Chrome and choose the file below.']);
  assert.deepEqual(got.extensions, [{ id: 'a'.repeat(32), name: 'Knot helper' }]);
});

test('on a Mac the key comes from the keychain, and saying no is respected', async (t) => {
  const home = fakeHome(t, 'darwin');
  const source = find(home, 'brave', 'darwin');
  const asked = [];
  const yes = await readBrowser(source, ['passwords'], { platform: 'darwin', ask: async (s) => { asked.push(s.keychain); return 'mac word'; } });
  assert.deepEqual([yes.passwords, asked], [[{ url: 'https://example.org/login', user: 'astrid', pass: 'mac one' }], ['Brave']]);
  const no = await readBrowser(source, ['passwords', 'bookmarks'], { platform: 'darwin', ask: async () => { throw new Error('denied'); } });
  assert.match(no.problems[0], /wasn’t allowed/);
  assert.equal(no.bookmarks.length, 3);
  assert.equal(no.passwords, undefined);
});

test('Windows passwords are left to the browser’s own export', async (t) => {
  const got = await readBrowser(find(fakeHome(t), 'chrome'), ['passwords'], { platform: 'win32', ask: () => assert.fail('must not ask') });
  assert.match(got.problems[0], /Export them/);
});

test('reads Firefox, whose key store was made by its own library', async (t) => {
  const got = await readBrowser(find(fakeHome(t), 'firefox'), ALL);
  assert.deepEqual(got.problems, []);
  assert.deepEqual(got.passwords, [{ url: 'https://fox.example', user: 'freya@example.org', pass: 'brísingamen ✨' }]);
  assert.deepEqual(got.bookmarks.map((b) => [b.title, b.folder]), [['Bar', ''], ['Deep', 'Bookmarks menu / Outer']]);
  assert.deepEqual(got.history.map((x) => [x.url, x.n]), [['https://bar.example/', 3]]);
});

test('Firefox with a primary password says so', async () => {
  const got = await readBrowser({ kind: 'firefox', name: 'Firefox', dir: path.join(FIXTURES, 'firefox-locked') }, ['passwords']);
  assert.match(got.problems[0], /primary password/);
});

test('a browser that’s open, with changes not yet written back, can be read and isn’t touched', async (t) => {
  const home = fakeHome(t);
  const source = find(home, 'chrome');
  const file = path.join(source.dir, 'History');
  const db = lock(file, 'https://justnow.example/');
  t.after(() => db.close());
  const before = fs.readFileSync(file);
  const got = await readBrowser(source, ['history']);
  assert.ok(got.history.some((x) => x.url === 'https://justnow.example/'));
  assert.deepEqual(fs.readFileSync(file), before);
  assert.deepEqual(fs.readdirSync(os.tmpdir()).filter((f) => f.startsWith('ygg-import-')), []); // No copy left behind.
});

test('damaged data is a message, not a crash', async (t) => {
  const { dir } = find(fakeHome(t), 'chrome');
  fs.writeFileSync(path.join(dir, 'History'), 'not a database');
  fs.writeFileSync(path.join(dir, 'Bookmarks'), '{');
  const got = await readBrowser({ kind: 'chromium', name: 'Chrome', dir }, ['bookmarks', 'history']);
  assert.deepEqual(got.bookmarks, []);
  assert.match(got.problems[0], /history couldn’t be read/);
  for (const bad of ['30', '3084ffffffff', '30803080308030803080', '02ff00']) assert.throws(() => der(Buffer.from(bad, 'hex')), /Damaged/);
});

test('reads Safari’s export and leaves its payment cards alone', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ygg-safari-'));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  const file = path.join(dir, 'Safari Export.zip');
  fs.writeFileSync(file, zipOf({
    'Bookmarks.html': '<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><p><DT><H3 FOLDED ID="com.apple.ReadingList">Reading List</H3><DL><p><DT><A HREF="https://read.example/">Later &amp; more</A></DL><p></DL><p>',
    'History.json': JSON.stringify({ metadata: { data_type: 'history' }, history: [{ url: 'https://www.apple.com/maps/', time_usec: 1722367302951310, title: 'Maps', visits_count: 4 }, { url: 'https://down.example/', time_usec: 1, visits_count: 1, latest_visit_was_load_failure: true }] }),
    'Passwords.csv': 'Title,URL,Username,Password,Notes,OTPAuth\nExample,https://example.org/,sam,"a,b",,\n',
    'PaymentCards.json': JSON.stringify({ metadata: { data_type: 'payment_cards' }, payment_cards: [{ card_number: '0000000000000000' }] }),
  }));
  const got = readFile(file);
  assert.deepEqual(got.bookmarks, [{ url: 'https://read.example/', title: 'Later & more', folder: 'Reading List' }]);
  assert.deepEqual(got.history, [{ url: 'https://www.apple.com/maps/', title: 'Maps', n: 4, at: 1722367302951.31 }]);
  assert.deepEqual(got.passwords, [{ url: 'https://example.org/', user: 'sam', pass: 'a,b' }]);
  assert.doesNotMatch(JSON.stringify(got), /0000000000/);
  assert.equal(merge([null, null]), null);
});

test('history from elsewhere never lowers what’s here', () => {
  const now = Date.now();
  const h = new History({ data: { 'https://a.example/': { t: 'Mine', n: 9, at: now - 5 } }, save() {} });
  assert.equal(h.absorb([{ url: 'https://a.example/', title: 'Theirs', n: 2, at: now - 9999 }, { url: 'https://b.example/', title: 'B', n: 1, at: now + 1e9 }, { url: 'file:///etc/passwd', n: 1, at: 1 }]), 1);
  assert.deepEqual(h.entries['https://a.example/'], { t: 'Mine', n: 9, at: now - 5 });
  assert.ok(h.entries['https://b.example/'].at <= Date.now());
  assert.equal(Object.keys(h.entries).length, 2);
});

test('the pieces the fake browsers are made of are the real ones', () => {
  // Chromium's published values for Linux without a keyring.
  assert.equal(pbkdf2Sync('peanuts', 'saltysalt', 1, 16, 'sha1').toString('hex'), 'fd621fe5a2b402539dfa147ca9272778');
  assert.ok(createCipheriv && DatabaseSync);
});

test('reads Arc’s spaces, from where it keeps them and from what it exports', async (t) => {
  const home = fakeHome(t, 'darwin');
  const root = path.join(home, 'Library/Application Support/Arc');
  fs.mkdirSync(path.join(root, 'User Data/Default'), { recursive: true });
  fs.writeFileSync(path.join(root, 'User Data/Default/Bookmarks'), JSON.stringify({ roots: { bookmark_bar: { type: 'folder', name: 'Bar', children: [{ type: 'url', name: 'Old', url: 'https://old.example/' }] } } }));
  const both = (...all) => all.flatMap((x) => [x.id, x]); // Ids and what they name take turns.
  const tab = (id, title, savedURL) => ({ id, title: null, childrenIds: [], data: { tab: { savedTitle: title, savedURL } } });
  fs.writeFileSync(path.join(root, 'StorableSidebar.json'), JSON.stringify({ sidebar: { containers: [{ global: {} }, {
    spaces: both({ id: 's', title: 'Film', containerIDs: ['unpinned', 'u', 'pinned', 'p'] }), topAppsContainerIDs: [{ default: true }, 'f'],
    items: both({ id: 'p', childrenIds: ['d', 'x', 'p'], data: { itemContainer: {} } }, { id: 'd', title: 'Scripts', childrenIds: ['a'], data: { list: {} } }, tab('a', 'Beat sheet', 'https://beats.example/'), tab('x', 'Odd', 'arc://settings'),
      { id: 'u', childrenIds: ['o', 'missing'], data: { itemContainer: {} } }, tab('o', 'Now showing', 'https://now.example/'), { id: 'f', childrenIds: ['m'] }, tab('m', 'Mail', 'https://mail.example/')) }] } }));
  const expected = [['Beat sheet', 'Film / Scripts'], ['Now showing', 'Film / Open tabs'], ['Mail', 'Arc favourites']];
  const got = await readBrowser(find(home, 'arc', 'darwin'), ['bookmarks']);
  assert.deepEqual(got.problems, []);
  assert.deepEqual(got.bookmarks.map((b) => [b.title, b.folder]), [['Old', ''], ...expected]);
  assert.deepEqual(readFile(path.join(root, 'StorableSidebar.json')).bookmarks.map((b) => [b.title, b.folder]), expected);
  const md = path.join(home, 'Arc Data Export.md');
  fs.writeFileSync(md, '# Film\n\n## Scripts\n- [Beat \\[1\\]](https://beats.example/a_(b))\n\n# Home\n* [Mail](https://mail.example/)\n[Bad](javascript:alert(1))\n');
  assert.deepEqual(readFile(md).bookmarks.map((b) => [b.title, b.url, b.folder]), [['Beat [1]', 'https://beats.example/a_(b)', 'Film / Scripts'], ['Mail', 'https://mail.example/', 'Home']]);
  for (const odd of [null, {}, { sidebar: { containers: [{ items: 'x', spaces: 3 }] } }, { sidebar: { containers: [{ items: [null, { id: 's' }], spaces: [{ id: 'q' }] }] } }]) { fs.writeFileSync(path.join(root, 'StorableSidebar.json'), JSON.stringify(odd)); assert.equal((await readBrowser(find(home, 'arc', 'darwin'), ['bookmarks'])).bookmarks.length, 1); }
});
