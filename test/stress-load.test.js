// A great deal of everything at once: tabs, windows, crashes, history, and pages that mean harm.
import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { launch, serve, SLOW, until, wait } from './harness.js';

let k; let net;
const hostile = {
  '/titles': '<title>a</title><script>let i=0;setInterval(()=>{document.title="t"+i++},0)</script>',
  '/push': '<title>push</title><script>let i=0;setInterval(()=>{for(let n=0;n<50;n++)history.pushState(0,"","?"+i++)},1)</script>',
  '/hash': '<title>hash</title><script>let i=0;setInterval(()=>{location.hash=i++},0)</script>',
  '/open': '<title>open</title><script>setInterval(()=>{for(let n=0;n<20;n++)window.open("/open")},5)</script>',
  '/alert': '<title>alert</title><script>onload=()=>setTimeout(()=>{for(;;)alert("again")},50)</script>',
  '/spin': '<title>spin</title><script>onload=()=>setTimeout(()=>{for(;;);},100)</script>',
  '/big': `<title>big</title><body><script>const f=document.createDocumentFragment();for(let i=0;i<300000;i++){const e=document.createElement('p');e.className='c'+i;e.textContent=i;f.append(e)}document.body.append(f)</script>`,
  '/ask': '<title>ask</title><script>setInterval(()=>{navigator.geolocation.getCurrentPosition(()=>{});Notification.requestPermission();navigator.mediaDevices?.getUserMedia({audio:true}).catch(()=>{})},5)</script>',
  '/files': '<title>files</title><script>let i=0;const t=setInterval(()=>{const a=document.createElement("a");a.href=URL.createObjectURL(new Blob(["x"]));a.download="f"+i+".txt";a.click();if(++i>150)clearInterval(t)},2)</script>',
  '/icons': '<title>icons</title><link rel="icon" href="/i"><script>let i=0;setInterval(()=>{document.querySelector("link").href="/i"+i++},1)</script>',
  '/long': { headers: { 'x-long': 'x'.repeat(8000) }, body: `<title>${'long '.repeat(40000)}</title>` },
  '/loop': { status: 302, headers: { location: '/loop' } },
  '/print': '<title>print</title><script>onload=()=>{for(let i=0;i<30;i++)setTimeout(()=>window.print?.(),i)}</script>',
  '/leave': '<title>leave</title><script>onbeforeunload=(e)=>{e.preventDefault();return "x"}</script>',
};
before(async () => {
  net = await serve({ ...Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`/p${i}`, `<title>P${i}</title><h1>Page ${i}</h1><div style="height:4000px">`])), ...hostile });
  k = await launch({ port: net.port, settings: { 'shields.https': false } });
  await k.main(({ dialog, webContents, app }) => {
    globalThis.bad = []; process.on('uncaughtException', (e) => globalThis.bad.push(e.stack)); process.on('unhandledRejection', (e) => globalThis.bad.push(`rejected: ${e?.stack ?? e}`));
    dialog.showMessageBoxSync = () => 0; dialog.showMessageBox = async () => ({ response: 0, checkboxChecked: true }); dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] }); dialog.showSaveDialog = async () => ({ canceled: true }); dialog.showErrorBox = (...a) => globalThis.bad.push(a.join());
    const quiet = (wc) => { wc.print = () => {}; }; webContents.getAllWebContents().forEach(quiet); app.on('web-contents-created', (_e, wc) => quiet(wc));
  });
});
after(async () => { await k?.close({ late: true }); await net?.close(); }); // A page here may have left one of the system's own windows open. It has to end all the same.
beforeEach(() => { k.problems.length = 0; });
const fine = async (what) => {
  assert.deepEqual(await k.main(() => globalThis.bad.splice(0)), [], what);
  assert.deepEqual(k.problems.filter((p) => !/ERR_ABORTED/.test(p)), [], what);
  const from = Date.now(); await k.call('boot'); const took = Date.now() - from; assert.ok(took < 1500 * SLOW, `${what}: the interface took ${took} ms to answer`);
};
const only = async () => { await k.main(() => { const w = globalThis.yggBrowser.lastWindow; w.closed.length = 0; for (const t of [...w.tabs]) if (t.id !== w.active) w.close(t.id); }); await k.call('command', 'tab.new'); await k.main(() => { const w = globalThis.yggBrowser.lastWindow; for (const t of [...w.tabs]) if (t.id !== w.active) w.close(t.id); }); };

