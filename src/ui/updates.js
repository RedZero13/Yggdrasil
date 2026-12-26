import { h, icon, iconButton, favicon, hostname, count } from './dom.js';
import { app, call } from './state.js';
import { prettyKey } from '/shared/keys.js';
import { locale } from '/shared/language.js';

export const EVERY = [[15, 'Every 15 minutes'], [60, 'Every hour'], [360, 'Every 6 hours'], [1440, 'Once a day']];
export const WHEN = [['any', 'Anything changes'], ['drop', 'A price goes down'], ['appears', 'Some words appear'], ['gone', 'Some words go away']];
const VIEWS = { inbox: 'Inbox', pages: 'Watched pages', feeds: 'Sites you follow' };

export const ago = (t) => {
  const m = Math.round((Date.now() - t) / 60_000);
  if (m < 1) return 'Just now';
  if (m < 60) return `${m} min ago`;
  if (m < 1440) return `${Math.round(m / 60)} h ago`;
  return new Date(t).toLocaleDateString(locale(), { day: 'numeric', month: 'short' });
};
export const pick = (options, value, label, onpick) => h('select', { 'aria-label': label, onchange() { onpick(options[this.selectedIndex][0]); } }, options.map(([v, t]) => h('option', { selected: v === value }, t)));

/** The marked-up change: what went, what came, and which heading it was under. */
function diffOf(item) {
  let under = '';
  return h('div.diff', (item.diff ?? []).flatMap((d) => {
    const head = d.under && d.under !== under ? h('p.under', d.under) : null;
    under = d.under ?? '';
    return [head, d.was && h('p.was', h('span.sr', 'Before: '), d.was), d.now && h('p.now', h('span.sr', 'Now: '), d.now)];
  }), item.total > (item.diff?.length ?? 0) ? h('p.help', `And ${item.total - item.diff.length} more.`) : '');
}

