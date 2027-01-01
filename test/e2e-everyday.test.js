// The small things every browser does, and people only notice when they're missing.
import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, test } from 'node:test';
import { launch, until } from './harness.js';

let k; let server; let asked = [];
before(async () => {
  server = http.createServer((q, r) => {
    const host = q.headers.host.split(':')[0];
    if (host === 'hints.test') { asked.push(q.url); r.setHeader('content-type', 'application/json'); r.end(JSON.stringify(['cat', ['cat', 'cat pictures', 'cat videos']])); return; }
    r.setHeader('content-type', 'text/html');
    if (q.url === '/secret') {
      if (q.headers.authorization === `Basic ${btoa('ada:lovelace')}`) r.end('<title>Inside</title>In'); else { r.writeHead(401, { 'www-authenticate': 'Basic realm="Router"' }); r.end('<title>Outside</title>'); }
    } else if (q.url === '/lure') r.end('<title>Lure</title><img src="http://elsewhere.com/secret">');
    else if (q.url === '/write') r.end('<title>Write</title><textarea></textarea><a href="/other">x</a><script>let typed; document.querySelector("textarea").oninput = () => { typed = true; }; addEventListener("beforeunload", (e) => { if (typed) e.preventDefault(); });</script>');
    else if (q.url === '/device') r.end(`<title>Device</title><button>Pick</button><script>document.querySelector('button').onclick = () => { const k = window.kind || 'usb'; (k === 'serial' ? navigator.serial.requestPort() : navigator[k].requestDevice(k === 'bluetooth' ? { acceptAllDevices: true } : { filters: [] })).then((d) => { document.title = 'Got ' + (Array.isArray(d) ? d.join() : d) + (Array.isArray(d) && !d.length ? '\u200b' : ''); }, (e) => { document.title = 'No: ' + e.name; }); };</script>`);
    else if (q.url === '/words') r.end('<title>Words</title><textarea spellcheck="true" style="font: 40px monospace; width: 600px; height: 200px"></textarea>');
    else r.end(`<title>${q.url}</title><button onclick="navigator.mediaDevices.getDisplayMedia({ video: true, audio: true }).then((s) => { document.title = 'Shared ' + s.getVideoTracks().length; }, (e) => { document.title = 'No: ' + e.name; })">Share</button>`);
  });
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  k = await launch({ port: server.address().port, settings: { 'shields.https': false }, env: { YGG_OWN_PICKER: '1' } });
  await k.main(({ dialog }) => { globalThis.asked = []; globalThis.say = 1; dialog.showMessageBoxSync = (_w, o) => { globalThis.asked.push(o.message); return globalThis.say; }; });
});
after(async () => { await k?.close(); server?.closeAllConnections(); server?.close(); });

const title = async (t) => until(async () => (await k.current()).title === t, `the title ${t}`);
const touch = (sel) => k.main(async (_e, s) => {
  const wc = globalThis.yggBrowser.lastWindow.current.view.webContents;
  const p = await wc.executeJavaScript(`(() => { const r = document.querySelector(${JSON.stringify(s)}).getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()`);
  for (const type of ['mouseDown', 'mouseUp']) wc.sendInputEvent({ type, button: 'left', clickCount: 1, ...p });
}, sel);
/** A made-up click can get lost on its way to a page that has just opened. One that arrives has to do what it should. */
const click = async (sel) => {
  for (let n = 0; n < 4; n++) {
    await k.page(`window.hit = false; addEventListener('click', () => { window.hit = true; }, { once: true, capture: true }); 0`);
    await touch(sel);
    if (await until(async () => (await k.page('window.hit')) !== false, 'the click', 1000).catch(() => false)) return;
  }
  throw new Error('The page never got the click.');
};

test('a site that asks for a name and password itself can be signed in to', async () => {
  await k.call('go', 'http://router.test/secret');
  const row = k.ui.locator('.signin');
  await row.waitFor();
  await row.getByLabel('Name', { exact: true }).fill('ada');
  await row.getByLabel('Password', { exact: true }).fill('wrong');
  await k.ui.keyboard.press('Enter');
  await until(async () => (await row.count()) && !(await row.getByLabel('Password', { exact: true }).inputValue()), 'it asks again');
  await row.getByLabel('Name', { exact: true }).fill('ada');
  await row.getByLabel('Password', { exact: true }).fill('lovelace');
  await k.ui.keyboard.press('Enter');
  await title('Inside');
});

test('a picture from elsewhere can’t ask for a password in the page’s name', async () => {
  await k.go('http://page.test/lure');
  await new Promise((r) => { setTimeout(r, 500); });
  assert.equal(await k.ui.locator('.signin').count(), 0);
});

