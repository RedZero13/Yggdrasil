// Quitting always ends, and never over someone's unsaved words.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { launch, serve, until, wait } from './harness.js';

test('a window that won’t close doesn’t keep it running, and what was made is kept', async () => {
  const k = await launch({});
  await k.main(() => { const b = globalThis.yggBrowser; b.stores.saved.data.note = 'written just before'; b.stores.saved.save(); b.lastWindow.win.on('close', (e) => e.preventDefault()); });
  await k.close({ late: true });
  assert.match(fs.readFileSync(path.join(k.profile, 'yggdrasil', 'saved.json'), 'utf8'), /written just before/);
});
test('a part that never finishes doesn’t either', async () => {
  const k = await launch({});
  await k.main(() => { globalThis.yggBrowser.cast.close = () => new Promise(() => {}); });
  const from = Date.now(); await k.close({ late: true }); assert.ok(Date.now() - from > 5000, 'it was given time');
});
test('staying with unsaved words calls quitting off', async () => {
  const net = await serve({ '/w': '<title>W</title><textarea></textarea><script>onbeforeunload = (e) => { e.preventDefault(); return "x"; }</script>' });
  const k = await launch({ port: net.port, settings: { 'shields.https': false } });
  await k.go('http://a.test/w');
  await k.main(({ dialog }) => { globalThis.asked = 0; dialog.showMessageBoxSync = () => { globalThis.asked++; return 1; }; const w = globalThis.yggBrowser.lastWindow; w.current.dirty = true; });
  await k.page('document.querySelector("textarea").focus(); document.querySelector("textarea").value = "mine"; 0');
  await k.main(() => { setTimeout(() => globalThis.yggBrowser.quit(), 20); });
  await until(() => k.main(() => globalThis.asked > 0), 'the question');
  await wait(8000);
  assert.equal(await k.page('document.querySelector("textarea").value'), 'mine');
  assert.equal(await k.main(() => globalThis.yggBrowser.quitting), false);
  await k.close(); await net.close();
});
