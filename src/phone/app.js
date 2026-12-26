import { h, icon, iconButton } from '/ui/dom.js';
import { hostOf } from '/shared/url.js';
import { speak } from '/ui/language.js';
import { datesIn, pickLanguage } from '/shared/language.js';
import { on, tell } from './native.js';
import { apply, boot, isOurs, nameOf, onChange, own, settings, setOwn, shieldsOff, suite, sync } from './state.js';
import { closeTop, dock, redraw, toast } from './sheet.js';
import { addressOf, back, current, go, goHome, show, tabs } from './tabs.js';
import { openAddress, openHeld, openLibrary, openMenu, openSite, openTabs } from './panels.js';
import { drawHome } from './home.js';

const root = document.documentElement;
const bar = document.getElementById('bar');
const trouble = document.getElementById('trouble');
let dark = boot.dark;

function dress() {
  const s = settings.all();
  const isPrivate = !!current().private;
  const night = isPrivate || (s['look.theme'] === 'system' ? dark : s['look.theme'] === 'dark');
  root.dataset.theme = night ? 'dark' : 'light';
  root.dataset.frame = s['look.frame'];
  root.dataset.font = s['look.font'];
  root.dataset.contrast = s['look.contrast'] ? 'more' : '';
  root.dataset.still = s['look.still'];
  root.style.setProperty('--hue', isPrivate ? 300 : s['look.hue']);
  root.style.setProperty('--tint', s['look.tint'] / 100);
  root.style.setProperty('--radius', `${s['look.radius']}px`);
  tell('bars', { light: !night && s['look.frame'] === 'light' });
}

// ── The bar ──

const line = h('div.line', { 'aria-hidden': 'true' });
const shield = h('button.shield', { onclick: openSite });
const address = h('button.address', { onclick: () => openAddress() });
const number = h('span');
const tabsButton = h('button.count', { onclick: () => openTabs() }, number);
const homeButton = iconButton('house', 'Home', goHome);
const pill = h('div.pill', shield, address);
const shelf = h('div.shelf', [['bookmark', 'Bookmarks', 'bookmarks'], ['history', 'History', 'history']].map(([i, label, view]) => h('button', { onclick: () => openLibrary(view) }, icon(i, 20), h('span', label))));
const usual = h('div.buttons', homeButton, pill, shelf, tabsButton, iconButton('ellipsis-vertical', 'Menu', openMenu));

const found = h('span.num', { role: 'status' });
const seek = h('input', { type: 'search', 'aria-label': 'Find in page', placeholder: 'Find in page', enterkeyhint: 'search', oninput: () => { if (!seek.value) found.textContent = ''; tell('find', { id: tabs.current, text: seek.value }); }, onfocus: () => dock(true), onblur: () => dock(false) });
const finder = h('form.buttons', { hidden: true, onsubmit(e) { e.preventDefault(); tell('next', { id: tabs.current }); seek.blur(); } }, seek, found,
  iconButton('chevron-up', 'Previous match', () => tell('next', { id: tabs.current, down: false }), { type: 'button' }), iconButton('chevron-down', 'Next match', () => tell('next', { id: tabs.current }), { type: 'button' }), iconButton('x', 'Close find', () => closeFind(), { type: 'button' }));
export function openFind() { usual.hidden = true; finder.hidden = false; seek.focus(); }
function closeFind() { if (finder.hidden) return false; tell('find', { id: tabs.current, text: '' }); found.textContent = ''; seek.value = ''; finder.hidden = true; usual.hidden = false; dock(false); return true; }
on('found', (m) => { found.textContent = seek.value ? (m.of ? `${m.at} of ${m.of}` : 'No matches') : ''; });
bar.append(line, usual, finder);

let drawnFor = '';
function drawBar() {
  const t = current();
  if (drawnFor !== t.id + t.url) { drawnFor = t.id + t.url; closeFind(); }
  const url = addressOf(t);
  const host = nameOf(url);
  const off = t.url && shieldsOff(url);
  const open = url.startsWith('http:');
  // On Home, the field in the middle of the screen is the one to type in.
  homeButton.hidden = pill.hidden = !t.url;
  shelf.hidden = !!t.url;
  shield.hidden = !t.url || !!t.failed || isOurs(url);
  shield.replaceChildren(icon(open ? 'lock-open' : off ? 'shield-off' : 'shield', 18), t.blocked && !off ? h('span', t.blocked > 99 ? '99+' : t.blocked) : '');
  shield.setAttribute('aria-label', `This site: ${open ? 'not encrypted, ' : ''}${off ? 'Shields off' : `${t.blocked || 'nothing'} blocked`}`);
  address.replaceChildren(t.source ? icon('book-open', 16) : '', h('span', { translate: 'no' }, host || url));
  address.setAttribute('aria-label', `Address: ${host || url}. Edit`);
  const n = tabs.list.filter((x) => !!x.private === !!t.private).length;
  number.textContent = n > 99 ? '∞' : n;
  tabsButton.setAttribute('aria-label', `Tabs, ${n} open`);
  line.style.scale = `${t.url && t.progress < 100 ? Math.max(8, t.progress ?? 0) / 100 : 0} 1`;
}

