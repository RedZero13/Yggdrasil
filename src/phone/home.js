import { h, icon, iconButton, favicon, reconcile, count } from '/ui/dom.js';
import { calendar } from '/ui/calendar.js';
import { treeFor, placeTree, drawTree, skyAt } from '/ui/tree.js';
import { parseWhen, sayWhen } from '/shared/when.js';
import { boot, iconFor, isApple, keep, mark, nameOf, saved, settings, suite, sync } from './state.js';
import { current, go } from './tabs.js';
import { ago, openAddress, openLibrary } from './panels.js';
import { row, sheet, toast } from './sheet.js';
import { ask } from './native.js';
import { glance } from './glance.js';
import { locale } from '/shared/language.js';

const root = document.getElementById('home');
const canvas = h('canvas', { 'aria-hidden': 'true' });
const sky = h('div.sky', { 'aria-hidden': 'true' }, canvas);
const hello = h('h1'); const date = h('p.date');
const field = h('button.field', { onclick: () => openAddress('') }, icon('search', 20), h('span', 'Search or enter address'));
const launch = h('div.launch');
const editing = h('button.quiet', { 'aria-pressed': 'false', onclick() { const on = launch.classList.toggle('editing'); this.setAttribute('aria-pressed', String(on)); this.textContent = on ? 'Done' : 'Remove sites'; } }, 'Remove sites');
const waiting = h('section', h('h2', 'From your other devices'), h('div.rows'));
const tasks = h('ul.tasks');
const add = h('form.inline', { onsubmit(e) {
  e.preventDefault();
  const { text, due } = parseWhen(input.value);
  if (text) { saved.data.tasks.push({ id: crypto.randomUUID(), text: text.slice(0, 500), due, done: false }); input.value = ''; keep(); }
} });
const input = h('input', { type: 'text', 'aria-label': 'Add a task', placeholder: 'Call Sam tomorrow 3pm', enterkeyhint: 'done' });
add.append(input, h('button', { 'aria-label': 'Add task' }, icon('plus', 20)));
const cleared = h('button.quiet', { onclick: () => { saved.data.tasks = saved.data.tasks.filter((t) => !t.done); keep(); } });
const later = h('section', h('h2', 'Saved for later'), h('div.rows'), h('button.quiet', { onclick: () => openLibrary('later') }, 'See all'));
const note = h('textarea', { 'aria-label': 'Note', rows: 4, placeholder: 'Anything you want to keep', oninput() { saved.data.note = this.value; saved.save(); sync.soon(); } });
const month = calendar({ tasks: () => saved.data.tasks, words: (t) => sayWhen(t.due, new Date(), settings.get('home.clock') === '12') });
/**
 * The parts of Home that can be chosen: { name, icon, about, el, update, off, glance }. A suite adds its own.
 * `glance` says what a widget on the phone's own home screen shows: see glance.js.
 */
