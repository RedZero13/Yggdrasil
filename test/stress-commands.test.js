// Every command and every call the interface can make, in any order, with anything as its arguments. Nothing may bring the browser down.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { launch, serve, until, wait } from './harness.js';

let k; let net; let seed = Number(process.env.SEED ?? 7);
const random = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const pick = (a) => a[Math.floor(random() * a.length)];
const NOT = new Set(['app.relaunch', 'app.quit', 'window.close', 'closeWindow', 'app.restart', 'installUpdate', 'app.update', 'open.profiles', 'openProfile', 'addProfile', 'restart', 'relaunch']);
before(async () => {
  net = await serve({ '/': '<title>Page</title><p>words and words</p><input><video></video>' });
  k = await launch({ port: net.port, settings: { 'shields.https': false } });
  await k.main(({ dialog, shell, Menu, app, webContents }) => {
    globalThis.bad = []; process.on('uncaughtException', (e) => globalThis.bad.push(e.stack)); process.on('unhandledRejection', (e) => globalThis.bad.push(`rejected: ${e?.stack ?? e}`));
    dialog.showMessageBoxSync = () => 0; dialog.showMessageBox = async () => ({ response: 0, checkboxChecked: true }); dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] }); dialog.showSaveDialog = async () => ({ canceled: true }); dialog.showErrorBox = (...a) => globalThis.bad.push(a.join());
    shell.openExternal = async () => {}; shell.openPath = async () => ''; shell.showItemInFolder = () => {};
    app.relaunch = () => {}; app.exit = () => { globalThis.bad.push('exit'); }; Menu.prototype.popup = () => {};
    const quiet = (wc) => { wc.print = () => {}; wc.openDevTools = () => {}; }; webContents.getAllWebContents().forEach(quiet); app.on('web-contents-created', (_e, wc) => quiet(wc));
  });
});
after(async () => { await k?.close(); await net?.close(); });
const bad = () => k.main(() => globalThis.bad.splice(0));
const alive = async () => { await k.main(() => { const b = globalThis.yggBrowser; if (!b.windows.size) b.newWindow(); for (const w of [...b.windows].slice(3)) w.win.close(); }); };

test('commands in any order', async () => {
  const ids = (await k.call('commands')).map((c) => c.id).filter((id) => !NOT.has(id));
  const trail = [];
  for (let i = 0; i < 700; i++) {
    const id = random() < 0.12 ? 'go' : pick(ids); trail.push(id);
    await k.main(async (_e, x) => { const b = globalThis.yggBrowser; const w = b.lastWindow; try { if (x === 'go') globalThis.yggApi.go(w, 'http://a.test/'); else await Promise.race([b.commands.run(x, w), new Promise((r) => { setTimeout(r, 300); })]); } catch (err) { globalThis.bad.push(`${x}: ${err.stack}`); } }, id);
    if (i % 20 === 19) { await alive(); const b = await bad(); assert.deepEqual(b, [], `after ${trail.slice(-20).join(' ')}`); }
  }
});

test('every call, with anything for arguments', async () => {
  const found = new Set();
  const names = await k.main(() => Object.keys(globalThis.yggApi ?? {}));
  assert.ok(names.length > 150, 'the calls');
  const things = [undefined, null, 0, -1, NaN, 1e12, '', 'x', '\u0000', '../..', 'http://a.test/', 'javascript:alert(1)', '9'.repeat(9000), [], {}, [null], [[]], { id: null }, { title: 7, text: {}, list: 'x' }, true];
  for (let i = 0; i < 4 * names.length; i++) {
    const name = names[i % names.length]; if (NOT.has(name)) continue;
    const args = Array.from({ length: 1 + Math.floor(random() * 3) }, () => pick(things));
    const out = await k.main(async (_e, a) => { const b = globalThis.yggBrowser; const args = a.args.map((v) => (v === '__u' ? undefined : v)); try { await Promise.race([globalThis.yggApi[a.name](b.lastWindow, ...args), new Promise((r) => { setTimeout(r, 200); })]); } catch (err) { return err.stack.split('\n').slice(0, 3).join(' | '); } return null; }, { name, args: args.map((v) => (v === undefined ? '__u' : v)) });
    if (out && /TypeError|ReferenceError|RangeError/.test(out)) found.add(`${name}: ${out}`);
    for (const b of await bad()) found.add(`${name}(${JSON.stringify(args).slice(0, 80)}) later: ${b.split('\n').slice(0, 3).join(' | ')}`);
    if (i % 25 === 0) await alive();
  }
  // Refusing nonsense with an error is fine. What it leaves behind has to be sound.
  for (const f of found) console.log(f.slice(0, 260));
  assert.deepEqual([...found].filter((f) => f.includes(' later: ')), []);
  await k.main(() => { globalThis.yggBrowser.newWindow(); }); await wait(1500);
  const s = await k.main(() => globalThis.yggBrowser.lastWindow.state()); assert.ok(s.tabs.length);
  await until(() => k.main(() => globalThis.yggBrowser.lastWindow.drawn), 'a new window that draws');
  const dir = k.profile; await k.close(); k = await launch({ port: net.port, profile: dir }); // And it opens again from what was kept.
  assert.ok((await k.state()).tabs.length); assert.deepEqual(k.problems, []);
});
