// Other browsers' folders, laid out as they lay them out, for the import tests.
import { createCipheriv, pbkdf2Sync } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';

const FIXTURES = path.join(import.meta.dirname, 'fixtures');
const chromeTime = (iso) => String((Date.parse(iso) + 11_644_473_600_000) * 1000);
const seal = (word, rounds, text, tag) => {
  const c = createCipheriv('aes-128-cbc', pbkdf2Sync(word, 'saltysalt', rounds, 16, 'sha1'), Buffer.alloc(16, ' '));
  return Buffer.concat([Buffer.from(tag), c.update(text), c.final()]);
};

function chromium(dir, logins) {
  fs.mkdirSync(dir, { recursive: true });
  const link = (name, url) => ({ type: 'url', name, url, date_added: chromeTime('2025-05-06T00:00:00Z') });
  fs.writeFileSync(path.join(dir, 'Bookmarks'), JSON.stringify({ roots: {
    bookmark_bar: { type: 'folder', name: 'Bookmarks bar', children: [link('Example', 'https://example.org/'), link('Script', 'javascript:alert(1)'), { type: 'folder', name: 'Craft', children: [{ type: 'folder', name: 'Rope', children: [link('Knots', 'https://knots.example/')] }] }] },
    other: { type: 'folder', name: 'Other bookmarks', children: [link('Elsewhere', 'https://else.example/')] },
    sync_transaction_version: '1',
  } }));
  const h = new DatabaseSync(path.join(dir, 'History'));
  h.exec('CREATE TABLE urls(id INTEGER PRIMARY KEY, url LONGVARCHAR, title LONGVARCHAR, visit_count INTEGER, typed_count INTEGER, last_visit_time INTEGER, hidden INTEGER DEFAULT 0)');
  const add = h.prepare('INSERT INTO urls(url, title, visit_count, last_visit_time, hidden) VALUES (?, ?, ?, ?, ?)');
  add.run('https://example.org/', 'Example', 7, BigInt(chromeTime('2026-01-02T03:04:05Z')), 0);
  add.run('https://hidden.example/', '', 1, 1n, 1);
  add.run('chrome://settings/', '', 1, 1n, 0);
  h.close();
  const l = new DatabaseSync(path.join(dir, 'Login Data'));
  l.exec('CREATE TABLE logins(origin_url VARCHAR, username_value VARCHAR, password_value BLOB, blacklisted_by_user INTEGER)');
  for (const [url, box] of logins) l.prepare('INSERT INTO logins VALUES (?, ?, ?, 0)').run(url, 'astrid', box);
  l.prepare('INSERT INTO logins VALUES (?, ?, ?, 1)').run('https://never.example/', '', Buffer.alloc(0));
  l.close();
  const ext = (id, patch) => ({ [id.repeat(32)]: { from_webstore: true, path: `${id.repeat(32)}/1.0_0`, manifest: { name: 'Knot helper' }, ...patch } });
  fs.writeFileSync(path.join(dir, 'Preferences'), '{}');
  fs.writeFileSync(path.join(dir, 'Secure Preferences'), JSON.stringify({ extensions: { settings: { ...ext('a'), ...ext('b', { disable_reasons: [1] }), ...ext('c', { from_webstore: false }), ...ext('d', { was_installed_by_default: true }), ...ext('e', { manifest: { name: 'A theme', theme: {} } }) } } }));
}

