// Live captions, dictation, and dictation for sites. The engine that understands speech stands behind a stub, unless YGG_SPEECH names a folder with real models.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { after, before, test } from 'node:test';
import { launch, serve, until } from './harness.js';
import { captionText, dictated, inScript, spokenIn } from '../src/shared/speech.js';

const ARCHIVE = Buffer.from('QlpoOTFBWSZTWbKP6h0AAN//hMuAIEBAAf/AAACGAWZvnkAAAJAIMADWAw0MmQMjEGJk0NMCUkADQAAAAAqoUzSYmp6TJ6mhtJ5R6mMp90HiiJc6hkGztQgm/TD6IgJOPWVowsCoJlVz9CsYESBIhGCR4JGX5x68p9zfCsIfeWWdxDC+RV6x3ROvIpJ0TMd3Qi6ESUM4QvoUFVtJQVwsJq7J09YjWRi56PDvT/TYtNrP2nDSVFTzqvcGd2YrFmhZzPJau2N5qiUcCXG25sTvcCB/i7kinChIWUf1DoA=', 'base64'); // model.int8.onnx, tokens.txt and one that isn't wanted
const TONE = `<title>Sound</title><script>addEventListener('click', () => { const c = new AudioContext(); const o = c.createOscillator(); o.connect(c.destination); o.start(); window.c = c; });</script><button>Play</button>`;
const SITE = `<title>Site</title><textarea id="t"></textarea><script>
  window.seen = []; const r = new webkitSpeechRecognition(); r.lang = 'en-GB'; r.interimResults = true;
  for (const t of ['start', 'result', 'error', 'end']) r['on' + t] = (e) => seen.push(t === 'result' ? [t, [...e.results].map((x) => x[0].transcript).join(''), e.results[e.resultIndex].isFinal] : t === 'error' ? [t, e.error] : [t]);
</script>`;

let k; let net;
before(async () => {
  net = await serve({ '/': TONE, '/site': SITE, '/quiet': '<title>Quiet</title>', '/vad.onnx': 'vad', '/en.tar.bz2': { body: ARCHIVE }, '/bad.tar.bz2': 'something else' });
  k = await launch({ port: net.port, settings: { 'shields.https': false, 'speech.language': 'en' }, args: ['--use-fake-device-for-media-stream', '--unsafely-treat-insecure-origin-as-secure=http://a.test'] });
  await k.main(async (_e, { sha, vad }) => {
    const { speech } = globalThis.yggBrowser;
    const { EventEmitter } = process.getBuiltinModule('events');
    speech.list = { base: 'http://models.test', vad: { file: 'vad.onnx', sha256: vad }, languages: { en: 'en' }, models: { en: { kind: 'nemoCtc', file: 'bad.tar.bz2', sha256: sha, bytes: 100, files: ['model.int8.onnx', 'tokens.txt'] } } };
    const real = speech.spawn.bind(speech);
    globalThis.workers = [];
    speech.spawn = (data) => {
      if (data.unpack) return real(data);
      const w = new EventEmitter();
      globalThis.workers.push(w);
      let heard = 0;
      w.postMessage = (m) => {
        if (m.close) setTimeout(() => w.emit('message', { id: m.close, ended: true }));
        if (!m.data) return;
        w.last = m.id;
        if (Math.max(...m.data) < 0.05) return;
        if (++heard === 3) w.emit('message', { id: m.id, text: 'hello from', final: false });
        if (heard === 8) w.emit('message', { id: m.id, text: 'Hello from here.', final: true });
      };
      w.terminate = () => { w.over = true; };
      return w;
    };
  }, { sha: createHash('sha256').update(ARCHIVE).digest('hex'), vad: createHash('sha256').update('vad').digest('hex') });
});
after(async () => { await k?.close(); await net?.close(); });
const caption = () => k.main(() => globalThis.yggBrowser.lastWindow.captions?.text ?? null);

test('speech becomes the words that should be typed', () => {
  assert.equal(spokenIn('en-GB'), 'en');
  assert.equal(spokenIn('xx'), null);
  assert.equal(inScript('ਨਮਸਤੇ ਆਜ', 'hi'), 'नमसते आज');
  assert.equal(inScript('ਨਮਸਤੇ', 'en'), 'ਨਮਸਤੇ');
  assert.equal(dictated('Dear Sam, new line how are you ?', 'en', true), 'Dear Sam\nhow are you?');
  assert.equal(dictated('and more', 'en', false), ' and more');
  assert.equal(dictated('', 'en', false), '');
  assert.equal(captionText([{ text: 'one two three' }], 'four five', 12), 'four five');
});

test('a language is downloaded only after a yes, and only if it’s the right file', async () => {
  await k.go('http://a.test/');
  await k.call('command', 'page.captions');
  const ask = k.ui.getByRole('alertdialog', { name: 'Permission request' });
  await ask.getByText('downloaded once').waitFor();
  assert.equal(net.seen.some((r) => r.host === 'models.test'), false);
  await ask.getByRole('button', { name: 'Not now' }).click();
  await ask.waitFor({ state: 'hidden' });
  await k.call('command', 'page.captions');
  await ask.getByRole('button', { name: 'Download', exact: true }).click();
  await k.ui.getByText('English couldn’t be downloaded.').first().waitFor();
  assert.equal(await k.main(() => globalThis.yggBrowser.speech.has('en')), false);
  await k.main(() => { globalThis.yggBrowser.speech.list.models.en.file = 'en.tar.bz2'; });
});