const short = (t) => ({ a: t.text, b: t.due ? sayWhen(t.due, new Date(), settings.get('home.clock') === '12') : '' });
const PARTS = {
  waiting: { name: 'From your other devices', icon: 'smartphone', about: 'Pages open on your computers', el: waiting },
  tasks: { name: 'To do', icon: 'check', about: 'Tasks, with when they’re due', el: h('section', h('h2', 'To do'), add, tasks, cleared), glance: () => ({ none: 'Nothing to do', lines: saved.data.tasks.filter((t) => !t.done).sort((a, b) => (a.due ?? Infinity) - (b.due ?? Infinity)).map(short) }) },
  later: { name: 'Saved for later', icon: 'alarm-clock', about: 'Pages to come back to', el: later, glance: () => ({ none: 'Pages you save to read later wait here.', lines: saved.data.later.map((x) => ({ a: x.title, b: nameOf(x.url), to: x.url })) }) },
  note: { name: 'Note', icon: 'notebook-pen', about: 'One quick note, always there', el: h('section', h('h2', 'Note'), note), glance: () => ({ none: 'Anything you want to keep', lines: saved.data.note.split('\n').filter((l) => l.trim()).map((a) => ({ a })) }) },
  calendar: { name: 'Calendar', icon: 'calendar', about: 'The month, and what’s due', el: h('section', h('h2', 'Calendar'), month.body), update: month.update },
};
const FIRST = ['waiting', 'tasks', 'later', 'note'];
const parts = () => ({ ...suite.widgets?.(), ...PARTS });
const offered = (all) => Object.keys(all).filter((id) => !all[id].off);
/** What was chosen, or what Home starts with. */
function chosen(all = parts()) {
  const own = settings.store.data['home.widgets'];
  return (Array.isArray(own) ? own : [...(suite.firstWidgets ?? []), ...FIRST]).filter((id) => offered(all).includes(id));
}
const extra = h('div.widgets');
const editWidgets = h('button.quiet.edit-widgets', { onclick: () => openWidgets() }, icon('plus', 18), 'Widgets');
export function openWidgets() {
  sheet('Widgets', (body) => {
    const put = (list, then) => { settings.set('home.widgets', list); draw(); (body.querySelector(then) ?? body.querySelector('button'))?.focus(); };
    const draw = () => {
      const all = parts(); const mine = chosen(all); const rest = offered(all).filter((id) => !mine.includes(id));
      const swap = (i, j) => { const l = [...mine]; [l[i], l[j]] = [l[j], l[i]]; put(l, `[data-move="${mine[i]}"]:not(:disabled)`); };
      body.replaceChildren(h('h2', 'On Home'), h('ul.widget-list', mine.map((id, i) => h('li', icon(all[id].icon, 20), h('span.words', h('span.title', all[id].name)),
        iconButton('arrow-up', `Move ${all[id].name} up`, () => swap(i, i - 1), { disabled: i === 0, 'data-move': id }), iconButton('arrow-down', `Move ${all[id].name} down`, () => swap(i, i + 1), { disabled: i === mine.length - 1, 'data-move': id }),
        iconButton('x', `Remove ${all[id].name}`, () => put(mine.filter((x) => x !== id), `[data-add="${id}"]`))))),
      ...(rest.length ? [h('h2', 'Add widgets'), h('div.items.about-it', rest.map((id) => row(all[id].icon, all[id].name, () => put([...mine, id], `[data-move="${id}"]:not(:disabled)`), { sub: all[id].about, 'data-add': id, 'aria-label': `Add ${all[id].name}`, end: icon('plus', 18) })))] : []),
      ...(isApple || !boot.pins ? [] : [h('h2', 'On your phone’s own home screen'), h('div.items.about-it', [['search', 'search', 'Search', 'A search field that opens Yggdrasil'], ...offered(all).filter((id) => all[id].glance).map((id) => [id, all[id].icon, all[id].name, all[id].about])]
        .map(([id, glyph, name, about]) => row(glyph, name, async () => { if (!await ask('pin', { item: id })) toast('Hold a finger on your home screen, then choose Widgets.'); }, { sub: about, 'data-pin': id, 'aria-label': `Put ${name} on your phone’s home screen` })))]));
    };
    draw();
  }, { full: true });
}
root.append(sky, h('div.top', hello, date), field, h('div.launcher', launch, editing), extra, editWidgets);

const link = (x) => h('button.item', { onclick: () => go(x.url) }, favicon(iconFor(x.url), x.url, 20), h('span.words', h('span.title', { translate: 'no' }, x.title), h('span.sub', x.sub ?? new URL(x.url).host.replace(/^www\./, ''))));

let shape = '';
function scenery() {
  const box = sky.getBoundingClientRect();
  if (!box.width) return;
  const scene = settings.get('home.scene');
  const s = skyAt(new Date(), document.documentElement.dataset.theme === 'dark');
  sky.style.cssText = `--top:${s.top};--low:${s.low}`;
  canvas.hidden = scene === 'none' || scene === 'plain';
  const style = getComputedStyle(document.documentElement);
  const colour = (n) => style.getPropertyValue(n);
  const next = JSON.stringify([box.width, box.height, colour('--bark'), colour('--leaf-1'), devicePixelRatio]);
  if (next === shape || canvas.hidden) return;
  shape = next;
  canvas.width = box.width * devicePixelRatio; canvas.height = box.height * devicePixelRatio;
  const ctx = canvas.getContext('2d');
  ctx.scale(devicePixelRatio, devicePixelRatio);
  // The same tree as on the computer: a world's shape comes from its name.
  drawTree(ctx, treeFor('personal'), placeTree(box.width, box.height - 2, box.height * 0.34), { bark: colour('--bark'), leaves: [colour('--leaf-1'), colour('--leaf-2'), colour('--leaf-3')] });
}