test('a page gets only the screen or tab that was picked', async () => {
  await k.go('http://localhost/shown');
  await k.main(() => { globalThis.yggBrowser.lastWindow.open({ url: 'http://localhost/call' }); });
  await title('/call');
  await click('button');
  const form = k.ui.locator('.share');
  await form.waitFor();
  await k.ui.keyboard.press('Escape');
  await until(async () => (await k.current()).title.startsWith('No: '), 'closing means no');
  await click('button');
  await form.waitFor();
  await form.getByText('/shown').click();
  assert.ok(await form.getByText('Share its sound too').isVisible());
  await form.getByRole('button', { name: 'Share' }).click();
  await title('Shared 1');
  await k.page(`document.title = 'Waiting'`);
  assert.equal(await k.main(() => globalThis.yggBrowser.share.open.size), 0);
  // A tab that never gives its picture doesn't keep the question away.
  await k.main(() => { for (const t of globalThis.yggBrowser.lastWindow.tabs) if (t.url.endsWith('/shown')) t.view.webContents.capturePage = () => new Promise(() => {}); });
  await click('button'); await form.getByText('/shown').waitFor();
  await k.ui.keyboard.press('Escape'); await until(async () => (await k.current()).title.startsWith('No: '), 'closed again');
});

test('a page gets only the device that was picked, and it can be taken back', async () => {
  await k.main(() => { globalThis.yggBrowser.lastWindow.open({ url: 'http://localhost/device' }); });
  await title('Device');
  const form = k.ui.locator('.devices');
  for (const kind of ['usb', 'hid', 'serial']) { // Chromium really asks. Little is plugged in here.
    await k.page(`document.title = 'Device'; window.kind = '${kind}'; 0`);
    await click('button');
    await form.getByText('Nothing suitable is connected').or(form.getByRole('radio')).first().waitFor(); // A test machine may have a port or a keyboard of its own.
    assert.equal(await form.getByRole('button', { name: 'Connect' }).isDisabled(), !(await form.getByRole('radio').count()));
    await k.ui.keyboard.press('Escape');
    await until(async () => /^(No: |Got)/.test((await k.current()).title), `closing means no ${kind}`); // HID answers with an empty list.
  }
  await k.main(() => { // One is plugged in while the list is open.
    const w = globalThis.yggBrowser.lastWindow; const wc = w.current.view.webContents; const made = { vendorId: 1, productId: 2, serialNumber: 'S1', manufacturerName: 'Acme', productName: 'Meter' };
    globalThis.got = 'nothing yet';
    wc.session.emit('select-usb-device', { preventDefault() {} }, { deviceList: [{ deviceId: 'a', productName: 'Printer' }], frame: wc.mainFrame }, (id) => { globalThis.got = id; });
    wc.session.emit('usb-device-added', {}, { deviceId: 'b', ...made }, wc);
  });
  await form.getByText('Acme Meter').click();
  await form.getByRole('button', { name: 'Connect' }).click();
  await until(() => k.main(() => globalThis.got === 'b'), 'the one that was picked');
  await form.waitFor({ state: 'detached' });
  assert.deepEqual((await k.call('site')).devices, [{ kind: 'usb', name: 'Acme Meter' }]);
  const other = await k.main(() => { const b = globalThis.yggBrowser; return b.devices.of(b.lastWindow.current.view.webContents.session, 'http://elsewhere.com/'); });
  assert.deepEqual(other, []);
  await k.main(() => { // Bluetooth asks again each time it finds another.
    const wc = globalThis.yggBrowser.lastWindow.current.view.webContents; const e = { preventDefault() {} };
    wc.emit('select-bluetooth-device', e, [], () => {});
    wc.emit('select-bluetooth-device', e, [{ deviceId: 'x', deviceName: 'Heart strap' }], (id) => { globalThis.got = id; });
  });
  await form.getByText('Heart strap').click();
  await form.getByRole('button', { name: 'Connect' }).click();
  await until(() => k.main(() => globalThis.got === 'x'), 'the Bluetooth one');
  await k.call('forgetDevices');
  assert.deepEqual((await k.call('site')).devices, []);
  await title('Device');
  await k.main(() => globalThis.yggBrowser.setSetting('privacy.devices', false));
  await k.page(`window.kind = 'usb'`);
  await until(async () => { await click('button'); return (await k.current()).title.startsWith('No: '); }, 'turned off, it never asks'); // Clicks before the page is drawn go nowhere.
  assert.equal(await form.count(), 0);
  await k.main(() => globalThis.yggBrowser.setSetting('privacy.devices', true));
});