const WHY = {
  name: ['There’s no site at that address', 'Check it for typing mistakes. If it’s right, the site may be gone, or your connection may be down.'],
  connect: ['The site didn’t answer', 'It may be down, or something on this network may be in the way.'],
  slow: ['The site took too long', 'It may be busy. Trying again often works.'],
  certificate: ['This connection can’t be trusted', 'The site couldn’t prove it’s the one you asked for. Someone may be reading along, or its certificate may have run out. Yggdrasil didn’t open it.'],
  loop: ['The site keeps sending you in circles', 'Deleting its cookies sometimes helps.'],
  unsafe: ['This site is known to be dangerous', 'It has been reported for stealing details or spreading harmful software.'],
  danger: ['This site is dangerous', 'It has been reported for stealing passwords, scams or malware. Nothing from it was loaded.'],
  crashed: ['This page stopped working', 'The page itself crashed. Your other tabs are fine.'],
  memory: ['The phone needed the memory', 'Your tab is still here.'],
};
let failure = null;
function drawTrouble() {
  const f = current().failed;
  trouble.hidden = !f;
  if (!f || f === failure) { failure = f ?? null; return; }
  failure = f;
  const [title, text] = WHY[f.why] ?? ['The page couldn’t be opened', 'Try again in a moment.'];
  trouble.replaceChildren(icon(['certificate', 'unsafe', 'danger'].includes(f.why) ? 'shield-off' : 'circle-help', 40), h('h1', { id: 'trouble-h' }, title), h('p.host', { translate: 'no' }, hostOf(f.url)), h('p', text),
    f.http ? h('p', 'The site may not offer encrypted connections. You can open it without, but then others on the network can see what you do there.') : '',
    ...(f.why === 'danger' ? [h('div.actions', h('button.primary', { onclick: () => back() }, 'Leave')), h('details', h('summary', 'Why am I seeing this?'), h('p', `${f.listed} is on a public list of dangerous sites. The list is kept on this phone, so nobody was told that you came here. Lists can be wrong.`),
      h('button', { onclick: () => { const t = current(); t.failed = null; show(t.id); tell('danger-ok', { id: t.id, url: f.url }); } }, 'Open it anyway'))]
    : [h('div.actions', h('button.primary', { onclick: () => go(f.url) }, 'Try again'), f.http ? h('button', { onclick: () => { const t = current(); t.failed = null; show(t.id); tell('http-ok', { id: t.id, url: f.http }); } }, 'Open without encryption') : '')]));
  trouble.focus();
}

function draw() { dress(); drawBar(); drawTrouble(); drawHome(); redraw(); }

// ── The phone ──

on('dark', (m) => { dark = m.dark; draw(); });
on('insets', (m) => {
  for (const side of ['top', 'left', 'right']) root.style.setProperty(`--in-${side}`, `${m[side]}px`);
  root.style.setProperty('--in-bottom', `${m.keys ? 0 : m.bottom}px`);
  measure();
});
/** The page takes the space above the bar. */
function measure() { tell('layout', { top: 0, bottom: bar.offsetHeight - parseFloat(getComputedStyle(bar).paddingBottom) }); }
new ResizeObserver(measure).observe(bar);
on('back', () => { if (!closeTop() && !closeFind()) back(); });
on('held', openHeld);
on('here', (m) => { boot.isDefault = m.isDefault; if (sync.isOn && Date.now() - (sync.store.data.last ?? 0) > 60_000) sync.now(); });

if (boot.suite) await import('/suite/index.js').then((m) => m.join(suite, { go, toast })).catch((err) => console.error(err));
/** The words come from the app's own files, and an app that adds itself brings its own. */
const words = async (lang) => { try { return { ...await (await fetch(`/shared/lang/${lang}.json`)).json(), ...suite.words?.[lang] }; } catch (err) { console.warn('Language:', err.message); return null; } };
let spoken = '';
/** Dates are drawn again in the new language, so the words come first. */
async function talk() {
  const setting = settings.get('look.language');
  if (setting === spoken) return;
  spoken = setting;
  datesIn(setting, navigator.languages);
  await speak(pickLanguage(setting, navigator.languages), words);
  draw();
}
onChange(() => { talk(); draw(); });
apply();
await talk();
const t = current();
if (t.url) show(t.id);
tell('cover', { on: false });
sync.start();
if (!own.data.welcomed) import('./welcome.js').then((m) => m.welcome(() => setOwn('welcomed', true)));
root.dataset.ready = '';
tell('ready');
