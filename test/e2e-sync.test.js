import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launch, serve, until } from './harness.js';
import { keysFrom, unseal } from '../src/shared/sync.js';

// Two copies of the browser, standing in for two computers.
let a; let b; let net; const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ygg-syncdir-'));
before(async () => {
  net = await serve({ '/': '<title>Tide tables</title>tides' });
  const env = { YGG_KEYCHAIN: 'off' };
  [a, b] = await Promise.all([launch({ port: net.port, env }), launch({ port: net.port, env })]);
});
after(async () => { await Promise.all([a?.close(), b?.close()]); await net?.close(); fs.rmSync(dir, { recursive: true, force: true }); });

const saved = (k) => k.main(() => structuredClone(globalThis.yggBrowser.saved.data));
const marks = async (k) => (await saved(k)).bookmarks.map((x) => x.url).sort();
const both = async () => { await a.call('syncNow'); await b.call('syncNow'); await a.call('syncNow'); };

test('set up on one computer, join from the other, and both have everything', async () => {
  await a.call('addBookmark', { text: 'https://one.example/' });
  await b.call('addBookmark', { text: 'https://two.example/' });
  await a.call('note', 'from the first');
  await b.call('note', 'from the second');
  await a.call('command', 'open.sync');
  await a.ui.getByRole('button', { name: 'Start syncing' }).click();
  await a.ui.getByRole('img', { name: /QR code/ }).waitFor();
  const { link, code, at } = await a.call('syncInvite');
  assert.ok(link.startsWith('yggsync:') && at.length, 'other devices can find it');
  assert.equal(await a.ui.locator('.code').innerText(), code);
  await b.call('command', 'open.sync');
  await b.ui.getByRole('button', { name: 'Join another device' }).click();
  await b.ui.getByLabel('Code from the other device').fill(link);
  await b.ui.getByRole('button', { name: 'Join', exact: true }).click();
  await b.ui.getByRole('button', { name: 'Sync now' }).waitFor();
  await both();
  for (const k of [a, b]) assert.deepEqual(await marks(k), ['https://one.example/', 'https://two.example/']);
  const note = (await saved(a)).note;
  assert.ok(note.includes('from the first') && note.includes('from the second'));
  assert.equal((await saved(b)).note, note);
});

test('edits and deletions travel, and settle', async () => {
  await b.main(() => { const x = globalThis.yggBrowser.bookmarks.find((y) => y.url === 'https://one.example/'); x.title = 'Renamed'; x.home = true; globalThis.yggBrowser.savedChanged(); });
  await a.main(() => { const s = globalThis.yggBrowser.saved.data; s.bookmarks = s.bookmarks.filter((x) => x.url !== 'https://two.example/'); });
  await a.call('addTask', 'Mend the net');
  await b.call('set', 'look.hue', 300);
  await b.call('set', 'shields.enabled', false);
  await b.call('syncNow'); await both();
  assert.deepEqual(await marks(b), ['https://one.example/']);
  const x = (await saved(a)).bookmarks[0];
  assert.deepEqual([x.title, x.home], ['Renamed', true]);
  assert.equal((await saved(b)).tasks[0].text, 'Mend the net');
  assert.equal((await a.call('boot')).settings['look.hue'], 300);
  assert.equal((await a.call('boot')).settings['shields.enabled'], true, 'one device can’t lower another’s shields');
  const file = () => a.main(() => globalThis.yggBrowser.sync.place.get().then((r) => r.tag));
  const before = await file();
  await both(); await both();
  assert.equal(await file(), before, 'nothing is sent when nothing changed');
});