export function updatesPage() {
  let view = app.section.updates ?? 'inbox';
  const open = new Set();
  const nav = h('nav', { 'aria-label': 'Updates sections' });
  const title = h('h2');
  const tools = h('div.actions');
  const note = h('p.help', { role: 'status' });
  const list = h('div.updates');
  const body = h('div.content', h('div.head', title, tools), note, list);
  const el = h('div.page.library', { tabindex: '-1' }, nav, body);
  const adder = (placeholder, label, onadd) => {
    const input = h('input', { type: 'text', placeholder, 'aria-label': label, spellcheck: 'false' });
    return h('form.inline', { onsubmit: async (e) => { e.preventDefault(); if (!input.value.trim()) return; note.textContent = 'Looking…'; const problem = await onadd(input.value); note.textContent = problem ?? ''; if (!problem) input.value = ''; } }, input, h('button', label));
  };

  const inbox = (i) => {
    const more = i.diff?.length || i.more?.length;
    const shown = open.has(i.id);
    return h(`article.update${i.read ? '' : '.unread'}`, h('div.line', h('button.link', { title: i.url, onclick: (e) => { call('markUpdate', i.id); call('go', i.url, !e.shiftKey); } }, h('span.seat', favicon(i.icon, i.url, 20)), h('span.words', h('strong', i.headline), h('span.sub', `${i.title} · ${hostname(i.url)} · ${ago(i.at)}`))),
      more ? h('button.toggle', { 'aria-expanded': String(shown), onclick: () => { if (shown) open.delete(i.id); else open.add(i.id); call('markUpdate', i.id); draw(); } }, i.kind === 'change' ? (i.total > 1 ? `${i.total} changes` : 'Details') : 'Preview', icon('chevron-down', 16)) : '',
      iconButton('x', `Remove ${i.headline}`, () => call('dropUpdate', i.id))),
    shown ? (i.kind === 'change' ? diffOf(i) : h('p.preview', i.more[0])) : '');
  };
  const status = (x) => (x.checking ? 'Checking now' : x.paused ? 'Paused' : x.error ? x.error : x.at ? `Checked ${ago(x.at).toLowerCase()}${x.changedAt ? `, last changed ${ago(x.changedAt).toLowerCase()}` : ''}` : 'Waiting for the first look');
  const source = (x, ...controls) => h(`article.source${x.error ? '.problem-row' : ''}`, h('div.line', h('button.link', { title: x.url, onclick: () => call('go', x.site ?? x.url, true) }, h('span.seat', favicon(x.icon, x.site ?? x.url, 20)), h('span.words', h('strong', x.title), h('span.sub', x.about ? `Only “${x.about.slice(0, 60)}”` : hostname(x.site ?? x.url)))),
    iconButton('refresh-cw', `Check ${x.title} now`, () => call('checkWatch', x.id), { disabled: x.checking }), controls, iconButton('trash-2', `Stop ${x.site ? 'following' : 'watching'} ${x.title}`, () => call('removeWatch', x.id))), h('p.state', status(x)));

  function draw() {
    const w = app.watch;
    const focused = document.activeElement?.closest('article') && el.contains(document.activeElement) ? [...list.children].indexOf(document.activeElement.closest('article')) : -1;
    const counts = { inbox: w.unread, pages: w.pages.length, feeds: w.feeds.length };
    nav.replaceChildren(h('h1', 'Updates'), ...Object.entries(VIEWS).map(([id, name]) => h('button', { 'aria-current': id === view ? 'page' : null, onclick: () => go(id) }, h('span.title', { translate: 'no' }, name), counts[id] ? h(`span.num${id === 'inbox' ? '.count' : ''}`, String(counts[id])) : '')));
    title.textContent = VIEWS[view];
    if (view === 'inbox') {
      tools.replaceChildren(...(w.items.length ? [h('button', { disabled: !w.unread, onclick: () => call('markUpdate', null) }, 'Mark all as read'), h('button.quiet', { onclick: () => call('dropUpdate', null) }, 'Clear all')] : []));
      list.replaceChildren(...w.items.map(inbox), w.items.length ? '' : h('div.blank', icon('bell', 28), h('p', 'Nothing new'), h('p.help', 'Watch a page and Yggdrasil tells you when it changes, and what changed. Open the page, then choose the bell in the toolbar. Following a site brings its new posts here.'),
        h('div.actions', h('button.primary', { onclick: () => go('pages') }, 'Watch a page'), h('button', { onclick: () => go('feeds') }, 'Follow a site'))));
    } else if (view === 'pages') {
      if (!tools.querySelector('form') || tools.dataset.view !== view) tools.replaceChildren(adder('example.com/page', 'Watch', async (v) => ((await call('watchAddress', v)) ? null : 'Enter a web address.')));
      list.replaceChildren(...w.pages.map((p) => {
        const words = ['appears', 'gone'].includes(p.when) && h('input', { type: 'text', value: p.text, 'aria-label': 'Words to look for', placeholder: 'Words to look for', onchange() { call('editWatch', p.id, { text: this.value.trim() }); } });
        const row = source(p, iconButton(p.paused || p.error ? 'play' : 'pause', `${p.paused || p.error ? 'Resume' : 'Pause'} ${p.title}`, () => call('editWatch', p.id, { paused: !(p.paused || p.error) })));
        row.append(h('div.options', h('span', 'Tell me when'), pick(WHEN, p.when, `When to tell me about ${p.title}`, (when) => call('editWatch', p.id, { when })), words, pick(EVERY, p.every, `How often to check ${p.title}`, (every) => call('editWatch', p.id, { every }))));
        return row;
      }), w.pages.length ? h('p.help', 'Pages are checked while Yggdrasil is open. The comparison happens on this computer, and the summaries follow fixed rules, not AI.') : h('div.blank', icon('bell-ring', 28), h('p', 'No pages watched yet'), h('p.help', 'Prices, tickets, job pages, exam results, timetables: anything that might change. Pages you sign in to work too, because they’re read with your own sign-in.')));
    } else {
      if (!tools.querySelector('form') || tools.dataset.view !== view) tools.replaceChildren(adder('Address of an RSS or Atom feed', 'Follow', (v) => call('followAddress', v)));
      list.replaceChildren(...w.feeds.map((f) => source(f)), w.feeds.length ? '' : h('div.blank', icon('rss', 28), h('p', 'You don’t follow any sites'), h('p.help', `On a blog, news site or podcast page, press ${prettyKey('Mod+K', window.ygg.mac)} and type “follow”. New posts arrive here in order, with nothing chosen for you.`)));
    }
    tools.dataset.view = view;
    if (focused >= 0) list.children[focused]?.querySelector('button')?.focus();
  }
  function go(id) { if (VIEWS[id]) { view = id; app.section.updates = id; note.textContent = ''; draw(); body.scrollTop = 0; } }
  draw();
  const timer = setInterval(() => { if (!el.contains(document.activeElement) || document.activeElement === el) draw(); }, 30_000);
  return { el, focus: () => el.focus(), go, show(id) { view = 'inbox'; open.add(id); draw(); list.querySelector('.toggle[aria-expanded="true"]')?.scrollIntoView({ block: 'center' }); }, update: () => { if (!list.contains(document.activeElement) || !['INPUT', 'SELECT'].includes(document.activeElement.tagName)) draw(); }, destroy: () => clearInterval(timer), count };
}
