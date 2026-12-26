import { h, icon, iconButton } from './dom.js';
import { app, call } from './state.js';

/** Voices on this computer. Others would send the text to a server, so they aren't offered. */
export const voices = () => speechSynthesis.getVoices().filter((v) => v.localService);

/** Reads text aloud a sentence or two at a time, with controls in the strip under the toolbar. */
export function reader({ changed, say, spoken = () => {} }) {
  let parts = [];
  let at = 0;
  let lang = '';
  let turn = 0;
  let paused = false;
  const line = h('span.title');
  const play = h('button.icon', { onclick: () => { paused = !paused; if (paused) { turn++; speechSynthesis.cancel(); } else speak(); draw(); } });
  const row = h('div.speak', { role: 'group', 'aria-label': 'Read aloud' }, icon('volume-1', 18), line,
    iconButton('arrow-left', 'Back a little', () => step(-1)), play, iconButton('arrow-right', 'Ahead a little', () => step(1)),
    h('label', 'Speed', h('select', { onchange() { call('set', 'speak.rate', Number(this.value)); app.settings['speak.rate'] = Number(this.value); if (!paused) speak(); } }, [50, 80, 100, 120, 150, 200, 250].map((n) => h('option', { value: n }, `${n / 100}×`)))),
    iconButton('x', 'Stop reading', () => stop()));
  function draw() {
    line.textContent = parts[at] ?? '';
    play.replaceChildren(icon(paused ? 'play' : 'pause', 18));
    play.setAttribute('aria-label', paused ? 'Carry on reading' : 'Pause reading');
    row.querySelector('select').value = String(app.settings['speak.rate']);
  }
  function speak() {
    speechSynthesis.cancel();
    const mine = ++turn;
    if (at >= parts.length) { stop(); return; }
    const u = new SpeechSynthesisUtterance(parts[at]);
    const all = voices();
    const voice = all.find((v) => v.voiceURI === app.settings['speak.voice'] && (!lang || v.lang.slice(0, 2) === lang.slice(0, 2))) ?? all.find((v) => v.lang.slice(0, 2) === lang.slice(0, 2) && v.default) ?? all.find((v) => v.lang.slice(0, 2) === lang.slice(0, 2));
    if (voice) { u.voice = voice; u.lang = voice.lang; }
    u.rate = app.settings['speak.rate'] / 100;
    u.onend = () => { if (mine === turn) { at++; speak(); } };
    u.onerror = () => { if (mine === turn) { stop(); say({ text: 'Reading aloud stopped working.' }); } };
    spoken(parts[at]);
    speechSynthesis.speak(u);
    draw();
  }
  function step(by) { at = Math.min(parts.length - 1, Math.max(0, at + by)); if (paused) draw(); else speak(); }
  function stop() { turn++; parts = []; speechSynthesis.cancel(); spoken(''); changed(); }
  return {
    row,
    get on() { return parts.length > 0; },
    async start(text, language) {
      if (!voices().length) await new Promise((done) => { speechSynthesis.addEventListener('voiceschanged', done, { once: true }); setTimeout(done, 800); });
      if (!voices().length) { say({ text: 'This computer has no voices installed. Add one in its accessibility settings.' }); return; }
      parts = [];
      for (const { segment } of new Intl.Segmenter(language || 'en', { granularity: 'sentence' }).segment(text)) {
        const s = segment.replace(/\s+/g, ' ').trim();
        if (!s) continue;
        if (parts.length && parts.at(-1).length + s.length < 160) parts[parts.length - 1] += ` ${s}`; else parts.push(s.slice(0, 600));
      }
      at = 0; lang = language || navigator.language; paused = false;
      changed();
      speak();
    },
    stop,
  };
}
