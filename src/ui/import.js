import { h, count } from './dom.js';
import { app, call } from './state.js';

const KINDS = [['bookmarks', 'Bookmarks'], ['history', 'History'], ['passwords', 'Passwords'], ['extensions', 'Extensions']];

/** What came across, in words, with a button for each extension. */
function outcome(r) {
  const got = [r.bookmarks !== undefined && count(r.bookmarks, 'bookmark'), r.history !== undefined && `${count(r.history, 'page')} of history`, r.passwords !== undefined && count(r.passwords, 'password')].filter(Boolean);
  const lines = [];
  if (got.length) lines.push(h('li', `Added ${new Intl.ListFormat('en').format(got)}. Anything you already had was kept.`));
  for (const p of r.problems) lines.push(h('li.problem', p));
  if (r.extensions) {
    lines.push(h('li', r.extensions.length ? 'These extensions can be added from the Chrome Web Store. Each shows what it asks for first.' : 'No other extensions to add.'));
    for (const x of r.extensions) {
      const note = h('span.help');
      const add = h('button', { 'aria-label': `Add ${x.name}`, onclick: async () => {
        add.disabled = true;
        const result = await call('addExtension', x.id);
        note.textContent = result === 'added' ? 'Added' : result === 'cancelled' ? '' : result;
        add.hidden = result === 'added';
        add.disabled = false;
      } }, 'Add');
      lines.push(h('li.bring', h('span', x.name), note, h('div.actions', add)));
    }
  }
  return h('ul', lines);
}

function card(s) {
  const kinds = KINDS.filter(([id]) => id !== 'extensions' || s.kind === 'chromium');
  const boxes = kinds.map(([id, label]) => [id, h('input', { type: 'checkbox', checked: true }), label]);
  const result = h('div', { role: 'status' });
  const title = s.profile ? `${s.name}, ${s.profile}` : s.name;
  const go = h('button.primary', { onclick: async () => {
    const want = boxes.filter(([, box]) => box.checked).map(([id]) => id);
    if (!want.length) { result.replaceChildren(h('p.help', 'Choose at least one thing to import.')); return; }
    go.disabled = true;
    result.replaceChildren(h('p.help', window.ygg.mac && want.includes('passwords') && s.kind === 'chromium' ? `Importing. Your Mac will ask before it shares ${s.name}’s password key.` : 'Importing…'));
    const r = await call('importFrom', s.id, want).catch(() => null);
    result.replaceChildren(r ? outcome(r) : h('p.help', 'This browser’s data couldn’t be read.'));
    go.disabled = false;
  } }, 'Import');
  go.setAttribute('aria-label', `Import from ${title}`);
  return h('section.source-card', { 'aria-label': title }, h('h3', title), h('div.kinds', boxes.map(([, box, label]) => h('label', box, label))), h('div.actions', go), result);
}

export function importSettings() {
  const found = h('div.sources');
  const result = h('div', { role: 'status' });
  if (!app.settings['home.settled']) call('set', 'home.settled', true);
  call('browsers').then((all) => found.replaceChildren(...all.map(card), all.length ? '' : h('p.help', 'No other browsers were found on this computer. You can still import from a file.')));
  return h('div', h('p.help', 'Everything is read and kept on this computer. Sign-ins to sites don’t come across, so you’ll sign in again once.'), found,
    h('section.source-card', { 'aria-labelledby': 'from-file' }, h('h3', { id: 'from-file' }, 'Safari, or a file from any browser'),
      h('p.help', 'In Safari on a Mac:'), h('ol.steps', h('li', 'Open the File menu and choose Export Browsing Data to File.'), h('li', 'Keep Bookmarks, History and Passwords selected, and save the ZIP.'), h('li', 'Choose that ZIP here, then delete it. It isn’t encrypted.')),
      h('p.help', 'Bookmarks (HTML) and passwords (CSV) from any browser or password manager work too.'),
      h('div.actions', h('button', { onclick: async () => { const r = await call('importFiles'); if (r) result.replaceChildren(outcome(r)); } }, 'Choose files')), result),
    app.settings['privacy.history'] ? '' : h('p.help', 'History is turned off in Privacy, so it won’t be imported.'));
}
