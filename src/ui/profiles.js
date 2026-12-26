import { h, iconButton } from './dom.js';
import { app, call } from './state.js';

const HUES = [168, 25, 60, 95, 145, 205, 255, 300, 345];

export function profileSettings() {
  const rows = h('div.sources');
  const note = h('p.help', { role: 'status' });
  const say = (text) => { note.textContent = text; };
  const draw = async () => {
    const all = await call('profiles');
    rows.replaceChildren(...all.map((p) => {
      const name = h('input', { type: 'text', value: p.name, 'aria-label': `Name of ${p.name}`, maxlength: 40, onchange: async () => { if (await call('editProfile', p.id, { name: name.value })) say('Renamed.'); draw(); } });
      const remove = iconButton('trash-2', `Remove ${p.name}`, async () => {
        if (!remove.dataset.sure) { remove.dataset.sure = '1'; say(`Remove ${p.name}, with its bookmarks, passwords and history? Choose remove again. It goes to your bin.`); return; }
        const r = await call('removeProfile', p.id);
        say(r === true ? `${p.name} is in your bin.` : r);
        draw();
      });
      return h('section.profile', { 'aria-label': p.name }, h('span.dot', { style: `--n:${p.hue ?? 168}` }), name, p.current ? h('p.help', 'This one') : p.running ? h('p.help', 'Open') : '',
        h('div.actions', p.current ? '' : h('button', { 'aria-label': `${p.running ? 'Show' : 'Open'} ${p.name}`, onclick: () => { call('openProfile', p.id); setTimeout(draw, 3000); } }, p.running ? 'Show' : 'Open'), p.current || p.id === 'main' || p.running ? '' : remove));
    }));
  };
  const name = h('input', { type: 'text', 'aria-label': 'Name for the new profile', placeholder: 'Work, Family', maxlength: 40, required: true });
  const same = h('input', { type: 'checkbox', checked: true });
  draw();
  return h('div', h('p.help', 'Each profile has its own bookmarks, passwords, history, extensions and settings, and runs apart from the others. To keep only sign-ins separate, a world with Separate sign-ins is lighter.'), rows, note,
    h('h3', 'New profile'), h('form', { onsubmit: async (e) => {
      e.preventDefault();
      const n = (await call('profiles')).length;
      if (await call('addProfile', { name: name.value, hue: HUES[n % HUES.length], settings: same.checked })) { say(`${name.value} is opening in its own window.`); name.value = ''; setTimeout(draw, 3000); draw(); }
    } }, h('div.actions', name, h('button.primary', 'Create')), h('label.check', same, 'Start with the settings I have now')),
    app.updates.phase === 'ready' ? h('p.help', 'An update is waiting. It installs once every profile is closed.') : '');
}
