import { h, icon } from './dom.js';
import { call } from './state.js';

/** The row that shows the microphone is on, what is being heard, and how a language's download is going. */
export function listening() {
  let now = { getting: null, dictating: null };
  const title = h('strong');
  const words = h('span.title', { translate: 'no' });
  const bar = h('progress', { max: 100, 'aria-label': 'Downloading' });
  const said = h('span.sr', { role: 'status' }); // Said once each time, not with every word.
  const row = h('div.listen', { role: 'group', 'aria-label': 'Dictation' }, icon('mic', 18), title, words, bar, said, h('button', { onclick: () => call('stopSpeech') }, 'Stop'));
  return {
    row,
    get on() { return !!(now.getting || now.dictating); },
    get kind() { return now.dictating?.kind ?? null; },
    update(s) {
      now = s;
      const { getting: g, dictating: d } = s;
      const text = d ? (d.host ? `${d.host} is listening` : 'Listening. Speak, and it’s typed for you.') : g ? (g.phase === 'getting' ? 'Downloading the language' : 'Getting the language ready') : '';
      if (title.textContent !== text) { title.textContent = text; said.textContent = text; }
      words.textContent = d?.words.slice(-160) ?? (g?.phase === 'getting' ? `${g.part}%` : '');
      bar.hidden = !!d;
      if (g?.phase === 'getting') bar.value = g.part; else bar.removeAttribute('value');
    },
  };
}
