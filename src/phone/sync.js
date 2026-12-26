import { h, icon, iconButton } from '/ui/dom.js';
import { readPairing } from '/shared/sync.js';
import { isApple, settings, sync } from './state.js';
import { question, sheet, toast } from './sheet.js';
import { ago } from './panels.js';

const field = (label, props = {}) => { const id = `f-${label.replace(/\W+/g, '')}`; const input = h('input', { type: 'text', id, autocapitalize: 'none', autocomplete: 'off', spellcheck: 'false', ...props }); return [input, h('div.stack.tight', h('label', { for: id }, label), input)]; };

export function openSync() {
  const s = sheet('Sync', (body, me) => { if (sync.isOn) running(body); else if (!body.querySelector('form')) setup(body, me); }, { full: true });
  s.live = true;
}

/** A code that arrived as a link, from the phone's own camera app for instance. Always asked about, as any page can hold such a link. */
export async function joinWith(text) {
  const told = readPairing(text);
  if (!told?.place) { openSync(); toast('That sync code isn’t complete.'); return; }
  if (sync.isOn) { openSync(); toast('This phone already syncs. Turn it off first to join another.'); return; }
  if (await question('Join these devices?', `Your bookmarks, tasks and open tabs will be shared through ${new URL(told.place.url).host}. Only go on if this code came from your own device.`, [['no', 'Cancel'], ['yes', 'Join', 'primary']]) !== 'yes') return;
  const problem = await sync.setUp({ join: text });
  toast(problem || 'This phone is now in sync.');
  if (!problem) openSync();
}

function setup(body, s) {
  const problem = h('p.problem', { role: 'alert' });
  const busy = h('p.help', { role: 'status' });
  const [code, codeBox] = field('Code from your computer', { autocapitalize: 'characters' });
  const [url, urlBox] = field('Server address', { inputmode: 'url', placeholder: 'https://cloud.example/dav/files/me' });
  const [user, userBox] = field('User name, if it has one', { autocomplete: 'username' });
  const [pass, passBox] = field('Password, if it has one', { type: 'password', autocomplete: 'current-password' });
  const start = async (o) => {
    problem.textContent = ''; busy.textContent = 'Connecting…';
    const said = await sync.setUp(o).catch((err) => err.message);
    busy.textContent = '';
    if (said) { problem.textContent = said; return; }
    body.replaceChildren(); s.draw(); toast('This phone is now in sync.');
  };
  const more = h('details', h('summary', 'Type the code, or use a server'),
    h('form.stack', { onsubmit(e) {
      e.preventDefault();
      const join = code.value.trim(); const at = url.value.trim();
      if (!join && !at) { problem.textContent = 'Enter the code from your computer, or the address of a server to start with.'; return; }
      start({ join, ...(at && { kind: 'web', url: at, user: user.value.trim(), pass: pass.value }) });
    } }, codeBox, h('p.help', 'If your devices sync through Nextcloud or another server, say where. To start with this phone, leave the code empty.'), urlBox, userBox, passBox, h('div.actions', h('button.primary', 'Connect'))));
  body.replaceChildren(
    h('p.help', 'Your devices share one file, encrypted with a code that only they have. Whoever stores it can’t read it.'),
    h('ol.steps', h('li', 'On your computer, open Yggdrasil’s Settings, then Sync.'), h('li', 'Choose Start syncing, then Add a device.'), h('li', 'Scan the picture it shows.')),
    h('div.answers', h('button.primary', { onclick: () => import('./scan.js').then((m) => m.scan((text) => start({ join: text }))) }, icon('qr-code', 20), 'Scan code')), busy, problem, more);
}

const KINDS = [['bookmarks', 'Bookmarks, collections and saved for later'], ['tasks', 'Tasks and the note'], ['notes', 'Notes, memos and journal'], ['tabs', 'Open tabs'], ['settings', 'Look, Home and reading settings'], ['apps', 'Reading places and lists from apps'], ['history', 'History, the last 60 days']];
function running(body) {
  const { on, busy, problem, last, name, others, host } = sync.status();
  if (!on || (body.contains(document.activeElement) && document.activeElement.matches('input[type="text"]'))) return;
  const at = document.activeElement?.id;
  body.replaceChildren(
    h('div.setting', h('span', h('span.label', busy ? 'Syncing…' : last ? `Synced ${ago(last)}` : 'Not synced yet'), h('span.help', `Kept at ${host}`), h('span.problem', { role: 'status' }, problem)), h('button.act', { id: 'sync-now', onclick: () => sync.now() }, 'Sync now')),
    h('div.setting', h('label.label', { for: 'sync-name' }, 'This phone’s name'), h('input', { id: 'sync-name', type: 'text', value: name, maxlength: 60, onchange() { sync.store.data.name = this.value.trim(); sync.store.save(); sync.soon(500); } })),
    h('h2', 'Other devices'),
    ...others.map((d) => h('div.row', h('span.item', icon(d.kind === 'phone' ? 'smartphone' : 'monitor', 20), h('span.words', h('span.title', { translate: 'no' }, d.name), h('span.sub', ago(d.at)))), iconButton('x', `Remove ${d.name} from the list`, () => sync.forget(d.id).catch(() => toast('That didn’t work. Try again when you’re online.'))))),
    others.length ? '' : h('p.empty', 'None yet.'),
    h('h2', 'What to sync'),
    ...KINDS.map(([k, label]) => h('label.setting', h('span.label', { id: `k-${k}` }, label), h('input.switch', { id: `ks-${k}`, type: 'checkbox', role: 'switch', 'aria-labelledby': `k-${k}`, checked: settings.get(`sync.${k}`), onchange(e) { settings.set(`sync.${k}`, e.target.checked); } }))),
    h('p.help', isApple ? 'Passwords don’t sync to phones. Your phone’s own password manager fills them in: Apple’s, 1Password, Bitwarden or another you’ve chosen in its settings.' : 'Passwords don’t sync to phones. Your phone’s own password manager fills them in: Google’s, 1Password, Bitwarden or another you’ve chosen in Android’s settings.'),
    h('div.actions', h('button', { id: 'sync-off', onclick: async () => { if (await question('Stop syncing on this phone?', 'Everything already here stays. Your other devices carry on.', [['no', 'Cancel'], ['yes', 'Stop', 'danger']]) === 'yes') { await sync.stop(); body.replaceChildren(); } } }, 'Stop syncing')));
  if (at) document.getElementById(at)?.focus();
}
