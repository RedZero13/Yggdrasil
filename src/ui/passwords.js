import { h, icon, iconButton, favicon, hostname, count } from './dom.js';
import { app, call } from './state.js';

const field = (label, props = {}) => h('input', { type: 'password', 'aria-label': label, placeholder: label, required: true, spellcheck: 'false', ...props });
const PROBLEM = { short: 'Use at least 8 characters.', wrong: 'That isn’t the current master password.', keychain: 'This computer has no system keychain, so a master password is needed.' };

/** Unlocks another manager, or says how to connect it. 1Password asks in its own window; Bitwarden's password goes straight to it. */
function managerForm(done) {
  const el = h('form.stack');
  call('passwords').then(({ state, manager }) => {
    if (state === 'missing') {
      el.replaceChildren(h('h2', `Connect ${manager.name}`), h('ol.steps', manager.steps.map((s) => h('li', s))), h('div.actions', h('button.primary', { type: 'button', onclick: () => call('go', manager.help, true) }, 'Show me how'), h('button', { type: 'button', onclick: () => el.replaceWith(managerForm(done)) }, 'Check again')));
      return;
    }
    const pass = manager.asks ? field(`${manager.name} master password`) : '';
    const problem = h('p.problem', { role: 'alert' });
    const button = h('button.primary', `Unlock ${manager.name}`);
    el.onsubmit = async (e) => {
      e.preventDefault();
      button.disabled = true;
      problem.textContent = '';
      const ok = await call('unlock', pass ? pass.value : '');
      button.disabled = false;
      if (ok) { done(); return; }
      problem.textContent = (await call('passwords')).manager?.problem || 'That didn’t work.';
      if (pass) pass.select();
    };
    el.replaceChildren(h('h2', `Unlock ${manager.name}`), h('p.help', manager.asks ? 'Handed to Bitwarden’s own tool and not kept.' : `${manager.name} will ask in its own window.`), pass, problem, h('div.actions', button));
    if (el.closest('[role="dialog"], .library')) (pass || button).focus(); // In Settings, choosing a manager shouldn’t move anyone.
  });
  return el;
}

/** Unlocks the vault, or sets it up on computers without a keychain. */
export function masterForm(state, done, vault = false) {
  if (!vault && app.settings['passwords.where'] !== 'here') return managerForm(done);
  const setup = state === 'setup';
  const first = field('Master password');
  const again = setup ? field('Repeat it') : '';
  const problem = h('p.problem', { role: 'alert' });
  const button = h('button.primary', setup ? 'Create' : 'Unlock');
  return h('form.stack', { onsubmit: async (e) => {
    e.preventDefault();
    problem.textContent = '';
    if (setup && first.value !== again.value) { problem.textContent = 'The two don’t match.'; return; }
    button.disabled = true;
    const result = setup ? await call('setMaster', first.value) : (await call(vault ? 'unlockVault' : 'unlock', first.value)) ? 'ok' : 'no';
    button.disabled = false;
    if (result === 'ok') { done(); return; }
    problem.textContent = PROBLEM[result] ?? 'That password isn’t right.';
    first.select();
  } }, h('h2', setup ? 'Create a master password' : 'Unlock passwords'),
  setup ? h('p.help', 'This computer has no system keychain, so your passwords need one of their own. It can’t be recovered if you forget it.') : '',
  first, again, problem, h('div.actions', button));
}

function editor(item, redraw) {
  const url = h('input', { type: 'text', 'aria-label': 'Website', placeholder: 'Website', value: item?.origin ?? '', required: true });
  const user = h('input', { type: 'text', 'aria-label': 'Username', placeholder: 'Username', value: item?.user ?? '' });
  const pass = h('input.secret', { type: 'text', 'aria-label': 'Password', placeholder: item ? 'New password (leave empty to keep it)' : 'Password', required: !item });
  const problem = h('p.problem', { role: 'alert' });
  const el = h('form.stack.edit', { onsubmit: async (e) => {
    e.preventDefault();
    if (await call('savePassword', { id: item?.id, url: url.value, user: user.value, pass: pass.value })) { el.remove(); redraw(); } else problem.textContent = 'Enter a website address, like example.com.';
  } }, url, user, pass, problem, h('div.actions', h('button.primary', 'Save'), h('button', { type: 'button', onclick: async () => { pass.value = await call('newPassword'); } }, 'Suggest'), h('button', { type: 'button', onclick: () => { el.remove(); redraw(); } }, 'Cancel')));
  return el;
}