test('captions show what a tab plays, follow the tab in view, and go away', async () => {
  await k.call('command', 'page.captions');
  await k.ui.getByRole('button', { name: 'Download', exact: true }).click();
  await until(() => k.main(() => globalThis.yggBrowser.speech.has('en') && !!globalThis.yggBrowser.lastWindow.captions?.ear), 'the captions');
  assert.equal(await k.main(() => { const { speech } = globalThis.yggBrowser; const fs = process.getBuiltinModule('fs'); return `${fs.readFileSync(`${speech.dir}/en/model.int8.onnx`)}, ${fs.readdirSync(`${speech.dir}/en`).sort()}`; }), 'a model, model.int8.onnx,tokens.txt');
  await k.main(() => { const wc = globalThis.yggBrowser.lastWindow.current.view.webContents; return wc.executeJavaScript('document.body.click(), 1', true); });
  await until(async () => (await caption()) === 'Hello from here.', 'the words');
  const [box, pane, shown] = await k.main(() => { const w = globalThis.yggBrowser.lastWindow; return [w.captions.view.getBounds(), w.panes[0], w.captions.view.getVisible()]; });
  assert.ok(shown && box.y > pane.y && box.y + box.height < pane.y + pane.height && box.x > pane.x);
  assert.equal(await k.main(() => globalThis.yggBrowser.lastWindow.captions.view.webContents.executeJavaScript('document.querySelector("#words").textContent')), 'Hello from here.');
  assert.equal(await k.main(() => globalThis.yggBrowser.lastWindow.current.view.webContents.isAudioMuted()), false); // Still heard
  await until(async () => (await k.main(() => globalThis.yggBrowser.lastWindow.captions.view.getVisible())) === false, 'the words to fade', 15000);
  const first = await k.main(() => globalThis.workers[0].last);
  await k.call('command', 'tab.new');
  await until(() => k.main(() => { const c = globalThis.yggBrowser.lastWindow.captions; return !c.ear && !c.view.getVisible(); }), 'nothing on Home');
  await k.go('http://a.test/quiet');
  await k.main(() => globalThis.yggBrowser.speech.follow(globalThis.yggBrowser.lastWindow));
  await until(() => k.main(() => !!globalThis.yggBrowser.lastWindow.captions.ear), 'the new tab');
  assert.ok(first);
  await k.main(() => globalThis.yggBrowser.lastWindow.captions.view.webContents.executeJavaScript('document.querySelector("#close").click()'));
  await until(async () => (await caption()) === null && !(await k.state()).captions, 'the end');
  assert.equal(await k.main(() => globalThis.yggBrowser.studio.takers.size), 0);
});

test('dictation types into the field in use, until stopped', async () => {
  await k.go('http://a.test/quiet');
  await k.call('command', 'page.dictate');
  await k.ui.getByText('Click into a text field first.').first().waitFor();
  await k.go('http://a.test/site');
  await k.page('document.getElementById("t").focus()');
  await k.main(() => { globalThis.yggBrowser.speech.engines.clear(); });
  await k.call('command', 'page.dictate');
  const row = k.ui.getByRole('group', { name: 'Dictation' });
  await row.getByText('Listening. Speak, and it’s typed for you.').first().waitFor();
  await until(async () => (await k.page('document.getElementById("t").value')) === 'Hello from here.', 'the typing');
  await row.getByRole('button', { name: 'Stop' }).click();
  await row.waitFor({ state: 'hidden' });
});

test('a site gets words after it was allowed to, and nothing when that’s switched off', async () => {
  await k.main(() => { globalThis.yggBrowser.speech.engines.clear(); });
  await k.go('http://a.test/site');
  await k.page('r.start()');
  await k.ui.getByRole('alertdialog').getByText('wants to use your microphone').waitFor();
  assert.deepEqual(await k.page('seen'), []);
  await k.ui.getByRole('alertdialog').getByRole('button', { name: 'Allow', exact: true }).click();
  await k.ui.getByText('a.test is listening').first().waitFor();
  await until(async () => (await k.page('seen')).at(-1)?.[0] === 'end', 'the end');
  assert.deepEqual(await k.page('seen'), [['start'], ['result', 'hello from', false], ['result', 'Hello from here.', true], ['end']]);
  await k.page('seen = []; r.lang = "xx"; r.start()');
  await until(async () => (await k.page('seen')).length === 2);
  assert.deepEqual(await k.page('seen'), [['error', 'language-not-supported'], ['end']]);
  await k.call('set', 'speech.sites', false);
  await k.go('http://a.test/site');
  assert.equal(await k.page('String(webkitSpeechRecognition).includes("native")'), true);
  assert.deepEqual(k.problems, []);
});
