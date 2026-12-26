import { h, icon } from '/ui/dom.js';
import { SCHEMA } from '/shared/settings.js';
import { MAKER, NAME, TAGLINE } from '/shared/about.js';
import { ask, tell } from './native.js';
import { boot, DEVICE, engines, history, isApple, own, setOwn, settings, sites, sync } from './state.js';
import { isWide, question, row, sheet, toast } from './sheet.js';

/** One setting, drawn from the same description as on computers. */
function control(key, { label, help } = {}) {
  const i = SCHEMA[key] ?? { type: 'toggle' };
  const mine = !(key in SCHEMA);
  const get = () => (mine ? own.data[key] : settings.get(key));
  const set = (v) => (mine ? setOwn(key, v) : settings.set(key, v));
  const id = `s-${key.replace('.', '-')}`;
  const words = h('span', h('span.label', { id: `${id}-l` }, label ?? i.label), (help ?? i.help) && h('span.help', { id: `${id}-h` }, help ?? i.help));
  const named = { id, 'aria-labelledby': `${id}-l`, ...((help ?? i.help) && { 'aria-describedby': `${id}-h` }) };
  if (i.type === 'toggle') return h('label.setting', words, h('input.switch', { type: 'checkbox', role: 'switch', ...named, checked: get(), onchange: (e) => set(e.target.checked) }));
  if (i.type === 'range' || i.type === 'hue') {
    const out = h('output', { for: id });
    const say = (v) => { out.textContent = `${v}${i.unit ?? ''}`; };
    say(get());
    return h('div.setting.tall', h('div.with', words, i.type === 'hue' ? '' : out), h(`input${i.type === 'hue' ? '.hue' : ''}`, { type: 'range', ...named, min: i.min, max: i.max, step: i.step ?? 1, value: get(), oninput: (e) => { say(e.target.value); set(Number(e.target.value)); } }));
  }
  const options = i.type === 'engine' ? engines().map((e) => ({ value: e.id, label: e.name })) : i.options;
  return h('div.setting.tall', words, h('select', { ...named, onchange: (e) => { const v = options[e.target.selectedIndex].value; set(v); } }, options.map((o) => h('option', { selected: o.value === get() }, o.label))));
}

