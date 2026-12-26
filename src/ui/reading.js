import { h, iconButton } from './dom.js';
import { app, call } from './state.js';
import { SCHEMA } from '/shared/settings.js';

const set = (key, value) => { app.settings[key] = value; call('set', key, value); };

/** The controls for reading mode, in the strip above the page: they never cover the text. */
export function readingRow(command) {
  const size = h('output', { 'aria-live': 'polite' });
  const step = (by) => { set('reader.size', Math.min(48, Math.max(12, app.settings['reader.size'] + by))); draw(); };
  const choice = (key) => h('label', h('span', SCHEMA[key].label), h('select', { 'data-key': key, onchange() { set(key, this.value); } }, SCHEMA[key].options.map((o) => h('option', { value: o.value }, o.label))));
  const toggle = (key, glyph) => iconButton(glyph, SCHEMA[key].label, () => { set(key, !app.settings[key]); draw(); }, { 'data-toggle': key });
  const contents = h('select', { onchange() { call('readerDo', 'go', Number(this.value)); } });
  const contentsLabel = h('label', { hidden: true }, h('span', 'Contents'), contents);
  const row = h('div.reading', { role: 'toolbar', 'aria-label': 'Reading mode' },
    h('div.sizes', { role: 'group', 'aria-label': 'Text size' }, iconButton('minus', 'Smaller text', () => step(-2)), size, iconButton('plus', 'Larger text', () => step(2))),
    choice('reader.font'), choice('reader.theme'), choice('reader.width'), choice('reader.lines'), choice('reader.letters'), contentsLabel,
    h('div.toggles', toggle('reader.line', 'rows-3'), toggle('reader.pictures', 'image'), toggle('reader.links', 'link'), toggle('reader.beside', 'columns-2'), iconButton('volume-1', 'Read aloud', () => command('page.speak'))),
    iconButton('x', 'Leave reading mode', () => command('page.reader')));
  let shown = '';
  function draw() {
    size.textContent = `${app.settings['reader.size']} px`;
    for (const s of row.querySelectorAll('select[data-key]')) s.value = app.settings[s.dataset.key];
    for (const b of row.querySelectorAll('[data-toggle]')) b.setAttribute('aria-pressed', String(app.settings[b.dataset.toggle]));
  }
  async function outline(url) {
    if (shown === url) return;
    shown = url;
    const heads = await call('readerDo', 'contents');
    if (shown !== url) return;
    if (!heads) { shown = ''; if (row.isConnected) setTimeout(outline, 300, url); return; } // The page isn't dressed yet.
    contentsLabel.hidden = heads.length < 2;
    contents.replaceChildren(...heads.map((x) => h('option', { value: x.i }, `${'\u2003'.repeat(Math.max(0, x.level - 2))}${x.text}`)));
  }
  // Remember the place now and then, for the next time this article is opened.
  setInterval(() => { if (row.isConnected) call('readerDo', 'place'); }, 4000);
  return { row, draw, outline, forget: () => { shown = ''; } };
}