test('150 tabs, jumped between quickly, put to sleep and closed', async () => {
  await k.main(() => { const w = globalThis.yggBrowser.lastWindow; for (let i = 0; i < 150; i++) w.open({ url: `http://a.test/p${i}`, background: true }); });
  const ids = (await k.state()).tabs.map((t) => t.id); assert.ok(ids.length >= 150);
  for (let i = 0; i < 60; i++) await k.call('activate', ids[(i * 37) % ids.length]);
  await until(async () => (await k.current()).title.startsWith('P'), 'a page after jumping'); await fine('jumping');
  await k.call('sleepOthers'); await wait(500); await fine('sleep');
  await only(); assert.equal((await k.state()).tabs.length, 1); await fine('closing');
  await until(async () => (await k.main(({ webContents }) => webContents.getAllWebContents().length)) < 8, 'their pages to be let go');
});

test('25 windows opened and closed at once', async () => {
  await k.main(async () => { const b = globalThis.yggBrowser; const one = b.lastWindow; const w = Array.from({ length: 25 }, (_, i) => b.newWindow({ isPrivate: i % 3 === 0 })); await new Promise((r) => { setTimeout(r, 300); }); for (const x of w) x.win.close(); one.win.focus(); b.lastWindow = one; });
  await until(async () => (await k.main(() => globalThis.yggBrowser.windows.size)) === 1, 'one window left'); await fine('windows');
});

test('windows closed before they were drawn', async () => {
  await k.main(async () => { const b = globalThis.yggBrowser; const one = b.lastWindow; for (let i = 0; i < 12; i++) { const w = b.newWindow(); w.win.close(); await new Promise((r) => { setTimeout(r, i * 12); }); } b.lastWindow = one; });
  await wait(4500); await fine('early close');
});

test('pages that crash, again and again', async () => {
  for (let i = 0; i < 8; i++) {
    await k.go(`http://a.test/p${i}`);
    // Ubuntu holds on to a crashed page until its crash report is written, which can take longer than any test should wait.
    await k.main((_e, end) => { const wc = globalThis.yggBrowser.lastWindow.current.view.webContents; if (end) process.kill(wc.getOSProcessId(), 'SIGKILL'); else wc.forcefullyCrashRenderer(); }, !!process.env.CI && process.platform === 'linux');
    await until(async () => (await k.current()).error?.kind === 'crashed', 'the crash to show').catch(async (err) => { throw new Error(`${err.message}, round ${i}: ${JSON.stringify(await k.current()).slice(0, 600)}`); });
    await k.call('command', 'page.reload');
    await until(async () => { const t = await k.current(); return !t.error && t.title === `P${i}`; }, 'the page back');
  }
  await fine('crashes');
});

for (const [path, what] of [['/titles', 'renames itself without end'], ['/push', 'floods its own history'], ['/hash', 'changes its address without end'], ['/open', 'opens windows without end'], ['/big', 'has 300,000 parts'], ['/ask', 'asks for everything without end'], ['/files', 'throws downloads'], ['/icons', 'changes its icon without end'], ['/long', 'has an endless name'], ['/loop', 'sends you round in circles'], ['/print', 'prints without end'], ['/alert', 'won’t stop its messages'], ['/spin', 'never answers']]) {
  test(`a page that ${what}`, async () => {
    await k.call('go', `http://a.test${path}`); await wait(2500);
    await fine(path);
    assert.ok((await k.state()).tabs.length < 30, `${(await k.state()).tabs.length} tabs`);
    await only(); await k.go('http://a.test/p1'); assert.equal((await k.current()).title, 'P1'); await fine(`after ${path}`);
  });
}