function row(item, redraw, manager) {
  const name = hostname(item.origin);
  const meta = h('span.num', [item.leaked && 'Leaked, change it', item.weak && 'Too short', item.reused && 'Reused'].filter(Boolean).join(', '));
  const secret = h('span.num.secret', { hidden: true });
  const copy = iconButton('copy', `Copy the password for ${name}`, async () => {
    await call('copyPassword', item.id);
    copy.replaceChildren(icon('check'));
    setTimeout(() => copy.replaceChildren(icon('copy')), 1500);
  });
  const show = iconButton('eye', `Show the password for ${name}`, async () => {
    if (secret.hidden) secret.textContent = await call('password', item.id) ?? ''; else secret.textContent = '';
    secret.hidden = !secret.hidden;
    show.replaceChildren(icon(secret.hidden ? 'eye' : 'eye-off'));
  });
  const remove = iconButton('trash-2', `Delete the password for ${name}`, () => {
    if (remove.dataset.sure) call('removePassword', item.id);
    else { remove.dataset.sure = '1'; remove.replaceChildren('Delete?'); remove.classList.add('sure'); remove.onblur = () => { delete remove.dataset.sure; remove.classList.remove('sure'); remove.replaceChildren(icon('trash-2')); }; }
  });
  const el = h('div.row', h('button.link', { title: item.origin, onclick: () => call('go', item.origin, true) }, favicon(item.icon, item.origin), h('span.title', name), h('span.sub', item.user || 'No username')), meta, secret, copy, show,
    iconButton('pencil', `Edit the password for ${name}`, () => { const form = editor(item, redraw); el.replaceWith(form); form.querySelector('input').focus(); }), manager ? '' : remove);
  return el;
}

/** The Passwords view inside Library. */
export async function drawPasswords({ list, tools, search, query, redraw, current }) {
  const { state, master, items, never, manager } = await call('passwords');
  if (!current()) return;
  if (state === 'other') { search.hidden = true; list.replaceChildren(h('p.empty', 'An extension looks after your passwords. Open it from the toolbar.'), h('div.actions', h('button', { onclick: () => call('command', 'open.extensions') }, 'Extensions'))); return; }
  search.hidden = state !== 'open';
  if (state === 'damaged') { list.replaceChildren(h('p.empty', 'Your passwords couldn’t be opened. Unlock your system keychain, then try again. Nothing has been deleted.')); return; }
  if (state !== 'open') {
    // The same form stays, so nothing half typed is lost.
    const kind = `${manager?.id ?? 'here'}:${state}`;
    if (list.firstChild?.dataset?.kind === kind) return;
    const box = h('div', masterForm(state, () => { list.replaceChildren(); redraw(); }));
    box.dataset.kind = kind;
    list.replaceChildren(box);
    return;
  }
  const shown = items.filter((i) => !query || `${i.origin} ${i.user}`.toLowerCase().includes(query));
  list.replaceChildren(...shown.map((i) => row(i, redraw, manager)), shown.length ? '' : h('p.empty', query ? `Nothing matches “${query}”.` : manager ? `${manager.name} has no sign-ins for websites yet.` : 'Sign in somewhere and Yggdrasil will offer to save it, or import a CSV from another browser or password manager.'),
    ...(never.length && !query ? [h('h3', 'Never save here'), ...never.map((o) => h('div.row', h('span.title', hostname(o)), iconButton('x', `Offer to save on ${hostname(o)} again`, () => call('allowPassword', o))))] : []));
  const note = h('span.help', { role: 'status' });
  if (manager) note.textContent = `In ${manager.name}`;
  tools.replaceChildren(note, h('button', { onclick: () => { const form = editor(null, redraw); list.prepend(form); form.querySelector('input').focus(); } }, 'Add'),
    manager ? '' : h('button', { onclick: async () => {
      const n = await call('importPasswords');
      if (n === null) return;
      await redraw();
      tools.prepend(h('span.help', { role: 'status' }, n < 0 ? 'That file isn’t a password export.' : `${count(n, 'password')} imported. Delete the file: it isn’t encrypted.`));
    } }, 'Import'),
    items.length && !manager ? h('button', { onclick: async (e) => {
      e.currentTarget.disabled = true;
      note.textContent = 'Checking…';
      const n = await call('checkLeaks');
      await redraw();
      tools.prepend(h('span.help', { role: 'status' }, n === null ? 'Couldn’t check. Try again when you’re online.' : n ? `${count(n, 'password')} found in known leaks. Change ${n === 1 ? 'it' : 'them'} first.` : 'None of your passwords are in a known leak.'));
    }, title: 'Asks Have I Been Pwned. It’s sent the first 5 characters of each password’s fingerprint, never a password or a site.' }, 'Check for leaks') : '',
    items.length && !manager ? h('button', { onclick(e) {
      if (e.currentTarget.dataset.sure) { call('exportPasswords'); redraw(); } else { e.currentTarget.dataset.sure = '1'; e.currentTarget.textContent = 'Export anyway'; note.textContent = 'Anyone who opens the file can read every password.'; }
    } }, 'Export') : '', master ? h('button', { onclick: () => call('lock') }, 'Lock') : '');
}

