import { h, icon, iconButton, count } from './dom.js';
import { app, call } from './state.js';
import { passwordSettings } from './passwords.js';
import { syncSettings } from './sync.js';
import { extensionSettings } from './extensions.js';
import { profileSettings } from './profiles.js';
import { importSettings } from './import.js';
import { SECTIONS, PRESETS, BAR_BUTTONS } from '/shared/settings.js';
import { voices } from './speak.js';
import { NAME, TAGLINE, MAKER, MAKER_PLACE, MAKER_SITE, MAKER_EMAIL } from '/shared/about.js';
import { BUILT_IN, isWholeList } from '/shared/filter-lists.js';
import { accelerator, prettyKey } from '/shared/keys.js';
import { locale } from '/shared/language.js';

const { ygg } = window;
const set = (key, value) => call('set', key, value);

function control(item, id) {
  const value = app.settings[item.key];
  switch (item.type) {
    case 'toggle': return h('input.switch', { type: 'checkbox', role: 'switch', id, checked: value, onchange() { set(item.key, this.checked); } });
    case 'choice':
      if (item.options.length <= 3) return h('div.segments', { role: 'radiogroup', 'aria-labelledby': `${id}-l` }, item.options.map((o) => h('label', h('input', { type: 'radio', name: id, checked: o.value === value, onchange: () => set(item.key, o.value) }), h('span', o.label))));
      return h('select', { id, onchange() { set(item.key, item.options[this.selectedIndex].value); } }, item.options.map((o) => h('option', { selected: o.value === value }, o.label)));
    case 'engine': return h('select', { id, onchange() { set(item.key, this.value); } }, app.engines.map((e) => h('option', { value: e.id, selected: e.id === value }, e.name)));
    case 'range': case 'hue': {
      const unit = item.unit ? `${item.unit === '%' ? '' : ' '}${item.unit}` : '';
      const out = h('output', `${value}${unit}`);
      return h('div.slide', h(`input${item.type === 'hue' ? '.hue' : ''}`, { type: 'range', id, min: item.min, max: item.max, step: item.step ?? 1, value, [item.key === 'look.scale' ? 'onchange' : 'oninput']() { out.value = `${this.value}${unit}`; set(item.key, Number(this.value)); } }), out);
    }
    case 'buttons': return buttons();
    case 'voice': {
      const list = h('select', { id, onchange() { set(item.key, this.value); } });
      const fill = () => list.replaceChildren(h('option', { value: '' }, 'Best match for the page'), ...voices().map((v) => h('option', { value: v.voiceURI, selected: v.voiceURI === value }, `${v.name} (${v.lang})`)));
      fill();
      speechSynthesis.addEventListener('voiceschanged', fill, { once: true });
      return list;
    }
    case 'line': return h('input', { type: 'text', id, value, placeholder: item.placeholder, spellcheck: 'false', onchange() { set(item.key, this.value.trim()); } });
    case 'text': return h('textarea', { id, value, rows: 4, placeholder: item.placeholder, spellcheck: 'false', ...(item.key === 'shields.custom' && { onpaste: pasteFilters }),
      async oninput() { const ok = await set(item.key, this.value); this.setCustomValidity(ok ? '' : 'This is too long to save here.'); this.reportValidity(); } });
    default: return '';
  }
}

/** Which buttons sit in the toolbar, and in what order. */
function buttons() {
  const el = h('div.chooser');
  const draw = () => {
    const on = app.settings['bar.items'];
    const save = (next) => { app.settings['bar.items'] = next; set('bar.items', next); draw(); };
    const swap = (i, j) => { const n = [...on]; [n[i], n[j]] = [n[j], n[i]]; save(n); };
    const row = ([id, , glyph, label]) => {
      const i = on.indexOf(id);
      return h('div.row', h('label', h('input', { type: 'checkbox', checked: i >= 0, onchange: () => save(i >= 0 ? on.filter((x) => x !== id) : [...on, id]) }), icon(glyph), h('span.title', label)),
        i > 0 && iconButton('arrow-up', `Move ${label} left`, () => swap(i, i - 1)), i >= 0 && i < on.length - 1 && iconButton('arrow-down', `Move ${label} right`, () => swap(i, i + 1)));
    };
    el.replaceChildren(...on.map((id) => BAR_BUTTONS.find((b) => b[0] === id)).map(row), ...BAR_BUTTONS.filter((b) => !on.includes(b[0])).map(row));
  };
  draw();
  return el;
}

