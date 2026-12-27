// A month, with a mark on each day that has something to do. For Home, on the computer and the phone.
import { h, iconButton } from './dom.js';
import { locale } from '/shared/language.js';

const same = (a, b) => a.toDateString() === b.toDateString();

/** @param tasks gives the things to do, each with when it's due  @param words says what one is, and when */
export function calendar({ tasks, words }) {
  let ahead = 0; let chosen = null; let drawn = '';
  const name = h('strong', { 'aria-live': 'polite' });
  const grid = h('table.due-month');
  const list = h('ul.that-day');
  const step = (n) => () => { ahead += n; chosen = null; draw(); };
  const today = h('button.quiet', { onclick: () => { ahead = 0; chosen = null; draw(); } }, 'Today');
  const head = h('div.month-head', name, today, iconButton('chevron-left', 'Previous month', step(-1)), iconButton('chevron-right', 'Next month', step(1)));
  function draw() {
    const now = new Date();
    const due = tasks().filter((t) => t.due && !t.done);
    const next = JSON.stringify([ahead, chosen, now.toDateString(), locale(), due.map((t) => [t.text, t.due])]);
    if (next === drawn) return;
    drawn = next;
    const lang = new Intl.Locale(locale());
    const starts = (lang.getWeekInfo?.() ?? lang.weekInfo)?.firstDay ?? 1;
    const first = new Date(now.getFullYear(), now.getMonth() + ahead, 1);
    const at = new Date(first); at.setDate(1 - ((first.getDay() - starts + 7) % 7));
    name.textContent = first.toLocaleDateString(locale(), { month: 'long', year: 'numeric' });
    today.hidden = !ahead;
    const days = Array.from({ length: 42 }, (_, i) => new Date(at.getFullYear(), at.getMonth(), at.getDate() + i));
    const weeks = Array.from({ length: 6 }, (_, i) => days.slice(i * 7, i * 7 + 7)).filter((w) => w.some((d) => d.getMonth() === first.getMonth()));
    const cell = (d) => {
      if (d.getMonth() !== first.getMonth()) return h('td');
      const mine = due.filter((t) => same(new Date(t.due), d));
      const long = d.toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long' });
      return h('td', { 'aria-current': same(d, now) ? 'date' : null }, mine.length
        ? h('button.has', { 'aria-pressed': String(chosen === d.toDateString()), 'aria-label': `${long}, ${mine.length} to do`, onclick: () => { chosen = chosen === d.toDateString() ? null : d.toDateString(); draw(); grid.querySelector('[aria-pressed="true"]')?.focus(); } }, String(d.getDate()))
        : h('span', String(d.getDate())));
    };
    grid.replaceChildren(h('thead', h('tr', days.slice(0, 7).map((d) => h('th', { scope: 'col', 'aria-label': d.toLocaleDateString(locale(), { weekday: 'long' }) }, d.toLocaleDateString(locale(), { weekday: 'narrow' }))))),
      h('tbody', weeks.map((w) => h('tr', w.map(cell)))));
    const that = chosen ? due.filter((t) => new Date(t.due).toDateString() === chosen) : [];
    list.hidden = !that.length;
    list.replaceChildren(...that.sort((a, b) => a.due - b.due).map((t) => h('li', h('span', { translate: 'no' }, t.text), h('time', words(t)))));
  }
  return { body: [head, grid, list], update: draw };
}
