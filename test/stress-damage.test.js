// Files that are damaged, cut short, of the wrong shape or impossible to write. The browser must open every time, and lose nothing it still had.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { launch, until, wait } from './harness.js';

const FILES = ['settings', 'stats', 'sites', 'history', 'icons', 'session', 'saved', 'watch', 'stay', 'webapps', 'downloads', 'lists', 'passwords', 'never', 'translate', 'notes', 'sync', 'extensions', 'push', 'forms'];
const SHAPES = { null: 'null', number: '7', text: '"boo"', list: '[]', object: '{}', nulls: '[null,null]', junk: '{"a":', empty: '', zeros: '\0\0\0\0', deep: '{"spaces":null,"windows":[null],"bookmarks":null,"items":null,"list":{},"entries":[],"tabs":7,"days":null}' };
const profile = (put) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ygg-hurt-'));
  fs.mkdirSync(path.join(dir, 'yggdrasil'), { recursive: true });
  for (const f of FILES) fs.writeFileSync(path.join(dir, 'yggdrasil', `${f}.json`), put);
  return dir;
};

for (const [name, put] of Object.entries(SHAPES)) {
  test(`opens and works when every file is ${name}`, async () => {
    const k = await launch({ profile: profile(put) });
    try {
      for (const id of ['open.settings', 'open.history', 'open.bookmarks', 'open.downloads', 'open.updates', 'open.notes', 'open.passwords', 'tab.new']) { await k.call('command', id); await wait(60); }
      await k.call('addTask', 'Still here');
      await k.call('addBookmark', { text: 'example.test', title: 'One' });
      await until(async () => (await k.main(() => globalThis.yggBrowser.saved.data.bookmarks.length)) === 1, 'a bookmark');
      assert.deepEqual(k.problems, []);
    } finally { await k.close(); }
    assert.ok(!/TypeError|ReferenceError|Unhandled|Uncaught/.test(k.log()), k.log().slice(-1500));
  });
}

test('killed over and over while writing, it always opens with what was there', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ygg-kill-'));
  let had = 0;
  for (let i = 0; i < 6; i++) {
    const k = await launch({ profile: dir });
    const now = await k.main(() => globalThis.yggBrowser.saved.data.tasks.length);
    assert.ok(now >= had, `round ${i}: ${now} tasks, had ${had}`);
    for (let n = 0; n < 20; n++) await k.call('addTask', `Round ${i}, ${n}`);
    await wait(700); had = now + 20;
    for (let n = 0; n < 5; n++) await k.call('addTask', `Late ${i}, ${n}`);
    await wait(Math.random() * 600);
    const { pid } = await k.main(() => ({ pid: process.pid })); k.detach(); process.kill(pid, 'SIGKILL'); await k.exited;
  }
});

test('a file cut short is kept aside, and the rest is untouched', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ygg-cut-'));
  const file = path.join(dir, 'yggdrasil', 'saved.json');
  let k = await launch({ profile: dir });
  await k.call('addTask', 'Task'); await k.call('set', 'look.hue', 300); await wait(700);
  await k.close();
  fs.truncateSync(file, 20);
  k = await launch({ profile: dir });
  try { assert.equal(await k.main(() => globalThis.yggBrowser.settings.get('look.hue')), 300); assert.ok(fs.existsSync(`${file}.damaged`)); } finally { await k.close(); }
});

test('a disk that refuses to write is survived, and the words are written once it takes them', async () => {
  const k = await launch({});
  try {
    await k.main(() => { const f = process.getBuiltinModule('fs'); globalThis.real = f.writeFileSync; globalThis.realOpen = f.openSync; const no = () => { throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' }); }; f.writeFileSync = no; f.openSync = no; globalThis.uncaught = []; process.on('uncaughtException', (e) => globalThis.uncaught.push(e.message)); });
    await k.call('addTask', 'Kept through a full disk'); await wait(1500);
    assert.deepEqual(await k.main(() => globalThis.uncaught), []);
    await k.main(() => { const f = process.getBuiltinModule('fs'); f.writeFileSync = globalThis.real; f.openSync = globalThis.realOpen; });
    await until(() => fs.existsSync(path.join(k.profile, 'yggdrasil', 'saved.json')) && fs.readFileSync(path.join(k.profile, 'yggdrasil', 'saved.json'), 'utf8').includes('Kept through'), 'the words on disk', 20_000);
  } finally { await k.close(); }
});