const wears = (look) => Object.entries(look).every(([k, v]) => app.settings[k] === v);
function presets() {
  return h('div.presets', { role: 'group', 'aria-label': 'Ready-made looks' }, PRESETS.map(([name, look]) => h('button', { 'aria-pressed': String(wears(look)), onclick: async () => { for (const [k, v] of Object.entries(look)) await set(k, v); }, style: `--n:${look['look.hue']};--t:${look['look.tint'] / 100}`, class: look['look.frame'] },
    h('span.sample', { 'aria-hidden': 'true' }, h('i'), h('b')), name)));
}

const say = (el, text) => { el.textContent = text; };

/** A whole list or a link to one becomes an added list. Anything shorter is pasted as usual. */
function pasteFilters(e) {
  const text = e.clipboardData.getData('text/plain');
  const url = /^\s*https?:\/\/\S+\s*$/.test(text) && text.trim();
  if (!url && !isWholeList(text)) return;
  e.preventDefault();
  this.closest('.content').querySelector('.lists').add(url ? { url } : { text });
}

/** Filter lists the user added, and the ways to add one. */
function filterLists() {
  const rows = h('div');
  const note = h('p.help', { role: 'status' });
  const link = h('input', { type: 'text', placeholder: 'https://example.org/list.txt', 'aria-label': 'Address of a filter list', spellcheck: 'false', required: true });
  const el = h('section.lists', { 'aria-labelledby': 'lists-h' }, h('h3', { id: 'lists-h' }, 'Added lists'), rows,
    h('form.actions', { onsubmit: async (e) => { e.preventDefault(); if (await el.add({ url: link.value })) link.value = ''; } }, link, h('button', 'Add'), h('button', { type: 'button', onclick: () => el.add({ file: true }) }, 'Choose a file')), note);
  const draw = async () => {
    const all = await call('filterLists');
    rows.replaceChildren(...all.map((l) => {
      const id = `list-${l.id}`;
      const covered = BUILT_IN[l.title] && app.settings[`shields.${BUILT_IN[l.title]}`];
      return h('div.setting', h('div', h('label.label', { for: id }, l.title), h('p.help', `${count(l.rules, 'rule')}. ${l.url ? `Refreshed from ${new URL(l.url).host}.` : 'Saved on this computer.'}${covered ? ' Shields already includes this list.' : ''}`)),
        h('div.actions', iconButton('trash-2', `Remove ${l.title}`, async () => { await call('removeFilterList', l.id); say(note, `${l.title} removed.`); draw(); }),
          h('input.switch', { id, type: 'checkbox', role: 'switch', checked: l.on, onchange() { call('turnFilterList', l.id, this.checked); } })));
    }), all.length ? '' : h('p.help', 'None yet. Shields already includes EasyList, EasyPrivacy and uBlock Origin’s lists.'));
  };
  el.add = async (from) => {
    say(note, from.url ? 'Downloading…' : 'Adding…');
    const r = await call('addFilterList', from);
    say(note, typeof r === 'string' ? r : r ? `${r.title} added.` : '');
    await draw();
    note.scrollIntoView({ block: 'nearest' });
    return typeof r === 'object';
  };
  draw();
  return el;
}

let pushes = null; // The same for sites that can send notifications.
let stay = null; // Redraws the list of sites that keep running, while it's on screen.

