import { h, count } from './dom.js';
import { app, call } from './state.js';
import { qr } from '../shared/qr.js';

const PLACES = [
  ['here', 'This computer', 'Your other devices sync over your own Wi-Fi whenever this computer is on. Nothing leaves your home.'],
  ['folder', 'A folder that syncs itself', 'iCloud Drive, Dropbox, Google Drive or Syncthing carry the locked file between your computers.'],
  ['web', 'A server of yours', 'Nextcloud or any WebDAV folder, or Yggdrasil’s own small sync server.'],
];
const ago = (t) => { const m = Math.round((Date.now() - t) / 60_000); return m < 1 ? 'just now' : m < 60 ? count(m, 'minute') + ' ago' : m < 1440 ? count(Math.round(m / 60), 'hour') + ' ago' : count(Math.round(m / 1440), 'day') + ' ago'; };
const input = (label, props = {}) => h('input', { type: 'text', 'aria-label': label, placeholder: label, spellcheck: 'false', autocomplete: 'off', ...props });

export function drawing(text, label = 'QR code that connects a phone. The code below it does the same.') {
  const grid = qr(text);
  const n = grid.length + 8;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', `0 0 ${n} ${n}`);
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', label);
  const path = document.createElementNS(svg.namespaceURI, 'path');
  path.setAttribute('d', grid.flatMap((r, y) => r.flatMap((on, x) => (on ? [`M${x + 4} ${y + 4}h1v1h-1z`] : []))).join(''));
  svg.append(path);
  return h('div.qr', svg);
}

/** Asks where, or for another device's code. */
function setup(done) {
  let kind = 'here';
  let joining = false;
  const problem = h('p.problem', { role: 'alert' });
  const code = input('Code from the other device', { type: 'text' });
  const url = input('Address, like https://cloud.example/dav/files/me');
  const user = input('User name, if it has one');
  const pass = input('Password, if it has one', { type: 'password' });
  const web = h('div.stack', url, user, pass);
  const folder = h('span.help');
  let dir = '';
  const pick = h('div.actions', h('button', { type: 'button', onclick: async () => { const d = await call('syncFolder'); if (d) { dir = d; folder.textContent = d; } } }, 'Choose folder'), folder);
  const go = h('button.primary');
  const radios = PLACES.map(([id, label, help]) => {
    const r = h('input', { type: 'radio', name: 'sync-place', value: id, checked: id === kind, 'aria-describedby': `sync-${id}`, onchange: () => { kind = id; draw(); } });
    return [id, h('label.place', r, h('span', h('span.label', label), h('span.help', { id: `sync-${id}` }, help)))];
  });
  const linked = h('label.place', h('input', { type: 'radio', name: 'sync-place', value: 'link', 'aria-describedby': 'sync-link', onchange: () => { kind = 'link'; draw(); } }), h('span', h('span.label', 'The address in the code'), h('span.help', { id: 'sync-link' }, 'Codes copied with “Copy for another computer” already hold it.')));
  const places = h('fieldset.places', h('legend', ''), linked, radios.map(([, el]) => el));
  const tab = (on, text) => h('button', { type: 'button', onclick: () => { joining = on; kind = on ? 'link' : 'here'; places.querySelector(`[value="${kind}"]`).checked = true; draw(); if (on) code.focus(); } }, text);
  const [fresh, join] = [tab(false, 'Start here'), tab(true, 'Join another device')];
  const draw = () => {
    fresh.setAttribute('aria-pressed', String(!joining));
    join.setAttribute('aria-pressed', String(joining));
    code.hidden = !joining;
    code.required = joining;
    places.firstChild.textContent = joining ? 'Where is it kept?' : 'Where should it be kept?';
    linked.hidden = !joining;
    radios[0][1].hidden = joining;
    web.hidden = kind !== 'web';
    url.required = kind === 'web';
    pick.hidden = kind !== 'folder';
    go.textContent = joining ? 'Join' : 'Start syncing';
    problem.textContent = '';
  };
  draw();
  return h('form.stack', { onsubmit: async (e) => {
    e.preventDefault();
    if (kind === 'folder' && !dir) { problem.textContent = 'Choose a folder first.'; return; }
    go.disabled = true;
    problem.textContent = '';
    const r = await call('startSync', { ...(kind !== 'link' && { kind }), dir, url: url.value, user: user.value, pass: pass.value, join: joining ? code.value : '' }).catch(() => 'That didn’t work.');
    go.disabled = false;
    if (r) problem.textContent = r; else done();
  } }, h('div.segments', { role: 'group', 'aria-label': 'Set up sync' }, fresh, join), code, places, pick, web, problem, h('div.actions', go));
}

