import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { launch, serve, until } from './harness.js';

let net; let k;
const APIS = ['LanguageModel', 'Summarizer', 'Writer', 'Rewriter', 'Proofreader'];
const found = () => k.page(`JSON.stringify(${JSON.stringify(APIS)}.filter((n) => n in window))`).then(JSON.parse);
const shown = (s) => k.page(`getComputedStyle(document.querySelector('${s}')).display !== 'none'`);
before(async () => {
  net = await serve({
    'duckduckgo.com/': '<title>Search</title><a class="chat" href="/?ia=chat&q=x">Ask AI</a><p>Results</p>',
    'www.google.com/': '<title>G</title><div id="ad"><span>Sponsored thing</span></div><div id="ok"><span>Fine</span></div><div id="wrap"><b class="late"></b></div>',
    'localhost/': '<title>Local</title>',
  });
  k = await launch({ port: net.port, settings: { 'shields.https': false, 'shields.custom': 'www.google.com##div:has(> span:has-text(/^sponsored/i))\nwww.google.com##.late:upward(1)\nwww.google.com##.junk:remove()' } });
});
after(async () => { await k?.close(); await net?.close(); });

test('to begin with, AI answers are hidden and pages find no AI functions', async () => {
  await k.go('http://duckduckgo.com/');
  await until(async () => !(await shown('.chat')), 'the chat button to go');
  assert.equal(await shown('p'), true);
  await k.go(`http://localhost:${net.port}/`);
  assert.deepEqual(await found(), []);
});

test('rules that go by what an element says work, and let go when it changes', async () => {
  await k.go('http://www.google.com/');
  await until(async () => !(await shown('#ad')) && !(await shown('#wrap')), 'both to be hidden');
  assert.equal(await shown('#ok'), true);
  await k.page(`document.querySelector('#ad span').textContent = 'A normal result'; document.querySelector('#ok span').textContent = 'Sponsored now'; const j = document.createElement('i'); j.className = 'junk'; document.body.append(j); 1`);
  await until(async () => await shown('#ad') && !(await shown('#ok')), 'them to swap');
  await until(async () => !(await k.page(`!!document.querySelector('.junk')`)), 'the junk to go');
});

test('one switch brings it all back', async () => {
  await k.call('command', 'open.settings');
  await k.ui.getByRole('button', { name: 'AI and translation' }).click();
  await k.ui.getByRole('switch', { name: 'AI features and AI answers' }).click();
  await k.ui.getByRole('button', { name: 'Restart', exact: true }).waitFor();
  assert.ok(await k.main(async () => { const s = globalThis.yggBrowser.shields; const before = s.engine; s.engine = null; const first = s.rebuild(); s.rebuild(); await first; const ready = !!s.engine; s.engine ??= before; return ready; }), 'one that was overtaken is done when the newest is');
  await k.go('http://duckduckgo.com/');
  assert.equal(await shown('.chat'), true);
  const { profile } = k;
  await k.close();
  k = await launch({ port: net.port, profile });
  await k.go(`http://localhost:${net.port}/`);
  assert.ok((await found()).includes('LanguageModel'));
  assert.deepEqual(k.problems, []);
});
