import { favicon, h, icon, iconButton, reconcile } from '/ui/dom.js';
import { hostOf } from '/shared/url.js';
import { finishWith, speak } from '/ui/language.js';
import { datesIn, pickLanguage } from '/shared/language.js';
import { on, tell } from './native.js';
import { apply, boot, DEVICE, iconFor, isApple, isMarked, isOurs, mark, nameOf, onChange, own, settings, setOwn, shieldsOff, suite, sync } from './state.js';
import { closeAll, closeTop, dock, isWide, redraw, toast } from './sheet.js';
import { addressOf, back, close, current, go, goHome, newTab, show, tabs } from './tabs.js';
import { openAddress, openHeld, openLibrary, openMenu, openSite, openTabs } from './panels.js';
import { drawHome } from './home.js';

const root = document.documentElement;
const bar = document.getElementById('bar');
const trouble = document.getElementById('trouble');
let dark = boot.dark;
/** Sizes are in rem, so everything grows with the phone's own text size, and the layout knows it did. */
const sized = (scale) => { root.style.fontSize = scale && scale !== 1 ? `${Math.min(Math.max(scale, .8), 2.5) * 100}%` : ''; };
sized(boot.scale);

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
// With room for them, tabs go along the top, and the buttons for the page beside its address.
const strip = h('ul.strip', { 'aria-label': 'Tabs' });
const top = h('div.top-tabs', strip, iconButton('plus', 'New tab', () => newTab(!!current().private)));
const backButton = iconButton('arrow-left', 'Back', back);
const forwardButton = iconButton('arrow-right', 'Forward', () => tell('forward', { id: tabs.current }));
const reloadButton = iconButton('rotate-cw', 'Reload', () => reload());
const usual = h('div.buttons', h('div.steps-through', backButton, forwardButton, reloadButton), homeButton, pill, shelf, tabsButton, iconButton('ellipsis-vertical', 'Menu', openMenu));

const found = h('span.num', { role: 'status' });
const seek = h('input', { type: 'search', 'aria-label': 'Find in page', placeholder: 'Find in page', enterkeyhint: 'search', oninput: () => { if (!seek.value) found.textContent = ''; tell('find', { id: tabs.current, text: seek.value }); }, onfocus: () => dock(true), onblur: () => dock(false) });
const finder = h('form.buttons', { hidden: true, onsubmit(e) { e.preventDefault(); tell('next', { id: tabs.current }); seek.blur(); } }, seek, found,
  iconButton('chevron-up', 'Previous match', () => tell('next', { id: tabs.current, down: false }), { type: 'button' }), iconButton('chevron-down', 'Next match', () => tell('next', { id: tabs.current }), { type: 'button' }), iconButton('x', 'Close find', () => closeFind(), { type: 'button' }));
function reload() { const t = current(); if (t.failed) go(t.failed.url); else tell(t.url && t.progress < 100 ? 'stop' : 'reload', { id: t.id }); }
export function openFind() {
  if (isApple) { tell('finder', { id: tabs.current }); return; } // The system has a good one.
  usual.hidden = true; finder.hidden = false; seek.focus();
}
function closeFind() { if (finder.hidden) return false; tell('find', { id: tabs.current, text: '' }); found.textContent = ''; seek.value = ''; finder.hidden = true; usual.hidden = false; dock(false); return true; }
on('found', (m) => { found.textContent = seek.value ? (m.of ? `${m.at} of ${m.of}` : 'No matches') : ''; });
bar.append(line, top, usual, finder);