export function drawHome() {
  const t = current();
  root.hidden = !!t.url;
  if (root.hidden) return;
  const now = new Date();
  const hour = now.getHours();
  const part = hour < 5 ? 'Good night' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const name = settings.get('home.name');
  hello.textContent = t.private ? 'Private tab' : name ? `${part}, ${name}` : part;
  date.textContent = t.private ? 'Its history, cookies and searches are forgotten when you close your private tabs. Sites and your network can still see you.' : now.toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long' });
  for (const s of root.querySelectorAll('.launcher, .widgets, .edit-widgets')) s.hidden = !!t.private;
  scenery();
  if (t.private) return;

  const kept = saved.data.bookmarks.filter((b) => b.home);
  reconcile(launch, [...kept, { url: '' }], (b) => b.url, (b) => (b.url
    ? h('div.tile', h('button.open', { onclick: () => go(b.url) }, h('span.seat'), h('span.name', { translate: 'no' })), iconButton('x', `Remove ${b.title} from Launch`, () => mark(b.url, '', false)))
    : h('div.tile', h('button.open', { onclick: () => openAddress('', { adding: true }) }, h('span.seat.add', icon('plus', 20)), h('span.name', 'Add site')))),
  (el, b) => { if (b.url) { el.querySelector('.seat').replaceChildren(favicon(iconFor(b.url), b.url, 26)); el.querySelector('.name').textContent = b.title; } });

  editing.hidden = !kept.length;

  const others = sync.others.filter((d) => d.tabs.length).slice(0, 2);
  waiting.hidden = !others.length;
  waiting.lastChild.replaceChildren(...others.flatMap((d) => [...d.tabs.slice(0, 3).map((x) => link({ ...x, sub: `${d.name}, ${ago(d.at)}` }))]));

  const list = [...saved.data.tasks].sort((a, b) => a.done - b.done || (a.due ?? Infinity) - (b.due ?? Infinity));
  reconcile(tasks, list, (x) => x.id, (x) => h('li', h('label', h('input', { type: 'checkbox', onchange(e) { x.done = e.target.checked; saved.data.tasks.find((y) => y.id === x.id).done = e.target.checked; keep(); } }), h('span', { translate: 'no' }), h('time'))), (el, x) => {
    el.querySelector('input').checked = x.done; el.classList.toggle('done', x.done); el.querySelector('span').textContent = x.text;
    const due = el.querySelector('time'); due.textContent = x.due ? sayWhen(x.due, now, settings.get('home.clock') === '12') : ''; due.classList.toggle('late', !!x.due && x.due < now && !x.done);
  });
  const done = list.filter((x) => x.done).length;
  cleared.hidden = !done; cleared.textContent = `Clear ${count(done, 'finished task')}`;

  later.hidden = !saved.data.later.length;
  later.children[1].replaceChildren(...saved.data.later.slice(0, 3).map(link));
  later.lastChild.hidden = saved.data.later.length <= 3;
  if (document.activeElement !== note && note.value !== saved.data.note) note.value = saved.data.note;
  const all = parts(); const mine = chosen(all);
  for (const id of mine) all[id].update?.();
  const shown = mine.map((id) => all[id].el);
  if (shown.length !== extra.children.length || shown.some((el, i) => el !== extra.children[i])) extra.replaceChildren(...shown);
  glance(offered(all).map((id) => [id, all[id]]));
}
setInterval(() => { if (!root.hidden && !document.hidden) drawHome(); }, 30_000);
new ResizeObserver(() => requestAnimationFrame(scenery)).observe(sky);