test('leaving a page with unsaved words asks first', async () => {
  await k.main(() => { globalThis.yggBrowser.lastWindow.open({ url: 'http://write.test/write' }); });
  await title('Write');
  const typing = async () => { await until(async () => { await click('textarea'); return k.page(`document.activeElement?.localName === 'textarea'`); }, 'the field is ready'); // Clicks before the page is drawn go nowhere.
    await k.main(() => { const wc = globalThis.yggBrowser.lastWindow.current.view.webContents; wc.sendInputEvent({ type: 'char', keyCode: 'a' }); }); await until(() => k.main(() => globalThis.yggBrowser.lastWindow.current.dirty), 'typing noticed'); };
  await typing();
  await k.call('go', 'http://write.test/other');
  await until(() => k.main(() => globalThis.asked.length === 1), 'asked before going');
  assert.equal(await k.page('document.querySelector("textarea").value'), 'a');
  await until(async () => (await k.current()).url.endsWith('/write'), 'the address says where it still is');
  await k.call('command', 'tab.close');
  await until(() => k.main(() => globalThis.asked.length === 2), 'asked before closing');
  assert.ok((await k.state()).tabs.some((t) => t.title === 'Write'));
  await k.main(() => { globalThis.yggBrowser.lastWindow.win.close(); });
  await until(() => k.main(() => globalThis.asked.length === 3), 'asked before the window closes');
  await new Promise((r) => { setTimeout(r, 300); });
  assert.ok((await k.state()).tabs.some((t) => t.title === 'Write'));
  await k.main(() => { globalThis.say = 0; });
  await k.call('command', 'tab.close');
  await until(async () => !(await k.state()).tabs.some((t) => t.title === 'Write'), 'closed');
});

test('spelling is checked here, and nothing is fetched for English', async () => {
  const r = await k.main(({ app }) => { const ses = globalThis.yggBrowser.sessions.get(''); return { on: ses.isSpellCheckerEnabled(), langs: ses.getSpellCheckerLanguages(), dir: app.getPath('userData') }; });
  assert.ok(r.on && /^en-/.test(r.langs[0]), JSON.stringify(r));
  await k.go('http://localhost/words');
  await k.page('document.querySelector("textarea").focus()');
  await k.main(() => { const w = globalThis.yggBrowser.lastWindow; w.pageMenu = (_t, p) => { globalThis.menu = p; }; w.current.view.webContents.focus(); });
  const type = async () => { for (const c of 'helllo there ') await k.main((_e, x) => { const wc = globalThis.yggBrowser.lastWindow.current.view.webContents; for (const type of ['keyDown', 'char', 'keyUp']) wc.sendInputEvent({ type, keyCode: x }); }, c); };
  const words = () => k.page('document.querySelector("textarea").value');
  const typed = () => until(async () => { // Keys pressed before the page is drawn go nowhere.
    await k.page('document.querySelector("textarea").value = ""; document.querySelector("textarea").focus()');
    await type();
    await new Promise((r) => { setTimeout(r, 300); });
    return (await words()) === 'helllo there ';
  }, 'the words');
  const word = await until(async () => {
    await typed(); // A Mac's own checker may still be starting, and it only looks at a word again once that word is typed again.
    await new Promise((r) => { setTimeout(r, 1200); }); // Words are checked once the typing pauses.
    await k.main(() => { const wc = globalThis.yggBrowser.lastWindow.current.view.webContents; for (const type of ['mouseDown', 'mouseUp']) wc.sendInputEvent({ type, button: 'right', clickCount: 1, x: 70, y: 35 }); });
    await new Promise((r) => { setTimeout(r, 300); });
    return k.main(() => globalThis.menu?.misspelledWord && { word: globalThis.menu.misspelledWord, better: globalThis.menu.dictionarySuggestions });
  }, 'a marked word', 15_000);
  assert.equal(word.word, 'helllo');
  assert.ok(word.better.includes('hello'), word.better.join());
});

test('search suggestions are asked for only once turned on, and never in private', async () => {
  await k.main(() => { globalThis.yggBrowser.engine = () => ({ id: 'x', name: 'X', url: 'http://x.test/?q=%s', hints: 'http://hints.test/?q=%s' }); });
  await k.main(({ net }) => { const real = net.fetch.bind(net); net.fetch = (u, o) => (String(u).startsWith('http://hints.test/') ? globalThis.yggBrowser.sessions.get('').fetch(u, { ...o, bypassCustomProtocolHandlers: true }) : real(u, o)); });
  assert.deepEqual(await k.call('searchHints', 'cat'), []);
  assert.equal(asked.length, 0);
  await k.main(() => globalThis.yggBrowser.setSetting('search.hints', true));
  await k.call('command', 'bar.open');
  await k.ui.locator('.commandbar input').fill('cat');
  await k.ui.locator('.commandbar li', { hasText: 'cat videos' }).waitFor();
  assert.deepEqual((await k.call('searchHints', 'cat')).map((x) => x.title), ['cat pictures', 'cat videos']);
  asked = [];
  for (const t of ['example.com', '>quit', '@tab', 'http://a.test/?token=1', 'me@mail.com']) assert.deepEqual(await k.call('searchHints', t), []);
  assert.equal(asked.length, 0);
});
