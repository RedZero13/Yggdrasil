import { h, iconButton, icon, count } from '/ui/dom.js';
import { dayOf, find, KEEP_DAYS, sayDay, summary, words } from '/shared/notes.js';
import { say } from '/ui/language.js';
import { ask, tell } from './native.js';
import { notes, onAway, own, setOwn } from './state.js';
import { question, row, sheet, toast } from './sheet.js';
import { locale } from '/shared/language.js';

let allowed = false;
let asking = false; // The phone's own question also covers the app for a moment.
const saves = new Set();
const confirm = async () => { asking = true; try { return await ask('confirm', { title: say('Notes'), text: say('Unlock your notes, memos and journal') }); } finally { asking = false; } };
// Out of sight is locked again, and nothing of it stays on the screen.
onAway(() => {
  for (const save of saves) save();
  if (!own.data.askNotes || !allowed || asking) return;
  allowed = false;
  for (const d of [...document.querySelectorAll('dialog.notes[open]')].reverse()) d.close();
});

/** Hidden from screenshots and the list of recent apps for as long as it's open. */
function secret(title, fill, options = {}) {
  tell('secret', { on: true });
  const s = sheet(title, fill, { full: true, ...options, onclose(value) { options.onclose?.(value); if (!document.querySelector('dialog.notes[open]')) tell('secret', { on: false }); } });
  s.el.classList.add('notes');
  return s;
}

export async function openNotes(view = 'note') {
  if (own.data.askNotes && !allowed && !await confirm()) return;
  allowed = true;
  try { await notes.open(); } catch { toast('This phone couldn’t unlock your notes. Nothing was changed.'); return; }
  let query = '';
  const search = h('input', { type: 'search', oninput() { query = this.value; list(); } });
  const pick = h('div.segments', { role: 'group', 'aria-label': 'What to show' });
  const all = h('div.items');
  const act = h('div.actions');
  const VIEWS = [['note', 'Notes'], ['memo', 'Memos'], ['journal', 'Journal'], ['gone', 'Deleted']];
  const after = () => { list(); pick.querySelector('[aria-pressed="true"]')?.focus(); };
  function list() {
    pick.replaceChildren(...VIEWS.map(([id, label]) => h('button', { 'aria-pressed': String(view === id), onclick: () => { view = id; query = ''; search.value = ''; after(); } }, label)));
    search.placeholder = `Search ${VIEWS.find((v) => v[0] === view)[1].toLowerCase()}`;
    search.setAttribute('aria-label', search.placeholder);
    act.replaceChildren(...{
      note: [h('button.primary', { onclick: () => write({ id: crypto.randomUUID(), kind: 'note', title: '', text: '' }, after) }, 'New note')],
      memo: [h('button.primary', { onclick: () => memo(null, after) }, 'New memo')],
      journal: [h('button.primary', { onclick: () => day(dayOf(), after) }, 'Write today'), h('label.day', h('span', 'Another day'), h('input', { type: 'date', max: dayOf(), onchange() { if (this.value && this.value <= dayOf()) day(this.value, after); } }))],
      gone: [],
    }[view]);
    const mine = find(notes.items.filter((n) => (view === 'gone' ? n.gone : !n.gone && n.kind === view)), query).map(summary);
    const none = { note: 'Write a note and it’s kept on this phone, locked.', memo: 'Short things to look up: a door code, a member number. Each stays covered until you ask for it.', journal: 'Days you write about are listed here.', gone: `What you delete stays here for ${KEEP_DAYS} days.` }[view];
    all.replaceChildren(...mine.map((n) => (view === 'memo' ? covered(n, after) : view === 'gone'
      ? h('div.row', row('trash-2', n.title, async () => { const said = await question(n.title, 'It was deleted.', [['no', 'Leave it'], ['back-again', 'Bring it back'], ['yes', 'Delete for good', 'danger']], { theirs: true }); if (said === 'yes') notes.erase(n.id); else if (said === 'back-again') notes.set(n.id, (x) => { delete x.gone; }); after(); }, { sub: `Deleted ${new Date(n.gone).toLocaleDateString(locale())}`, theirs: true }))
      : row(n.pin ? 'pin' : n.day ? 'calendar' : 'file-text', n.title, () => { if (n.day) day(n.day, after); else write(notes.items.find((x) => x.id === n.id), after); }, { sub: h('span', { translate: 'no' }, n.start), theirs: true }))),
    mine.length ? '' : h('p.empty', query ? `Nothing matches “${query}”.` : none));
  }
  secret('Notes', (body) => {
    body.replaceChildren(pick, search, act, all, h('label.setting', h('span', h('span.label', { id: 'ask-notes' }, 'Ask for the screen lock'), h('span.help', 'Your fingerprint, face or code, each time you come back to your notes.')),
      h('input.switch', { type: 'checkbox', role: 'switch', checked: own.data.askNotes, 'aria-labelledby': 'ask-notes', onchange: async (e) => { const on = e.target.checked; if (!on && !await confirm()) { e.target.checked = true; return; } setOwn('askNotes', on); } })));
    list();
  });
}