/** Phones on their side are wide but not tall. The screen decides that rather than the window, which a keyboard shrinks. */
function room() {
  const wide = innerWidth >= 700 && Math.min(screen.width, screen.height) >= 600;
  if (wide !== isWide()) { if (wide) root.dataset.wide = ''; else delete root.dataset.wide; }
  top.hidden = !wide;
}
let seen = '';
function drawStrip() {
  const { private: isPrivate, id } = current();
  reconcile(strip, tabs.list.filter((t) => !!t.private === !!isPrivate), (t) => t.id,
    (t) => h('li', h('button.go', { onclick: () => show(t.id) }), iconButton('x', '', () => close(t.id))),
    (li, t) => {
      const url = addressOf(t);
      const name = t.url ? t.title || nameOf(url) || url : 'Home';
      const icon16 = t.url ? iconFor(url) : null;
      const [open, shut] = li.children;
      const next = JSON.stringify([name, icon16, url]);
      if (li.dataset.of !== next) {
        li.dataset.of = next;
        open.replaceChildren(t.url ? favicon(isPrivate ? null : icon16, url, 18) : icon('house', 18), h('span', t.url ? { translate: 'no' } : {}, name));
        open.title = name;
        shut.setAttribute('aria-label', `Close ${name}`);
      }
      if (t.id === id) open.setAttribute('aria-current', 'true'); else open.removeAttribute('aria-current');
    });
  if (seen !== id + strip.childElementCount) { seen = id + strip.childElementCount; strip.querySelector('[aria-current]')?.parentElement.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: root.dataset.still === 'true' || matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' }); }
}

let drawnFor = '';
function drawBar() {
  const t = current();
  if (drawnFor !== t.id + t.url) { drawnFor = t.id + t.url; closeFind(); }
  const url = addressOf(t);
  const host = nameOf(url);
  const off = t.url && shieldsOff(url);
  const open = url.startsWith('http:');
  // On Home, the field in the middle of the screen is the one to type in.
  const wide = isWide();
  homeButton.hidden = !t.url;
  pill.hidden = !t.url && !wide;
  shelf.hidden = !!t.url && !wide;
  if (wide) {
    drawStrip();
    backButton.disabled = !t.url && !t.from;
    forwardButton.disabled = !t.forward || !!t.failed;
    const busy = t.url && !t.failed && t.progress < 100;
    reloadButton.disabled = !t.url;
    reloadButton.setAttribute('aria-label', busy ? 'Stop' : 'Reload');
    reloadButton.replaceChildren(icon(busy ? 'x' : 'rotate-cw', 20));
  }
  shield.hidden = !t.url || !!t.failed || isOurs(url);
  shield.replaceChildren(icon(open ? 'lock-open' : off ? 'shield-off' : 'shield', 18), t.blocked && !off ? h('span', t.blocked > 99 ? '99+' : t.blocked) : '');
  shield.setAttribute('aria-label', `This site: ${open ? 'not encrypted, ' : ''}${off ? 'Shields off' : t.blocked === null ? 'Shields on' : `${t.blocked || 'nothing'} blocked`}`);
  address.replaceChildren(t.source ? icon('book-open', 16) : '', t.url ? h('span', { translate: 'no' }, host || url) : h('span', 'Search or enter address'));
  if (t.url) address.setAttribute('aria-label', `Address: ${host || url}. Edit`); else address.removeAttribute('aria-label');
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

on('dark', (m) => { dark = m.dark; sized(m.scale); draw(); });
on('insets', (m) => {
  for (const side of ['top', 'left', 'right']) root.style.setProperty(`--in-${side}`, `${m[side]}px`);
  root.style.setProperty('--in-bottom', `${m.keys ? 0 : m.bottom}px`);
  root.style.setProperty('--in-corner', `${m.corner ?? 0}px`);
  low = m.bottom;
  measure();
});
/** The page takes the space the bar leaves. Beside a bar at the top it reaches the edge of the glass, as pages do in Safari. */
let low = 0;
function measure() {
  room();
  if (isWide()) tell('layout', { top: bar.offsetHeight, bottom: isApple ? -low : 0 }); else tell('layout', { top: 0, bottom: bar.offsetHeight - parseFloat(getComputedStyle(bar).paddingBottom) });
}
new ResizeObserver(() => requestAnimationFrame(measure)).observe(bar); // On the next frame, since measuring can change its size again.
addEventListener('resize', () => { const was = isWide(); room(); if (was !== isWide()) { draw(); measure(); } });
on('back', () => { if (!closeTop() && !closeFind()) back(); });
on('held', openHeld);
/** Shortcuts on a keyboard, for the devices that pass them on. */
const KEYS = {
  new: () => { newTab(); openAddress(''); }, private: () => { newTab(true); openAddress(''); }, close: () => close(tabs.current), address: () => openAddress(),
  reload: () => { if (current().url) reload(); }, find: () => { if (current().url) openFind(); }, print: () => { if (current().url) tell('print', { id: tabs.current }); }, back, forward: () => tell('forward', { id: tabs.current }),
  bookmark: () => { const t = current(); const url = addressOf(t); if (!t.url || isOurs(url)) return; const was = isMarked(url); mark(url, t.title); toast(was ? 'Bookmark removed.' : 'Bookmarked.'); },
  history: () => openLibrary('history'), settings: () => import('./settings.js').then((m) => m.openSettings()), next: () => step(1), previous: () => step(-1),
};
const beside = () => tabs.list.filter((t) => !!t.private === !!current().private);
function step(by) { const all = beside(); show(all.at((all.findIndex((t) => t.id === tabs.current) + by) % all.length).id); }
on('key', ({ what }) => {
  closeAll();
  const at = /^tab(\d)$/.exec(what)?.[1];
  if (at) { const all = beside(); const t = at === '9' ? all.at(-1) : all[at - 1]; if (t) show(t.id); } else KEYS[what]?.();
});
on('lists', () => { if (settings.get('shields.update')) import('./lists.js').then((m) => m.freshLists()).catch((err) => console.warn('Lists:', err.message)); });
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
// Words are written for a phone. Here they're about whichever device this is.
if (DEVICE !== 'phone') finishWith((text) => text.replace(/\bphone\b|\bteléfono\b|(?<![\u0900-\u097F])फ़ोन(?![\u0900-\u097F])/g, DEVICE));
room();
apply();
await talk();
const t = current();
if (t.url) show(t.id);
tell('cover', { on: false });
sync.start();
if (!own.data.welcomed) import('./welcome.js').then((m) => m.welcome(() => setOwn('welcomed', true)));
root.dataset.ready = '';
tell('ready');