test('notes go along once they’re asked to, sealed, and what both wrote is kept', async () => {
  const list = async (k) => (await k.call('notes', '')).items;
  for (const k of [a, b]) assert.equal(await k.call('setNotesPassword', 'tide and time'), 'ok');
  const id = await a.call('saveNote', { kind: 'note', title: 'Harbour', text: 'north wall' });
  await a.call('saveNote', { kind: 'memo', title: 'Front door', text: '4471#' });
  await both();
  assert.deepEqual(await list(b), [], 'off until someone turns it on');
  for (const k of [a, b]) { await k.main(() => { globalThis.yggBrowser.sync.safe = true; }); await k.call('set', 'sync.notes', true); } // As with a keychain.
  await both();
  assert.deepEqual((await list(b)).map((n) => n.title).sort(), ['Front door', 'Harbour']);
  await a.call('saveNote', { id, kind: 'note', title: 'Harbour', text: 'north wall\nlong tape' });
  await b.call('saveNote', { id, kind: 'note', title: 'Harbour', text: 'north wall\nask Ines' });
  await both(); await both();
  for (const k of [a, b]) assert.match((await k.call('readNote', id)).text, /(?=[\s\S]*long tape)(?=[\s\S]*ask Ines)/);
  await b.call('lockNotes');
  await b.call('syncNow'); await both();
  assert.equal((await list(a)).length, 2, 'locked isn’t the same as empty');
  assert.equal(await b.call('unlockNotes', 'tide and time'), true);
  await a.call('removeNote', id); await a.call('eraseNotes', id); await both();
  assert.deepEqual((await list(b)).map((n) => n.title), ['Front door']);
  for (const f of fs.readdirSync(dir)) assert.doesNotMatch(fs.readFileSync(path.join(dir, f), 'latin1'), /Harbour|4471/);
  for (const k of [a, b]) await k.main(() => { globalThis.yggBrowser.sync.safe = false; });
});

test('open tabs show on the other computer', async () => {
  await a.go('http://tides.test/');
  await a.call('nameDevice', 'Harbour');
  await both();
  await b.call('command', 'open.devices');
  await b.ui.getByRole('heading', { name: /^Harbour/ }).waitFor();
  await b.ui.getByRole('button', { name: /Tide tables/ }).click();
  await until(async () => (await b.current()).title === 'Tide tables', 'the tab');
});

test('history and passwords stay put unless asked for', async () => {
  assert.ok(await a.main(() => Object.keys(globalThis.yggBrowser.history.entries).length));
  await b.main(() => { globalThis.yggBrowser.history.store.data = {}; });
  await both();
  assert.equal(await b.main(() => Object.keys(globalThis.yggBrowser.history.entries).length), 0);
  await a.call('set', 'sync.history', true); await b.call('set', 'sync.history', true);
  await both(); await both();
  assert.deepEqual(await b.main(() => Object.values(globalThis.yggBrowser.history.entries).map((e) => e.t)), ['Tide tables']);
  await b.main(() => { const h = globalThis.yggBrowser.history; h.store.data = {}; h.store.save(); });
  await b.call('syncNow'); await both();
  assert.equal(await a.main(() => Object.keys(globalThis.yggBrowser.history.entries).length), 0, 'cleared here, cleared there');
  // This computer has no keychain, so passwords aren't shared even when switched on.
  await a.call('set', 'sync.passwords', true); await a.call('setMaster', 'correct horse');
  await a.call('savePassword', { url: 'https://bank.test', user: 'ada', pass: 'hunter22hunter22' });
  await both();
  const kept = path.join(a.profile, 'yggdrasil/sync/kept');
  const { lock } = await keysFrom((await a.call('syncInvite')).code);
  const { items } = await unseal(lock, new Uint8Array(fs.readFileSync(path.join(kept, fs.readdirSync(kept).find((f) => f.endsWith('.sync'))))));
  assert.ok(!Object.keys(items).some((x) => x.startsWith('login:')) && Object.keys(items).some((x) => x.startsWith('mark:')));
});