const day = (d, then) => { const n = notes.items.find((x) => x.day === d); write(n && !n.gone ? n : { id: `day-${d}`, kind: 'journal', day: d, title: '', text: '' }, then); };

/** Saves by itself, as on a computer. */
function write(n, then) {
  const title = h('input', { type: 'text', value: n.title, 'aria-label': 'Title', placeholder: 'Title', maxlength: 200, oninput: keep });
  const area = h('textarea.long', { value: n.text, 'aria-label': n.day ? `Journal for ${sayDay(n.day)}` : 'Note', placeholder: n.day ? 'What happened, what you thought, what you want to remember.' : 'Write anything.', oninput: keep });
  const size = h('p.help');
  let kept = notes.items.includes(n);
  let timer = 0;
  let last = [n.title, n.text];
  function save() { clearTimeout(timer); timer = 0; const now = [title.value.trim(), area.value]; if (now.join('\0') === last.join('\0')) return; last = now; kept = !!notes.put({ id: n.id, kind: n.kind, day: n.day, pin: n.pin, title: title.value, text: area.value }) || kept; }
  function keep() { size.textContent = count(words(area.value), 'word'); timer ||= setTimeout(save, 400); }
  const pin = n.day ? '' : iconButton('pin', 'Pin to the top', () => { save(); n.pin = !n.pin; pin.setAttribute('aria-pressed', String(n.pin)); if (kept) notes.set(n.id, (x) => { if (n.pin) x.pin = true; else delete x.pin; }); }, { 'aria-pressed': String(!!n.pin) });
  const s = secret(n.day ? sayDay(n.day) : 'Note', (body) => body.replaceChildren(n.day ? '' : title, area, size), {
    tools: [pin, iconButton('trash-2', 'Delete', () => { save(); if (kept) { notes.set(n.id, (x) => { x.gone = Date.now(); }); toast('Deleted. It’s in Deleted if you want it back.'); } last = [title.value.trim(), area.value]; s.close(); })],
    onclose: () => { save(); saves.delete(save); then(); },
  });
  saves.add(save);
  size.textContent = count(words(area.value), 'word');
  (n.day || n.title || n.text ? area : title).focus();
}

function covered(n, then) {
  const value = h('p.value', { hidden: true, translate: 'no' });
  const show = iconButton('eye', `Show ${n.title}`, () => {
    value.textContent = value.hidden ? notes.items.find((x) => x.id === n.id).text : '';
    value.hidden = !value.hidden;
    show.replaceChildren(icon(value.hidden ? 'eye' : 'eye-off'));
    show.setAttribute('aria-label', `${value.hidden ? 'Show' : 'Hide'} ${n.title}`);
  });
  return h('div', h('div.row', row('key-round', n.title, () => memo(notes.items.find((x) => x.id === n.id), then), { sub: '••••••', theirs: true }),
    iconButton('copy', `Copy ${n.title}`, () => { tell('copy', { text: notes.items.find((x) => x.id === n.id).text, secret: true }); toast('Copied.'); }), show), value);
}

function memo(n, then) {
  const name = h('input', { type: 'text', id: 'm-name', value: n?.title ?? '', required: true, maxlength: 200, autocomplete: 'off' });
  const text = h('textarea', { id: 'm-text', value: n?.text ?? '', required: true, rows: 3, autocomplete: 'off', spellcheck: 'false' });
  const s = secret(n ? 'Change memo' : 'New memo', (body) => body.replaceChildren(h('form.stack', { onsubmit(e) { e.preventDefault(); notes.put({ id: n?.id ?? crypto.randomUUID(), kind: 'memo', title: name.value, text: text.value }); s.close(); } },
    h('label', { for: 'm-name' }, 'What it is'), name, h('label', { for: 'm-text' }, 'What to remember'), text,
    h('div.actions', h('button.primary', 'Save'), n ? h('button', { type: 'button', onclick: () => { notes.set(n.id, (x) => { x.gone = Date.now(); }); s.close(); } }, 'Delete') : ''))), { onclose: then });
  name.focus();
}