function firefox(dir) {
  const profile = path.join(dir, 'Profiles/abc.default-release');
  fs.mkdirSync(profile, { recursive: true });
  fs.writeFileSync(path.join(dir, 'profiles.ini'), '[Install1]\nDefault=Profiles/abc.default-release\n\n[Profile1]\nName=default\nIsRelative=1\nPath=Profiles/gone.default\n\n[Profile0]\nName=default-release\nIsRelative=1\nPath=Profiles/abc.default-release\n\n[General]\nVersion=2\n');
  fs.cpSync(path.join(FIXTURES, 'firefox'), profile, { recursive: true });
  const p = new DatabaseSync(path.join(profile, 'places.sqlite'));
  p.exec(`CREATE TABLE moz_places(id INTEGER PRIMARY KEY, url LONGVARCHAR, title LONGVARCHAR, visit_count INTEGER, hidden INTEGER, last_visit_date INTEGER);
    CREATE TABLE moz_bookmarks(id INTEGER PRIMARY KEY, type INTEGER, fk INTEGER, parent INTEGER, position INTEGER, title LONGVARCHAR, dateAdded INTEGER, guid TEXT);
    INSERT INTO moz_places VALUES (1, 'https://bar.example/', 'Bar', 3, 0, 1767323045000000), (2, 'https://deep.example/', NULL, 0, 0, NULL), (3, 'place:sort=8', NULL, 0, 1, NULL);
    INSERT INTO moz_bookmarks VALUES (1, 2, NULL, 0, 0, '', 0, 'root________'), (2, 2, NULL, 1, 0, 'menu', 0, 'menu________'), (3, 2, NULL, 1, 1, 'toolbar', 0, 'toolbar_____'), (4, 2, NULL, 1, 2, 'tags', 0, 'tags________'),
      (5, 1, 1, 3, 0, 'Bar', 1767323045000000, 'b1'), (6, 2, NULL, 2, 0, 'Outer', 0, 'f1'), (7, 1, 2, 6, 0, 'Deep', 1767323045000000, 'b2'), (8, 2, NULL, 4, 0, 'atag', 0, 't1'), (9, 1, 1, 8, 0, NULL, 0, 'b3'), (10, 1, 3, 3, 1, 'Recent', 0, 'b4');`);
  p.close();
}

export function fakeHome(t, platform = 'linux') {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ygg-home-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const mac = platform === 'darwin';
  const root = path.join(home, mac ? 'Library/Application Support' : '.config');
  const chrome = path.join(root, mac ? 'Google/Chrome' : 'google-chrome');
  const logins = mac ? [['https://example.org/login', seal('mac word', 1003, 'mac one', 'v10')]]
    : [['https://example.org/login', seal('peanuts', 1, 'plain one', 'v10')], ['https://bank.example/', seal('from the keyring', 1, 'ring one ✨', 'v11')], ['https://lost.example/', Buffer.from('v20nothing we can open')], ['android://app/', Buffer.from('v10')]];
  chromium(path.join(chrome, 'Default'), logins);
  chromium(path.join(chrome, 'Profile 1'), []);
  fs.writeFileSync(path.join(chrome, 'Local State'), JSON.stringify({ profile: { info_cache: { Default: { name: 'Astrid' }, 'Profile 1': { name: 'Work' }, '../../escape': { name: 'No' } } } }));
  chromium(path.join(root, 'BraveSoftware/Brave-Browser/Default'), logins);
  chromium(path.join(root, mac ? 'com.operasoftware.Opera' : 'opera'), []);
  firefox(mac ? path.join(root, 'Firefox') : path.join(home, '.mozilla/firefox'));
  return home;
}

/** Leaves a database as a running browser does: open, with its newest rows only in the write-ahead log. */
export function lock(file, url) {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0');
  db.prepare('INSERT INTO urls(url, title, visit_count, last_visit_time) VALUES (?, ?, 1, 13400000000000000)').run(url, '');
  return db;
}

export function zipOf(files) {
  const parts = []; const dir = []; let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const [n, raw] = [Buffer.from(name), Buffer.from(text)];
    const packed = zlib.deflateRawSync(raw);
    const head = Buffer.alloc(30); head.writeUInt32LE(0x04034b50); head.writeUInt16LE(20, 4); head.writeUInt16LE(8, 8); head.writeUInt32LE(zlib.crc32(raw), 14); head.writeUInt32LE(packed.length, 18); head.writeUInt32LE(raw.length, 22); head.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50); head.copy(c, 6, 4, 30); c.writeUInt32LE(at, 42);
    parts.push(head, n, packed); dir.push(c, n); at += 30 + n.length + packed.length;
  }
  const index = Buffer.concat(dir);
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50); end.writeUInt16LE(Object.keys(files).length, 8); end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(index.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, index, end]);
}