/** The master password controls in Settings. */
export function passwordSettings() {
  const wrap = h('div');
  const note = h('p.help', { role: 'status' });
  const draw = async () => {
    const { master, state, manager } = await call('passwords');
    const kind = `${manager?.id}:${state}`;
    if (manager && wrap.dataset.kind === kind && state !== 'open') return;
    wrap.dataset.kind = kind;
    if (manager) { wrap.replaceChildren(state === 'open' ? h('p.help', `${manager.name} is connected.`) : state === 'other' ? h('p.help', 'Add your manager’s extension: Bitwarden, Proton Pass, Dashlane, LastPass and others are in the Chrome Web Store. Yggdrasil won’t offer to save, so the two don’t argue.') : managerForm(draw)); return; }
    const edit = (kind) => {
      const old = master ? field('Current master password') : '';
      const next = kind === 'remove' ? '' : field('New master password');
      const again = kind === 'remove' ? '' : field('Repeat it');
      const problem = h('p.problem', { role: 'alert' });
      wrap.replaceChildren(h('form.stack.master', { onsubmit: async (e) => {
        e.preventDefault();
        if (kind !== 'remove' && next.value !== again.value) { problem.textContent = 'The two don’t match.'; return; }
        const r = kind === 'remove' ? await call('removeMaster', old.value) : await call('setMaster', next.value, old ? old.value : undefined);
        if (r !== 'ok') { problem.textContent = PROBLEM[r]; return; }
        note.textContent = kind === 'remove' ? 'Master password removed.' : 'Master password set.';
        draw();
      } }, h('h3', { remove: 'Remove master password', set: 'Set a master password', change: 'Change master password' }[kind]),
      kind === 'remove' ? '' : h('p.help', 'Yggdrasil asks for it whenever your passwords are locked. It can’t be recovered if you forget it.'), old, next, again, problem,
      h('div.actions', h('button.primary', kind === 'remove' ? 'Remove' : 'Save'), h('button', { type: 'button', onclick: draw }, 'Cancel'))));
      wrap.querySelector('input').focus();
    };
    wrap.replaceChildren(h('div.setting', h('div', h('span.label', 'Master password'), h('p.help', master ? 'Asked for before passwords can be used.' : state === 'setup' ? 'Needed on this computer, which has no system keychain.' : 'Your system keychain protects passwords now. A master password also protects them from someone using your unlocked computer.')),
      h('div.actions', master ? [h('button', { onclick: () => edit('change') }, 'Change'), h('button', { onclick: () => edit('remove') }, 'Remove')] : h('button', { onclick: () => edit('set') }, 'Set'))));
  };
  draw();
  return Object.assign(h('div.stack.manager', wrap, h('p.help', window.ygg.mac ? 'Apple Passwords and Google Password Manager only connect to browsers Apple and Google approve. Until then, you can bring their passwords in with Import.' : 'Google Password Manager only connects to Chrome. You can bring its passwords in with Import.'), note, h('div.actions', h('button', { onclick: () => call('command', 'open.passwords') }, 'See all passwords'))), { redraw: () => { if (app.settings['passwords.where'] !== 'here' || !wrap.querySelector('.master')) draw(); } });
}