const SECTIONS = {
  look: ['Appearance', 'palette', () => [control('look.language', { help: 'Yggdrasil’s own menus and screens. Sites and the apps that come with it stay as they are.' }), control('look.theme'), control('look.hue', { help: 'Tints the whole app.' }), control('look.tint'), control('look.frame', { help: 'The bar around the page, when the theme is light.' }), control('look.font'), control('look.contrast'), control('look.still'),
    isWide() ? '' : control('tuck', { label: 'Hide the bar while scrolling down', help: 'Scrolling up brings it back.' }), zoom(), isApple ? '' : control('darken', { label: 'Dark pages', help: 'When the phone is dark, darkens sites that have no dark look of their own.' })]],
  search: ['Search', 'search', () => [control('search.engine')]],
  shields: ['Shields', 'shield', () => [control('shields.enabled'), control('shields.ads'), control('shields.trackers'), control('shields.annoyances'), control('ai.show', { label: 'Show AI answers', help: 'Off hides AI answers and chat buttons on search engines and other sites.' }), control('shields.https'), control('shields.params'),
    control('shields.danger', { help: 'Phishing, scams and malware. The list is on your phone, so nobody learns which sites you open.' }),
    isApple ? control('safe', { label: 'Also use Safari’s warnings', help: 'A second list, the one Safari uses. Sometimes part of a scrambled address goes through Apple to whoever keeps that list, such as Google. Yggdrasil never sends the address itself.' })
      : control('safe', { label: 'Also use Google Safe Browsing', help: 'A second list, kept by Android. Sometimes part of a scrambled address is checked with Google. Yggdrasil never sends the address itself.' }), offList()]],
  privacy: ['Privacy', 'eye-off', () => [control('privacy.history'), clearing()]],
  reader: ['Reading mode', 'book-open', () => ['size', 'font', 'width', 'lines', 'letters', 'theme', 'pictures', 'links'].map((k) => control(`reader.${k}`))],
  about: ['About', 'info', about],
};
function zoom() {
  const out = h('output', { for: 's-zoom' }, `${own.data.zoom}%`);
  return h('div.setting.tall', h('div.with', h('span', h('span.label', { id: 's-zoom-l' }, 'Text size on pages'), !isApple && h('span.help', 'If your phone’s text is set to large, pages start from that.')), out), h('input', { type: 'range', id: 's-zoom', 'aria-labelledby': 's-zoom-l', min: 50, max: 250, step: 10, value: own.data.zoom, oninput(e) { out.textContent = `${e.target.value}%`; setOwn('zoom', Number(e.target.value)); } }));
}
function offList() {
  const box = h('div');
  const draw = () => box.replaceChildren(...(sites.data.off.length ? [h('h2', 'Shields are off on'), ...sites.data.off.map((s) => h('div.setting', h('span.label', { translate: 'no' }, s), h('button.act', { 'aria-label': `Turn Shields back on for ${s}`, onclick: () => { sites.data.off = sites.data.off.filter((x) => x !== s); sites.save(); settings.set('shields.enabled', settings.get('shields.enabled')); draw(); } }, 'Turn on')))] : []));
  draw();
  return box;
}
function clearing() {
  const boxes = [['history', 'History', 'On your other devices too, if you sync it.'], ['sites', 'Cookies and site data', 'Signs you out of most sites.'], ['cache', 'Saved copies of pages', '']].map(([id, label, help]) => [id, h('input', { type: 'checkbox', id: `c-${id}`, checked: id !== 'sites' }), label, help]);
  return h('div.stack', h('h2', 'Clear browsing data'), ...boxes.map(([id, box, label, help]) => h('label.setting', { for: `c-${id}` }, h('span', h('span.label', label), help && h('span.help', help)), box)),
    h('div.actions', h('button', { onclick: async () => {
      const want = Object.fromEntries(boxes.map(([id, b]) => [id, b.checked]));
      if (!Object.values(want).some(Boolean)) { toast('Choose something to clear first.'); return; }
      if (await question('Clear what you chose?', 'This can’t be undone.', [['no', 'Cancel'], ['yes', 'Clear', 'danger']]) !== 'yes') return;
      if (want.history) { history.clear(); sites.data.icons = {}; sites.save(); sync.soon(); }
      await ask('forget', want);
      toast('Cleared.');
    } }, 'Clear')));
}
function about() {
  return [h('div.about', h('img', { src: '/ui/mark.svg', alt: '', width: 72, height: 72 }), h('div', h('p.name', NAME), h('p.tagline', { translate: 'no' }, TAGLINE))),
    h('dl', h('dt', 'Version'), h('dd', boot.version), h('dt', 'Page engine'), h('dd', isApple ? `WebKit, from ${DEVICE === 'iPad' ? 'iPadOS' : 'iOS'} ${boot.engine}` : `Chromium ${boot.engine}, updated by your phone`), h('dt', 'Licence'), h('dd', 'Mozilla Public License 2.0'), h('dt', 'Made by'), h('dd', MAKER)),
    boot.isDefault ? '' : h('div.actions', h('button', { onclick: () => tell('default') }, 'Make it my default browser'))];
}

export function openSettings() {
  const s = sheet('Settings', (body) => body.replaceChildren(h('div.items',
    ...Object.entries(SECTIONS).slice(0, -1).map(([id, [title, name]]) => row(name, title, () => openSection(id), { end: icon('chevron-right', 18) })),
    row('refresh-cw', 'Sync', () => import('./sync.js').then((m) => m.openSync()), { sub: sync.isOn ? 'On' : 'Off', end: icon('chevron-right', 18) }),
    row('info', 'About', () => openSection('about'), { end: icon('chevron-right', 18) }))), { full: true });
  s.live = true;
}
function openSection(id) { const [title, , fill] = SECTIONS[id]; sheet(title, (body) => body.replaceChildren(...fill()), { full: true }); }