test('with a keychain, passwords are shared sealed, and never written in the clear', async () => {
  for (const k of [a, b]) {
    if (!await k.main(() => globalThis.yggBrowser.passwords.vault.isOpen)) await k.call('setMaster', 'correct horse');
    await k.call('set', 'sync.passwords', true);
    await k.main(() => { globalThis.yggBrowser.sync.safe = true; });
  }
  await both(); await both();
  assert.equal(await b.main(() => globalThis.yggBrowser.passwords.vault.list().map((i) => i.user).join()), 'ada');
  await b.call('savePassword', { url: 'https://bank.test', user: 'ada', pass: 'changed-elsewhere-1' });
  await b.call('syncNow'); await both();
  assert.equal(await a.main(() => globalThis.yggBrowser.passwords.vault.data.items[0].pass), 'changed-elsewhere-1');
  for (const k of [a, b]) {
    await k.main(() => { for (const s of Object.values(globalThis.yggBrowser.stores)) s.flush(); });
    const all = fs.readdirSync(path.join(k.profile, 'yggdrasil'), { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => fs.readFileSync(path.join(f.parentPath, f.name), 'latin1')).join('\n');
    assert.doesNotMatch(all, /hunter22|changed-elsewhere/);
  }
});

test('turning it off everywhere stops the other one, and nothing is lost', async () => {
  await a.call('command', 'open.sync');
  assert.equal(await a.call('stopSync', true), '');
  // This one kept the file, so the other finds nobody home until it comes back.
  await b.call('syncNow');
  assert.match((await b.call('sync')).problem, /can’t be reached/);
  await b.call('stopSync', false);
  assert.deepEqual(await marks(b), ['https://one.example/']);
});

test('a shared folder works too, even after a cloud service keeps two copies', async () => {
  assert.equal(await a.call('startSync', { kind: 'folder', dir }), '');
  const { code, link } = await a.call('syncInvite');
  assert.equal(link, '');
  assert.match(await b.call('startSync', { kind: 'folder', dir, join: code.replace(/.$/, (c) => (c === '7' ? '8' : '7')) }), /isn’t complete/);
  assert.match(await b.call('startSync', { kind: 'folder', dir: os.tmpdir(), join: code }), /Nothing is there yet/);
  assert.equal(await b.call('startSync', { kind: 'folder', dir, join: code }), '');
  const [f] = fs.readdirSync(dir);
  fs.copyFileSync(path.join(dir, f), path.join(dir, f.replace('.sync', ' (conflicted copy).sync')));
  await a.call('addBookmark', { text: 'https://three.example/' });
  await a.call('syncNow'); await both();
  assert.deepEqual(fs.readdirSync(dir), [f]);
  assert.deepEqual(await marks(b), ['https://one.example/', 'https://three.example/']);
  assert.equal(await a.call('stopSync', true), '');
  await b.call('syncNow');
  assert.equal((await b.call('sync')).on, false);
  assert.match((await b.call('sync')).problem, /turned off from another device/);
  assert.deepEqual(await marks(b), ['https://one.example/', 'https://three.example/']);
});

test('a server of one’s own', async () => {
  const server = spawn(process.execPath, [path.join(import.meta.dirname, '../server/sync.mjs'), path.join(dir, 'server'), '0'], { stdio: ['ignore', 'pipe', 'inherit'] });
  try {
    const [line] = await once(server.stdout, 'data');
    const url = /http:\S+/.exec(String(line))[0];
    assert.match(await a.call('startSync', { kind: 'web', url: 'http://far.example.com/' }), /needs https/);
    assert.equal(await a.call('startSync', { kind: 'web', url }), '');
    assert.equal(await b.call('startSync', { join: (await a.call('syncInvite')).link }), '');
    await b.call('addBookmark', { text: 'https://four.example/' });
    await b.call('syncNow'); await both();
    assert.ok((await marks(a)).includes('https://four.example/'));
  } finally { server.kill(); }
});

test('nothing went wrong along the way', () => { assert.deepEqual(a.problems, []); assert.deepEqual(b.problems, []); });
