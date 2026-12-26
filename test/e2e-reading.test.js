import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { launch, serve, until, wait } from './harness.js';
import { plan, HEAVY, savesItself } from '../src/main/memory.js';

const long = `<!doctype html><html lang="en"><title>The long tide</title><article><h1>The long tide</h1>${Array.from({ length: 12 }, (_, s) => `<h2>Part ${s + 1}</h2>${Array.from({ length: 8 }, (_, i) => `<p>Paragraph ${s + 1}.${i + 1} says that the sea came in slowly, and that nobody on the shore had thought to move the boats. <a href="/x">A link</a> sat in the middle of it, and the story went on for a while after that.</p>`).join('')}`).join('')}</article>`;
const sheet = `<!doctype html><title>Sheet</title><div id="v"></div><script>
window.churn=async()=>{for(let k=0;k<45;k++){const t=document.createElement('table');for(let r=0;r<120;r++){const tr=t.insertRow();for(let c=0;c<30;c++)tr.insertCell().textContent='r'+k+r+c}
document.getElementById('v').replaceChildren(t);const c=document.createElement('canvas');c.width=1600;c.height=1000;c.getContext('2d').fillRect(0,0,1600,1000);t.offsetHeight;await new Promise(r=>setTimeout(r,5))}return 1};window.kept={cells:[1,2,3]}</script>`;
let web, k;
before(async () => { web = await serve({ '/long': long, '/sheet': sheet, '/short': '<title>Hi</title><p>Hi' }); k = await launch({ port: web.port, settings: { 'shields.https': false } }); });
after(async () => { await k?.close(); await web?.close(); });
const read = (code) => k.main((_e, c) => globalThis.yggBrowser.lastWindow.current.view.webContents.executeJavaScriptInIsolatedWorld(998, [{ code: c }]), code);

test('reading mode opens with controls, contents and settings that apply at once', async () => {
  await k.go('http://news.test/long');
  await k.call('command', 'page.reader');
  await until(async () => (await k.current()).reader);
  await until(() => k.ui.locator('.reading').isVisible(), 'controls');
  await until(async () => (await k.ui.locator('.reading option', { hasText: 'Part 12' }).count()) === 1, 'contents');
  await k.ui.locator('[data-key="reader.theme"]').selectOption('sepia');
  await until(async () => (await read('getComputedStyle(document.body).backgroundColor')) === 'rgb(244, 234, 213)', 'sepia');
  await k.ui.getByRole('button', { name: 'Larger text' }).click();
  await until(async () => (await read('getComputedStyle(document.body).fontSize')) === '21px', 'size');
  await k.ui.locator('.reading label', { hasText: 'Contents' }).locator('select').selectOption({ label: 'Part 9' });
  await until(() => read('scrollY > 500 && document.activeElement.textContent === "Part 9"'), 'jump');
});

test('the sentence being read is marked in the text', async () => {
  await k.call('readerDo', 'spoken', 'Paragraph 3.2 says that the sea came in slowly, and that nobody on the shore had thought to move the boats. A link sat');
  assert.match(await read('[...CSS.highlights.get("ygg-spoken")][0].toString()'), /^Paragraph 3\.2 says.*A link\s+sat$/);
});

test('a long read opens where it was left', async () => {
  let at = 0; // It may still be gliding there.
  await until(async () => { const was = at; at = await k.call('readerDo', 'place'); return at > 0.05 && at === was; }, 'it came to rest');
  assert.ok(at > 0.05, `place ${at}`);
  await k.call('command', 'page.reader');
  await until(async () => !(await k.current()).reader && !(await k.current()).loading);
  await k.call('command', 'page.reader');
  await until(async () => (await k.current()).reader);
  await until(() => read('scrollY > 200'), 'restored place');
  await k.call('command', 'page.reader');
  await until(async () => !(await k.current()).reader);
});

test('asking for the place before the page is ready doesn’t forget it', async () => {
  await k.call('command', 'page.reader');
  await until(async () => (await k.current()).reader && await read('!!globalThis.yggReading'));
  await read('globalThis.kept = yggReading; globalThis.yggReading = undefined; 1');
  await k.call('readerDo', 'place');
  await k.call('command', 'page.reader');
  await until(async () => !(await k.current()).reader && !(await k.current()).loading);
  await k.call('command', 'page.reader');
  await until(async () => (await k.current()).reader);
  await until(() => read('scrollY > 200'), 'restored place');
  await k.call('command', 'page.reader');
  await until(async () => !(await k.current()).reader);
});

test('reading mode can sit beside the page', async () => {
  await k.call('set', 'reader.beside', true);
  await k.go('http://news.test/long');
  await k.call('command', 'page.reader');
  await until(async () => (await k.state()).visible.length === 2, 'split');
  await until(async () => (await k.current()).reader, 'the reading side in front');
  await k.call('set', 'reader.beside', false);
  await until(async () => (await k.current()).reader && !(await k.current()).loading);
  await k.call('command', 'page.reader');
  await until(async () => (await k.state()).visible.length === 1, 'one pane');
});

test('memory a heavy page leaves behind is reclaimed without touching the page', async () => {
  await k.go('http://sheet.test/sheet');
  await k.page('churn()');
  const size = () => k.main(() => { const b = globalThis.yggBrowser; return b.usage().tabs.find((t) => t.id === b.lastWindow.active).bytes; });
  const before = await size();
  await k.main(async () => { const b = globalThis.yggBrowser; await b.memory.clean(b.lastWindow.current); });
  const after = await size();
  assert.ok(after < before * 0.7, `${Math.round(before / 1e6)} MB to ${Math.round(after / 1e6)} MB`);
  assert.equal(await k.page('kept.cells.length'), 3);
});

test('when a clean-up is due', () => {
  const base = { bytes: HEAVY * 2, visible: false, quietFor: 0, hiddenFor: 60_000, cleanedAt: 0, told: false };
  assert.equal(plan(base), 'clean');
  assert.equal(plan({ ...base, bytes: HEAVY / 2 }), null);
  assert.equal(plan({ ...base, cleanedAt: HEAVY * 1.9 }), null);
  assert.equal(plan({ ...base, visible: true, quietFor: 2000 }), null, 'never while someone is using it');
  assert.equal(plan({ ...base, visible: true, bytes: 3e9, cleanedAt: 3e9 }), 'tell');
  assert.ok(savesItself('contoso.sharepoint.com') && savesItself('docs.google.com') && !savesItself('notdocs.google.com.evil.test'));
});

test('a document that saves itself may sleep after typing, unless it objects', async () => {
  const names = await k.main(async () => {
    const b = globalThis.yggBrowser; const w = b.lastWindow; const out = [];
    for (const objects of [true, false]) {
      const t = w.open({ url: 'http://docs.google.com/sheet', background: true });
      await new Promise((r) => { t.view.webContents.once('did-stop-loading', r); });
      if (objects) await t.view.webContents.executeJavaScript('addEventListener("beforeunload", (e) => { e.preventDefault(); }); 0');
      t.dirty = true; w.sleep(t.id);
      await new Promise((r) => { setTimeout(r, 500); });
      out.push(t.asleep);
    }
    return out;
  });
  assert.deepEqual(names, [false, true]);
});

test('no errors in the interface', async () => { await wait(200); assert.deepEqual(k.problems, []); });
