import { app } from './state.js';
import { h, icon, favicon, hostname } from './dom.js';
import { prettyKey } from '/shared/keys.js';

const { ygg } = window;
export const GLYPH = { search: 'search', command: 'terminal', sum: 'calculator', task: 'list-plus', url: 'globe' };
let serial = 0;

/** The command field, used by both the Home screen and the floating bar. */
export function commandField({ placeholder, value = '', onDone = () => {}, newTab = () => false, idle = true }) {
  const id = `list-${serial++}`;
  let items = [];
  let selected = 0;
  let asked = 0;
  const input = h('input', {
    type: 'text', placeholder, value, spellcheck: 'false', autocomplete: 'off', role: 'combobox', 'aria-expanded': 'false', 'aria-controls': id, 'aria-label': placeholder,
  });
  const list = h('ul.results', { id, role: 'listbox', hidden: true });
  const el = h('div.command', h('div.field', icon('search', 20), input), list);

  const run = async (item, event) => {
    if (!item) return;
    const { run: r } = item;
    if (r.task !== undefined) {
      if (!r.task) return;
      await ygg.call('addTask', r.task);
      reset();
      if (!el.closest('.home')) onDone();
      return;
    }
    if (r.copy) { await navigator.clipboard?.writeText(r.copy).catch(() => {}); input.value = r.copy; input.select(); hide(); return; }
    reset();
    onDone();
    if (r.command) ygg.call('command', r.command);
    else if (r.tab) ygg.call('activate', r.tab);
    else if (r.call) ygg.call(...r.call);
    else if (r.url) ygg.call('go', r.url, newTab() || event?.ctrlKey || event?.metaKey || event?.altKey);
  };
  const hide = () => { list.hidden = true; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); };
  const reset = () => { input.value = ''; items = []; hide(); };
  const select = (i) => {
    selected = (i + items.length) % items.length;
    [...list.children].forEach((li, n) => li.setAttribute('aria-selected', String(n === selected)));
    list.children[selected]?.scrollIntoView({ block: 'nearest' });
    input.setAttribute('aria-activedescendant', `${id}-${selected}`);
  };
  const row = (item, i) => h('li', {
    id: `${id}-${i}`, role: 'option', 'aria-selected': 'false', 'data-kind': item.kind,
    onpointermove: () => { if (i !== selected) select(i); }, onpointerdown: (e) => e.preventDefault(), onclick: (e) => run(item, e),
  },
  GLYPH[item.kind] && !(item.kind === 'url' && item.icon) ? h('span.fav', icon(GLYPH[item.kind])) : favicon(item.icon, item.run.url ?? `https://${item.sub}`),
  h('span.title', { translate: ['command', 'answer', 'task', 'search', 'url'].includes(item.kind) || item.run?.command ? null : 'no' }, item.title),
  item.key ? h('kbd', prettyKey(item.key, ygg.mac)) : item.sub && h('span.sub', item.kind === 'tab' ? `Switch to tab · ${item.sub}` : ['history', 'bookmark'].includes(item.kind) ? hostname(item.sub) : item.sub));

  /** What the search engine suggests goes below, so nothing moves under someone's finger. */
  const hint = async (turn, text) => {
    await new Promise((r) => { setTimeout(r, 120); }); // Not one request for every letter of a fast typist.
    const more = turn === asked ? await ygg.call('searchHints', text) : [];
    if (turn !== asked || !more.length || list.hidden) return;
    const at = items.length;
    items = [...items, ...more];
    list.append(...more.map((item, i) => row(item, at + i)));
  };
  const refresh = async () => {
    const turn = ++asked;
    const text = input.value;
    if (!text.trim() && !idle) { items = []; hide(); return; }
    const next = await ygg.call('suggest', text);
    if (turn !== asked) return; // An older answer arrived late.
    items = next;
    list.replaceChildren(...items.map(row));
    list.hidden = !items.length;
    input.setAttribute('aria-expanded', String(items.length > 0));
    if (items.length) select(0);
    if (app.settings['search.hints'] && text.trim()) hint(turn, text);
  };
  input.onkeydown = async (e) => {
    if (e.isComposing) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { if (items.length && !list.hidden) { e.preventDefault(); select(selected + (e.key === 'ArrowDown' ? 1 : -1)); } }
    else if (e.key === 'Enter') {
      e.preventDefault();
      const text = input.value;
      if (!text.trim() && !items.length) return;
      if (pending) await pending; // Enter pressed before results came back: wait, don't run a stale row.
      run(items[selected], e);
    } else if (e.key === 'Escape' && el.closest('.home')) { reset(); }
  };
  let pending = null;
  input.oninput = () => { const p = refresh().finally(() => { if (pending === p) pending = null; }); pending = p; };
  if (!idle) input.onblur = hide;
  return { el, input, refresh, focus: () => { input.focus(); input.select(); } };
}