function extras(id) {
  const note = h('p.help', { role: 'status' });
  if (id === 'shields') {
    call('filtersUpdated').then((t) => say(note, `Filter lists from ${new Date(t).toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric' })}`));
    return h('div.stack', filterLists(), h('div.actions', h('button', { onclick: async (e) => {
      const b = e.currentTarget;
      b.disabled = true;
      say(note, 'Refreshing…');
      say(note, (await call('refreshFilters')) ? 'Filter lists are up to date.' : 'Couldn’t download every list. Check your connection and try again. The current lists still work.');
      b.disabled = false;
    } }, 'Refresh filter lists'), note));
  }
  if (id === 'speech') {
    const size = h('p.help');
    const gone = h('button', { onclick: async () => { await call('forgetSpeech'); await look(); say(note, 'Downloaded languages deleted.'); } }, 'Delete downloaded speech languages');
    const look = async () => { const n = await call('speechKept'); gone.disabled = !n; size.textContent = n ? `Languages downloaded for speech take ${Math.round(n / 1e6)} MB.` : 'No languages are downloaded for speech yet.'; };
    look();
    return h('div.stack', size, h('div.actions', gone, note), h('p.help', 'Speech models by NVIDIA (CC BY 4.0), Meta (Apache 2.0) and Silero (MIT), run with sherpa-onnx (Apache 2.0).'));
  }
  if (id === 'notify') {
    const list = h('div.rows');
    stay = async () => {
      const sites = await call('stay');
      list.replaceChildren(...(sites.length ? sites.map((s) => h('div.row', h('span.title', s.title), h('span.num', s.host), h('button.quiet', { 'aria-label': `Stop keeping ${s.title} running`, onclick: () => call('stopStay', s.host) }, 'Stop'))) : [h('p.help', 'None yet. Open a site you get messages on, press the shield in the address bar and turn on “Keep running for messages”.')]));
    };
    stay();
    const senders = h('div.rows');
    pushes = async () => {
      const sites = await call('push');
      senders.replaceChildren(...(sites.length ? sites.map((s) => h('div.row', h('span.title', { translate: 'no' }, s.host), h('button.quiet', { 'aria-label': `Stop notifications from ${s.host}`, onclick: () => call('dropPush', s.host) }, 'Stop'))) : [h('p.help', 'None yet. A site shows up here once you’ve allowed its notifications.')]));
    };
    pushes();
    return h('div.stack', h('h3', 'Sites that can send notifications'), h('p.help', 'Even with none of their pages open, while Yggdrasil is running.'), senders, h('h3', 'Sites that keep running'), h('p.help', 'Messages from these arrive with no tab or window open. Yggdrasil then stays in the menu bar, Dock or tray until you quit it.'), list);
  }
  if (id === 'updates') {
    const button = h('button');
    const show = () => {
      const { phase, version, percent, error, supported } = app.updates;
      say(note, !supported ? 'This copy was built from source, so update it the same way.' : {
        idle: '', checking: 'Checking…', current: 'You have the latest version.', downloading: `Downloading version ${version}, ${percent}%`,
        ready: `Version ${version} is ready. It installs when you quit, or restart now.`, error,
      }[phase]);
      button.textContent = phase === 'ready' ? 'Restart now' : 'Check for updates';
      button.disabled = !supported || phase === 'checking' || phase === 'downloading';
      button.onclick = () => (app.updates.phase === 'ready' ? call('command', 'app.restart') : call('checkUpdates'));
    };
    show();
    return h('div.stack', h('p.help', `Yggdrasil ${app.version}, Chromium ${app.chrome}${app.updates.engineDate ? `, with security fixes up to ${new Date(app.updates.engineDate).toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric' })}` : ''}. ${app.updates.edition === 'video' ? 'This build can play protected video.' : 'This build can’t play protected video.'}`), Object.assign(h('div.actions', button, note), { refresh: show }));
  }
  if (id === 'about') {
    return h('div.about', h('img', { src: 'mark.svg', alt: '', width: 88, height: 88 }), h('div', h('p.name', NAME), h('p.tagline', TAGLINE)),
      h('dl', h('dt', 'Version'), h('dd', app.version), h('dt', 'Engine'), h('dd', `Chromium ${app.chrome}`),
        h('dt', 'Licence'), h('dd', 'Mozilla Public License 2.0')),
      h('div.maker', h('img', { src: 'terratales.webp', alt: 'Terratales Media Entertainment', width: 116, height: 116 }),
        h('div', h('p.help', 'Made by'), h('p.company', MAKER), h('p', MAKER_PLACE),
          h('p.contact', h('button.link', { onclick: () => call('go', MAKER_SITE, true) }, new URL(MAKER_SITE).host), h('span.pick', MAKER_EMAIL)))),
      h('p.help', `© 2026 ${MAKER}`));
  }
  if (id === 'home') {
    const drop = h('button', { onclick: async () => { const r = await call('choosePicture'); if (r === null) say(note, 'That picture couldn’t be opened.'); } }, app.picture ? 'Change picture' : 'Choose a picture');
    return h('div.actions', drop, note);
  }
  if (id === 'passwords') return passwordSettings();
  if (id === 'sync') return syncSettings();
  if (id === 'extensions') return extensionSettings();
  if (id === 'import') return importSettings();
  if (id === 'profiles') return profileSettings();
  if (id === 'privacy') {
    const since = h('select', { 'aria-label': 'Time range for history' }, h('option', { value: '3600000' }, 'Last hour'), h('option', { value: '86400000' }, 'Last day'), h('option', { value: '0' }, 'All time'));
    const video = h('p.help', { role: 'status' });
    const again = h('button', { onclick: () => (app.drm.phase === 'restart' ? call('command', 'app.relaunch') : call('retryDrm')) });
    const show = () => {
      const { supported, phase } = app.drm;
      const words = { off: '', restart: 'Protected video starts working after a restart.', busy: 'Downloading Widevine…', ready: 'Protected video is ready.', error: 'Couldn’t download Widevine from Google.' };
      say(video, supported ? words[phase] : 'This build can’t play protected video.');
      again.textContent = phase === 'restart' ? 'Restart' : 'Try again';
      again.hidden = !['restart', 'error'].includes(phase);
    };
    show();
    return h('div.clear', Object.assign(h('div.actions', video, again), { refresh: show }), h('h3', 'Clear browsing data'),
      h('div.actions', since, h('button', { onclick: async () => { const s = Number(since.value); await call('clearData', { history: true, since: s ? Date.now() - s : 0 }); say(note, 'History cleared.'); } }, 'Clear history')),
      h('div.actions', h('button', { onclick: async () => { say(note, 'Clearing…'); await call('clearData', { site: true }); say(note, 'Cookies, cache and site storage cleared. You may need to sign in again.'); } }, 'Clear cookies and site storage')),
      ...clearers.map((make) => make((text) => say(note, text))), note);
  }
  if (id === 'look') {
    return h('div.actions', h('button', { onclick: () => call('exportSettings') }, 'Export settings'), h('button', { onclick: async () => {
      const n = await call('importSettings');
      if (n) say(note, n < 0 ? 'That file isn’t a Yggdrasil settings export.' : `${count(n, 'setting')} imported.`);
    } }, 'Import settings'), note);
  }
  return '';
}

function shortcuts() {
  const wrap = h('div.keys');
  const draw = async () => {
    app.commands = await call('commands');
    const users = Map.groupBy(app.commands.filter((c) => c.key), (c) => c.key);
    const map = app.settings['keys.map'];
    wrap.replaceChildren(...app.commands.map((c) => {
      const save = (v) => { const next = { ...map }; if (v === c.original) delete next[c.id]; else next[c.id] = v; return set('keys.map', next).then(draw); };
      const clash = c.key && users.get(c.key).length > 1;
      const btn = h('button.key', { 'aria-label': c.key ? `Shortcut for ${c.title}: ${prettyKey(c.key, ygg.mac)}` : `Set a shortcut for ${c.title}`, onclick() {
        call('capture', true);
        btn.textContent = 'Press keys';
        const stop = () => { call('capture', false); btn.onkeydown = null; btn.onblur = null; };
        btn.onblur = () => { stop(); draw(); };
        btn.onkeydown = (e) => {
          e.preventDefault();
          if (e.key === 'Escape') { btn.blur(); return; }
          const acc = e.key === 'Backspace' ? '' : accelerator({ key: e.key, code: e.code, ctrl: e.ctrlKey, meta: e.metaKey, alt: e.altKey, shift: e.shiftKey }, ygg.mac);
          // A bare letter would make typing impossible.
          if (acc === null || (acc && !/^(Mod|Alt|Ctrl|Super)\+/.test(acc) && !/^F\d+$/.test(acc))) return;
          stop();
          save(acc);
        };
      } }, prettyKey(c.key, ygg.mac) || 'Set');
      return h('div.setting', h('span.label', c.title, clash && h('span.help', `Also used by ${users.get(c.key).find((x) => x.id !== c.id).title}`)),
        h('div.actions', c.key !== c.original && iconButton('rotate-cw', `Restore the default for ${c.title}`, () => save(c.original)), btn));
    }));
  };
  draw();
  return h('div', h('p.help', 'Select a shortcut, then press the new keys. Backspace removes it.'), wrap);
}

/** More things to clear, from a suite. */
export const clearers = [];

export function settings() {
  const body = h('div.content');
  const nav = h('nav', { 'aria-label': 'Settings sections' });
  const el = h('div.page.settings', { tabindex: '-1' }, nav, body);
  let current = app.section.settings ?? 'look';

  function draw() {
    const section = SECTIONS.find((s) => s.id === current);
    nav.replaceChildren(h('h1', 'Settings'), ...SECTIONS.map((s) => h('button', { 'aria-current': s.id === current ? 'page' : null, onclick: () => { current = s.id; draw(); body.scrollTop = 0; } }, s.title)));
    body.replaceChildren(h('h2', { hidden: section.id === 'about' }, section.title), section.id === 'look' ? presets() : '', ...(section.id === 'sync' ? [extras('sync'), h('h3', 'What to sync')] : []), ...section.items.filter((i) => !i.hidden).map((item) => {
      const id = `s-${item.key}`;
      const wide = ['text', 'buttons'].includes(item.type);
      return h(`div.setting${wide ? '.tall' : ''}`, { 'data-key': item.key, hidden: item.when && app.settings[item.when[0]] !== item.when[1] },
        h('div', h('label.label', { for: id, id: `${id}-l` }, item.label), item.help && h('p.help', item.help)), control(item, id));
    }), section.id === 'keys' ? shortcuts() : '', section.id === 'sync' ? '' : extras(section.id), section.id === 'home' ? h('p.help', 'Use Arrange on the Home screen to move, resize and hide panels.') : '');
  }
  draw();
  return {
    el, focus: () => el.focus(),
    push() { if (current === 'notify') pushes?.(); },
    stay() { if (current === 'notify') stay?.(); },
    go(id) { if (SECTIONS.some((s) => s.id === id)) { current = id; draw(); } },
    update() {
      body.querySelectorAll('.actions').forEach((a) => a.refresh?.());
      body.querySelectorAll('.presets button').forEach((b, i) => b.setAttribute('aria-pressed', String(wears(PRESETS[i][1]))));
      for (const row of body.querySelectorAll('[data-key]')) {
        const item = SECTIONS.flatMap((s) => s.items).find((i) => i.key === row.dataset.key);
        if (item.when) row.hidden = app.settings[item.when[0]] !== item.when[1];
        const input = row.querySelector('input.switch');
        if (input) input.checked = app.settings[item.key];
        const slide = row.querySelector('input[type="range"]');
        if (slide && slide !== document.activeElement) { slide.value = app.settings[item.key]; slide.nextSibling.value = `${app.settings[item.key]}${item.unit === '%' ? '%' : item.unit ? ` ${item.unit}` : ''}`; }
        const radio = item.type === 'choice' && [...row.querySelectorAll('input[type="radio"]')][item.options.findIndex((o) => o.value === app.settings[item.key])];
        if (radio) radio.checked = true;
      }
    },
    passwords() { body.querySelector('.manager')?.redraw(); },
    sync() { body.querySelector('.sync')?.redraw(); },
    extensions() { body.querySelector('.extensions')?.refresh(); },
    destroy() { call('capture', false); },
  };
}
