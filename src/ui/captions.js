// The words over a page. They change several times a second, so they aren't announced: whoever listens to a screen reader hears the sound itself.
import { icon } from './dom.js';

const { helper } = window;
const [box, words, place, close] = ['box', 'words', 'place', 'close'].map((id) => document.getElementById(id));
close.append(icon('x', 18));
place.onclick = () => helper.send('captions-place');
close.onclick = () => helper.send('captions-off');
addEventListener('keydown', (e) => { if (e.key === 'Escape') helper.send('captions-off'); });
helper.on((m) => {
  document.documentElement.lang = m.lang;
  document.body.style.setProperty('--size', m.size);
  for (const [el, label] of [[place, m.labels.place], [close, m.labels.close]]) { el.title = label; el.setAttribute('aria-label', label); }
  place.replaceChildren(icon(m.place === 'top' ? 'arrow-down' : 'arrow-up', 18));
  box.setAttribute('aria-label', m.labels.name);
  words.firstChild.textContent = m.text || m.labels.wait;
  words.firstChild.lang = m.text ? m.spoken : '';
  words.classList.toggle('wait', !m.text);
});
helper.send('ready');
