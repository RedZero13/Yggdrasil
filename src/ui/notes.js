import { h, icon, iconButton, count } from './dom.js';
import { app, call } from './state.js';
import { dayOf, KEEP_DAYS, sayDay, words } from '/shared/notes.js';
import { locale } from '/shared/language.js';

const VIEWS = { note: ['Notes', 'file-text'], memo: ['Memos', 'key-round'], journal: ['Journal', 'calendar'], gone: ['Deleted', 'trash-2'] };
const PROBLEM = { short: 'Use at least 8 characters.', wrong: 'That isn’t the current password.', keychain: 'This computer has no system keychain, so a password is needed.' };
const time = (t) => new Date(t).toLocaleString(locale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

const secret = (label) => { const id = `np-${label.replace(/\W+/g, '')}`; const input = h('input', { type: 'password', id, required: true, autocomplete: 'off', spellcheck: 'false' }); return [input, h('div.field', h('label', { for: id }, label), input)]; };

/** @param kind 'unlock', 'setup' where there's no keychain, 'set', 'change' or 'remove' */
function passwordForm(kind, done, cancel) {
  const [old, oldBox] = secret(kind === 'unlock' ? 'Notes password' : 'Current password');
  const [next, nextBox] = secret('New password');
  const [again, againBox] = secret('Repeat it');
  const problem = h('p.problem', { role: 'alert' });
  const asksOld = ['unlock', 'change', 'remove'].includes(kind);
  const asksNew = ['setup', 'set', 'change'].includes(kind);
  const button = h('button.primary', { unlock: 'Unlock', remove: 'Remove password' }[kind] ?? 'Set password');
  return h('form.stack.notelock', { onsubmit: async (e) => {
    e.preventDefault();
    problem.textContent = '';
    if (asksNew && next.value !== again.value) { problem.textContent = 'The two don’t match.'; again.focus(); return; }
    button.disabled = true;
    const said = kind === 'unlock' ? (await call('unlockNotes', old.value) ? 'ok' : 'no') : kind === 'remove' ? await call('removeNotesPassword', old.value) : await call('setNotesPassword', next.value, asksOld ? old.value : undefined);
    button.disabled = false;
    if (said === 'ok') { done(); return; }
    problem.textContent = PROBLEM[said] ?? 'That password isn’t right.';
    (asksOld ? old : next).select();
  } }, h('h2', { unlock: 'Notes are locked', setup: 'Set a password for your notes', set: 'Set a password for your notes', change: 'Change the password', remove: 'Remove the password' }[kind]),
  asksNew ? h('p.help', `${kind === 'setup' ? 'This computer has no system keychain to protect them, so they need a password. ' : ''}It’s asked for whenever your notes are locked, and is separate from your master password. It can’t be recovered if you forget it, and neither can what’s inside.`) : '',
  asksOld ? oldBox : '', asksNew ? [nextBox, againBox] : '', problem, h('div.actions', button, cancel ? h('button', { type: 'button', onclick: cancel }, 'Cancel') : ''));
}

/** A month, to pick a day of the journal from. Arrow keys move a day or a week; one Tab goes past it. */
function calendar({ month, day, kept, onpick, onmonth }) {
  const [y, m] = month.split('-').map(Number);
  const today = dayOf();
  const first = new Date(y, m - 1, 1, 12);
  const starts = new Intl.Locale(locale() ?? navigator.language).getWeekInfo?.().firstDay ?? 1; // 1 is Monday, 7 is Sunday.
  const gap = (first.getDay() + 7 - (starts % 7)) % 7;
  const days = Array.from({ length: new Date(y, m, 0).getDate() }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`);
  const turn = (by) => { const d = new Date(y, m - 1 + by, 1, 12); onmonth(dayOf(d.getTime()).slice(0, 7)); };
  const stop = days.includes(day) ? day : days.includes(today) ? today : days[0];
  const cell = (d) => h('td', h('button', { 'data-day': d, tabindex: d === stop ? '0' : '-1', disabled: d > today, 'aria-current': d === today ? 'date' : null, 'aria-pressed': String(d === day), 'aria-label': `${sayDay(d)}${kept.has(d) ? ', written' : ''}`, class: kept.has(d) ? 'kept' : '', onclick: () => onpick(d) }, String(Number(d.slice(8)))));
  const cells = [...Array.from({ length: gap }, () => h('td')), ...days.map(cell)];
  const names = Array.from({ length: 7 }, (_, i) => new Date(2024, 0, starts + i, 12)); // 1 January 2024 was a Monday.
  const id = 'month-name';
  const table = h('table', { 'aria-labelledby': id, onkeydown(e) {
    const by = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    const at = days.indexOf(e.target.dataset?.day);
    if (!by || at < 0 || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    const to = table.querySelector(`[data-day="${days[at + by]}"]:not(:disabled)`);
    if (!to) return;
    e.preventDefault();
    e.target.tabIndex = -1; to.tabIndex = 0; to.focus();
  } }, h('thead', h('tr', names.map((d) => h('th', { scope: 'col', 'aria-label': d.toLocaleDateString(locale(), { weekday: 'long' }) }, d.toLocaleDateString(locale(), { weekday: 'narrow' }))))),
  h('tbody', Array.from({ length: Math.ceil(cells.length / 7) }, (_, i) => h('tr', cells.slice(i * 7, i * 7 + 7)))));
  return h('div.month', h('div.monthhead', h('h3', { id, 'aria-live': 'polite' }, first.toLocaleDateString(locale(), { month: 'long', year: 'numeric' })), iconButton('chevron-left', 'Earlier month', () => turn(-1)), iconButton('chevron-right', 'Later month', () => turn(1), { disabled: month >= today.slice(0, 7) })), table);
}

export function notesPage() {
  let view = app.section.notes ?? 'note';
  let query = '';
  let items = [];
  let open = null; // What's in the editor: { id, kind, title, text, day }
  let month = dayOf().slice(0, 7);
  let turn = 0;
  let waiting = 0; // A save that is about to happen.
  let form = '';
  let own = false;
  let asking = false; // Someone is setting, changing or removing the password.
  let typed = 0; // Counts changes, so that an answer to an older one never lands on a newer one.
  const nav = h('nav', { 'aria-label': 'Notes sections' });
  const search = h('input', { type: 'search', oninput() { query = this.value; load(); } });
  const tools = h('div.actions');
  const said = h('span.sr', { role: 'status' });
  const head = h('div.head', search, tools);
  const main = h('div');
  const body = h('div.content.wide', head, said, main);
  const el = h('div.page.library.notes', nav, body);

  // ── Writing ──

  const saved = h('span', { role: 'status' });
  const size = h('span.num');
  const title = h('input.title', { type: 'text', 'aria-label': 'Title', placeholder: 'Title', maxlength: 200, oninput: wrote, onkeydown(e) { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); area.focus(); } } });
  const area = h('textarea', { oninput: wrote, onblur: flush });
  const foot = h('div.actions');
  const editor = h('div.writing', title, area, h('div.foot', saved, size, foot));

  function wrote() {
    typed++;
    Object.assign(open, { title: title.value, text: area.value });
    saved.textContent = '';
    foot.hidden = false;
    size.textContent = count(words(area.value), 'word');
    clearTimeout(waiting);
    waiting = setTimeout(flush, 300);
  }
  async function flush() {
    if (!waiting) return;
    clearTimeout(waiting);
    waiting = 0;
    const [it, at] = [open, typed];
    const id = await call('saveNote', { id: it.id, kind: it.kind, title: it.title, text: it.text, ...(it.day && { day: it.day }) });
    if (it !== open || at !== typed) return;
    saved.textContent = id === null ? 'Not saved. Copy your words somewhere safe, then unlock your notes.' : 'Saved';
  }
  /** Fills the editor. It can take the cursor only once arrange() has put it on the page. */
  function edit(it) {
    flush();
    open = it;
    title.hidden = it.kind === 'journal';
    title.value = it.title ?? '';
    area.value = it.text ?? '';
    area.setAttribute('aria-label', it.kind === 'journal' ? `Journal for ${sayDay(it.day)}` : 'Note');
    area.placeholder = it.kind === 'journal' ? 'What happened, what you thought, what you want to remember.' : 'Write anything.';
    saved.textContent = it.changed ? `Changed ${time(it.changed)}` : '';
    size.textContent = count(words(area.value), 'word');
    const pin = it.kind === 'note' ? iconButton('pin', it.pin ? 'Unpin' : 'Pin to the top', async () => { await flush(); it.pin = !it.pin; await call('pinNote', it.id, it.pin); edit(it); foot.querySelector('button').focus(); }, { 'aria-pressed': String(!!it.pin) }) : '';
    foot.replaceChildren(pin, iconButton('trash-2', it.kind === 'journal' ? 'Delete this day' : 'Delete this note', () => bin(it)));
    foot.hidden = !it.changed && !it.text && !it.title;
  }
  async function bin(it) {
    await flush();
    await call('removeNote', it.id);
    open = null;
    said.textContent = 'Deleted. You can bring it back from Deleted.';
    await load();
    (main.querySelector('.list button') ?? tools.querySelector('button'))?.focus();
  }
  const fresh = () => ({ id: crypto.randomUUID(), kind: 'note', title: '', text: '' });
  async function pick(id) { const n = await call('readNote', id); if (n) { edit(n); arrange(); area.focus(); } }
  async function pickDay(day, focus = true) {
    await flush();
    month = day.slice(0, 7);
    edit(await call('readNote', `day-${day}`).then((n) => (n && !n.gone ? n : { id: `day-${day}`, kind: 'journal', day, text: '' })));
    arrange();
    if (focus) area.focus();
  }

  // ── What each section shows ──

  const list = (all, none) => h('div.list', all.length ? h('ul', all.map((n) => h('li', h('button', { 'aria-current': open?.id === n.id ? 'true' : null, 'data-id': n.id, onclick: async () => { await flush(); if (n.day) pickDay(n.day); else pick(n.id); } },
    h('span.title', { translate: 'no' }, n.pin ? icon('pin', 14) : '', n.title), h('span.sub', n.start || 'Nothing written yet'))))) : h('p.empty', query ? `Nothing matches “${query}”.` : none));

  function memo(n) {
    const value = h('span.value', { hidden: true });
    const name = n.title;
    const show = iconButton('eye', `Show ${name}`, async () => {
      if (value.hidden) value.textContent = (await call('readNote', n.id))?.text ?? ''; else value.textContent = '';
      value.hidden = !value.hidden;
      show.replaceChildren(icon(value.hidden ? 'eye' : 'eye-off'));
      show.setAttribute('aria-label', `${value.hidden ? 'Show' : 'Hide'} ${name}`);
      show.title = show.getAttribute('aria-label');
    });
    const copy = iconButton('copy', `Copy ${name}`, async () => { await call('copyNote', n.id); copy.replaceChildren(icon('check')); said.textContent = `${name} copied. The clipboard is cleared in a minute.`; setTimeout(() => copy.replaceChildren(icon('copy')), 1500); });
    return h('li.memo', { 'data-id': n.id }, h('div.line', h('span.title', { translate: 'no' }, name), h('span.dots', { 'aria-hidden': 'true' }, '••••••'), copy, show,
      iconButton('pencil', `Edit ${name}`, async () => { form = memoForm(await call('readNote', n.id)); arrange(); form.querySelector('input').focus(); }),
      iconButton('trash-2', `Delete ${name}`, () => bin(n))), value);
  }
  function memoForm(it) {
    const name = h('input', { type: 'text', id: 'memo-name', value: it?.title ?? '', required: true, maxlength: 200, placeholder: 'Front door code', autocomplete: 'off' });
    const text = h('textarea', { id: 'memo-text', value: it?.text ?? '', required: true, rows: 2, spellcheck: 'false', autocomplete: 'off' });
    const problem = h('p.problem', { role: 'alert' });
    const shut = async () => { form = ''; await load(); tools.querySelector('button')?.focus(); };
    return h('form.stack.memoform', { onsubmit: async (e) => {
      e.preventDefault();
      if (await call('saveNote', { id: it?.id, kind: 'memo', title: name.value, text: text.value })) shut(); else problem.textContent = 'That couldn’t be saved. Unlock your notes and try again.';
    } }, h('div.field', h('label', { for: 'memo-name' }, 'What it is'), name), h('div.field', h('label', { for: 'memo-text' }, 'What to remember'), text), problem, h('div.actions', h('button.primary', 'Save'), h('button', { type: 'button', onclick: shut }, 'Cancel')));
  }

  const gone = (n) => h('div.row', h('span.title', n.kind === 'journal' ? `Journal, ${n.title}` : n.title), h('span.sub', `Deleted ${time(n.gone)}`),
    h('button.quiet', { 'aria-label': `Bring back ${n.title}`, onclick: async () => { await call('restoreNote', n.id); said.textContent = `${n.title} is back.`; await load(); (main.querySelector('button') ?? search).focus(); } }, 'Bring back'),
    twice(`Delete ${n.title} for good`, async () => { await call('eraseNotes', n.id); await load(); (main.querySelector('button') ?? search).focus(); }));
  function twice(label, then, text) {
    const plain = () => (text ? [text] : [icon('trash-2')]);
    const b = h(text ? 'button' : 'button.icon', { 'aria-label': label, title: label, onclick() {
      if (b.dataset.sure) { then(); return; }
      b.dataset.sure = '1'; b.classList.add('sure'); b.replaceChildren('For good?'); b.setAttribute('aria-label', `${label}? Press again to confirm`);
    }, onblur() { delete b.dataset.sure; b.classList.remove('sure'); b.replaceChildren(...plain()); b.setAttribute('aria-label', label); } }, ...plain());
    return b;
  }

  /** Puts the parts in place. The editor itself is moved, never made again, so the cursor and undo survive. */
  function arrange() {
    const live = items.filter((n) => !n.gone);
    const mine = live.filter((n) => n.kind === view);
    const bins = items.filter((n) => n.gone);
    const counts = { note: live.filter((n) => n.kind === 'note').length, memo: live.filter((n) => n.kind === 'memo').length, journal: live.filter((n) => n.kind === 'journal').length, gone: bins.length };
    nav.replaceChildren(h('h1', 'Notes'), ...Object.entries(VIEWS).map(([id, [name, glyph]]) => h('button', { 'aria-current': id === view ? 'page' : null, onclick: () => go(id) }, icon(glyph, 18), h('span.title', { translate: 'no' }, name), !query && counts[id] ? h('span.num', String(counts[id])) : '')), h('div.navfoot',
      own ? [h('button', { onclick: async () => { await flush(); call('lockNotes'); } }, icon('lock', 18), h('span.title', 'Lock now')), h('button', { onclick: () => ask('change') }, h('span.title', 'Change password')), h('button', { onclick: () => ask('remove') }, h('span.title', 'Remove password'))] : h('button', { onclick: () => ask('set') }, icon('lock', 18), h('span.title', 'Set a password')),
      h('button', { onclick: async () => { await flush(); call('exportNotes'); } }, icon('download', 18), h('span.title', 'Save a copy'))));
    search.placeholder = `Search ${VIEWS[view][0].toLowerCase()}`;
    search.setAttribute('aria-label', search.placeholder);
    if (view === 'note') {
      tools.replaceChildren(h('button.primary', { onclick: add }, 'New note'));
      const at = main.querySelector('.list')?.scrollTop ?? 0;
      place('two', list(mine, 'Write a note, or pick out words on any page, right-click and choose Save selection to Notes.'), open?.kind === 'note' ? editor : h('p.empty.choose', mine.length ? 'Choose a note, or write a new one.' : ''));
      main.querySelector('.list').scrollTop = at;
    } else if (view === 'memo') {
      tools.replaceChildren(h('button.primary', { onclick: () => { form = memoForm(null); arrange(); form.querySelector('input').focus(); } }, 'New memo'));
      place('one', h('p.help', 'Short things to look up: a door code, a member number, where the spare key is. Each stays covered until you ask for it.'), form, mine.length ? h('ul.memos', mine.map(memo)) : form ? '' : h('p.empty', query ? `No memo is called “${query}”.` : 'No memos yet.'));
    } else if (view === 'journal') {
      tools.replaceChildren(h('button', { onclick: () => pickDay(dayOf()) }, 'Today'));
      const kept = new Set(live.filter((n) => n.day).map((n) => n.day));
      place('two', h('div.days', query ? '' : calendar({ month, day: open?.day, kept, onpick: (d) => pickDay(d), onmonth: (x) => { month = x; arrange(); main.querySelector('.monthhead button').focus(); } }), list(mine, 'Days you write about are listed here.')),
        open?.kind === 'journal' ? h('div.dayview', h('h2', sayDay(open.day)), editor) : '');
    } else {
      tools.replaceChildren(bins.length ? twice('Delete everything here for good', async () => { await call('eraseNotes'); await load(); search.focus(); }, 'Empty') : '');
      place('one', h('p.help', `What you delete stays here for ${KEEP_DAYS} days, then it’s gone for good.`), h('div.rows', bins.length ? bins.map(gone) : h('p.empty', 'Nothing deleted.')));
    }
  }
  function place(shape, ...parts) {
    const on = editor.contains(document.activeElement) ? document.activeElement : null;
    const [from, to, top] = on ? [on.selectionStart, on.selectionEnd, on.scrollTop] : [];
    main.className = shape;
    // Only what isn't already there is moved, since moving a field takes the cursor out of it.
    const kept = main.querySelector('.writing') === editor && parts.includes(editor) && main.children.length === parts.length;
    if (kept) parts.forEach((p, i) => { if (p !== editor) main.children[i].replaceWith(p); }); else main.replaceChildren(...parts);
    if (on && document.activeElement !== on && on.isConnected) { on.focus(); on.setSelectionRange?.(from, to); on.scrollTop = top; }
  }

  function add() { flush(); if (query) { query = ''; search.value = ''; load(); } edit(fresh()); arrange(); title.focus(); }
  function ask(kind) { flush(); asking = true; head.hidden = true; const f = passwordForm(kind, () => { asking = false; head.hidden = false; main.replaceChildren(); said.textContent = kind === 'remove' ? 'Password removed.' : 'Password set.'; load(); }, () => { asking = false; head.hidden = false; arrange(); }); main.className = 'one'; main.replaceChildren(f); f.querySelector('input').focus(); }

  async function load() {
    const mine = ++turn;
    const got = await call('notes', query);
    if (mine !== turn || !el.isConnected && turn > 1) return;
    ({ items, own } = got);
    if (got.state !== 'open') {
      // Nothing that was open stays on the screen or in the page.
      const lock = got.state === 'setup' ? 'setup' : 'unlock';
      if (asking) { asking = false; main.replaceChildren(); }
      clearTimeout(waiting); waiting = 0; open = null; form = ''; title.value = ''; area.value = '';
      head.hidden = true;
      nav.replaceChildren(h('h1', 'Notes'));
      main.className = 'one';
      if (got.state === 'damaged') main.replaceChildren(h('p.empty', 'Your notes couldn’t be opened. Unlock your system keychain, then try again. Nothing has been deleted.'), h('div.actions', h('button', { onclick: load }, 'Try again')));
      else if (!main.querySelector('.notelock')) { main.replaceChildren(passwordForm(lock, () => load().then(() => begin()))); if (el.contains(document.activeElement) || document.activeElement === document.body) main.querySelector('input').focus(); }
      return;
    }
    if (asking) return;
    if (main.querySelector('.notelock')) main.replaceChildren(); // Unlocked here, or in another window.
    head.hidden = false;
    // Changed in another window or on another device. What's being typed here goes first.
    if (open && !waiting) {
      const [it, at] = [open, typed];
      const now = await call('readNote', it.id);
      if (mine !== turn) return;
      if (it !== open || at !== typed) { /* Another one was opened, or more was typed, while this was being read. */ } else if (now?.gone) open = null;
      else if (now && (now.text !== open.text || (now.title !== open.title.trim() && now.kind !== 'journal'))) { const on = document.activeElement; edit(now); on?.focus(); }
    }
    arrange();
  }
  function begin(focus = true) { if (view === 'journal' && !open) pickDay(dayOf(), focus); }
  async function go(id) {
    const add1 = id === 'new';
    const to = add1 ? 'note' : id;
    if (!VIEWS[to]) return;
    await flush();
    if (to !== view) { open = null; form = ''; query = ''; search.value = ''; }
    view = to;
    app.section.notes = to;
    said.textContent = '';
    asking = false;
    await load();
    if (main.querySelector('.notelock')) { main.querySelector('input').focus(); return; } // It opens there afterwards.
    if (add1) add(); else begin();
  }

  load().then(() => begin(false));
  return { el, focus: () => (main.querySelector('.notelock input') ?? (open ? area : search)).focus(), go, update() {}, notes: load, destroy: flush };
}