function invite(done) {
  const el = h('section.source-card', { 'aria-labelledby': 'invite-h' }, h('h3', { id: 'invite-h' }, 'Add a device'));
  call('syncInvite').then((i) => {
    if (!i) return;
    if (i.kind === 'here' && !i.link) { el.append(h('p.help', 'This computer isn’t on a home or office network right now. Connect to Wi-Fi, then try again.'), h('div.actions', h('button', { onclick: done }, 'Done'))); return; }
    const text = i.link || i.code;
    const copied = h('span.help', { role: 'status' });
    el.append(h('p.help', i.link ? 'Scan this with Yggdrasil on your phone, or copy the code to another computer.' : 'On the other computer, choose Join another device, enter this code and pick the same folder.'),
      i.link ? drawing(i.link) : '', h('p.code', i.code),
      h('p.help', 'Anyone with this code can read everything you sync. Only show it to your own devices.'),
      h('div.actions', h('button', { onclick: async () => { await navigator.clipboard.writeText(text); copied.textContent = 'Copied'; } }, i.link ? 'Copy for another computer' : 'Copy code'), h('button', { onclick: done }, 'Done'), copied));
  });
  return el;
}

export function syncSettings() {
  const el = h('div.sync');
  let showing = null;
  const draw = async () => {
    const s = await call('sync');
    const kind = JSON.stringify([s.on, showing]);
    if (!s.on) {
      if (el.dataset.kind === kind) return; // Someone is filling in the form.
      el.dataset.kind = kind;
      el.replaceChildren(h('p.help', 'Your devices share one locked file. It’s encrypted before it leaves this computer, with a code only your devices have, so whoever stores it can’t read it. Off until you turn it on.'), s.problem ? h('p.problem', { role: 'status' }, s.problem) : '', setup(() => { showing = 'invite'; draw(); }));
      return;
    }
    if (el.dataset.kind === kind && showing) return;
    if (el.contains(document.activeElement) && document.activeElement.matches('input')) return;
    el.dataset.kind = kind;
    const where = { here: `This computer${s.place.at ? `, at ${s.place.at}` : ''}`, folder: s.place.at, web: s.place.at }[s.place.kind];
    const name = input('Name of this computer', { value: s.name, maxlength: 60, onchange: () => call('nameDevice', name.value) });
    const off = (everywhere, label, sure) => { const b = h('button', { onclick: async () => {
      if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = sure; return; }
      const r = await call('stopSync', everywhere);
      if (r) { problem.textContent = r; b.textContent = label; delete b.dataset.sure; } else { showing = null; draw(); }
    } }, label); return b; };
    const problem = h('p.problem', { role: 'status' }, s.problem);
    el.replaceChildren(
      showing === 'invite' ? invite(() => { showing = null; draw(); }) : '',
      h('div.setting', h('div', h('span.label', s.busy ? 'Syncing…' : s.last ? `Synced ${ago(s.last)}` : 'Not synced yet'), h('p.help', where), problem), h('div.actions', h('button', { onclick: () => call('syncNow') }, 'Sync now'))),
      h('div.setting', h('div', h('span.label', 'This computer’s name')), name),
      h('h3', 'Other devices'),
      ...s.others.map((d) => h('div.row', h('span.title', d.name), h('span.num', ago(d.at)), h('button', { 'aria-label': `Remove ${d.name} from the list`, onclick: () => call('forgetDevice', d.id) }, 'Remove'))),
      s.others.length ? h('p.help', 'Removing a device takes it off the list, but it still has the code. To shut it out, turn sync off everywhere and start again.') : h('p.help', 'None yet.'),
      h('div.actions', showing === 'invite' ? '' : h('button.primary', { onclick: () => { showing = 'invite'; draw(); } }, 'Add a device'), off(false, 'Turn off here', 'Turn off?'), off(true, 'Turn off everywhere', 'Turn off everywhere?')),
      s.safe ? '' : h('p.help', 'This computer has no system keychain, so the sync code is kept in Yggdrasil’s own folder and passwords aren’t synced.'),
      app.settings['passwords.where'] !== 'here' ? h('p.help', 'Your passwords live in another manager, which syncs them itself.') : '');
  };
  draw();
  return Object.assign(el, { redraw: draw });
}

/** The Other devices view inside Library. */
export async function drawDevices({ list, query, current }) {
  const s = await call('sync');
  if (!current()) return;
  if (!s.on) { list.replaceChildren(h('p.empty', 'Turn on Sync to see the tabs you have open on your phone and other computers.'), h('div.actions', h('button', { onclick: () => call('command', 'open.sync') }, 'Set up Sync'))); return; }
  const shown = s.others.map((d) => ({ ...d, tabs: d.tabs.filter((t) => !query || `${t.title} ${t.url}`.toLowerCase().includes(query)) }));
  list.replaceChildren(...shown.flatMap((d) => [h('h3', `${d.name}, ${ago(d.at)}`), ...d.tabs.map((t) => h('div.row', h('button.link', { title: t.url, onclick: () => call('go', t.url, true) }, h('span.title', t.title), h('span.sub', new URL(t.url).host))))]),
    shown.some((d) => d.tabs.length) ? '' : h('p.empty', query ? `Nothing matches “${query}”.` : 'No tabs from other devices yet.'));
}
