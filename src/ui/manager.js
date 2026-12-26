import { h, icon, iconButton, favicon, bytes, count } from './dom.js';
import { app, call } from './state.js';

/** What every part of the browser is using, with a way to stop it. */
export function managerPage() {
  let by = 'bytes';
  const total = h('p.figure');
  const words = h('p.lede');
  const rows = h('tbody');
  const sorter = (key, name) => h('button', { onclick: () => { by = key; draw(); } }, name, icon('arrow-down', 14));
  const heads = { name: h('th', { scope: 'col' }, 'What'), bytes: h('th.n', { scope: 'col' }, sorter('bytes', 'Memory')), cpu: h('th.n', { scope: 'col' }, sorter('cpu', 'Processor')) };
  const free = h('button', { onclick: async () => { await call('command', 'tab.sleep'); setTimeout(draw, 500); } }, 'Free up memory');
  const el = h('div.page.manager', { tabindex: '-1' }, h('div.sheet', h('div.managerhead', h('div', h('h1', 'Task manager'), total, words), h('div.actions', free, h('button', { onclick: () => call('command', 'open.settings').then(() => window.dispatchEvent(new CustomEvent('go-section', { detail: 'efficiency' }))) }, 'Memory settings'))),
    h('table', h('thead', h('tr', heads.name, heads.bytes, heads.cpu, h('th', { scope: 'col' }, h('span.sr', 'Actions')))), rows)));
  async function draw() {
    if (el.contains(document.activeElement) && rows.contains(document.activeElement)) return; // Don't move a button someone is on.
    const all = await call('processes');
    all.sort((a, b) => b[by] - a[by]);
    for (const k of ['bytes', 'cpu']) heads[k].setAttribute('aria-sort', k === by ? 'descending' : 'none');
    const tabs = app.state.tabs.filter((t) => !t.page);
    const asleep = tabs.filter((t) => t.asleep).length;
    total.textContent = bytes(all.reduce((n, p) => n + p.bytes, 0));
    words.textContent = `${count(all.length, 'process', 'processes')}, ${count(tabs.length, 'tab')} in this window${asleep ? `, ${asleep} asleep` : ''}`;
    const line = (name, p, tools) => h('tr', h('th', { scope: 'row' }, name), h('td.n', bytes(p.bytes)), h('td.n', `${p.cpu.toFixed(p.cpu < 10 ? 1 : 0)}%`), h('td.do', tools));
    rows.replaceChildren(...all.map((p) => {
      if (!p.tabs.length) return line([h('span.fav', icon('cpu', 16)), h('span.title', p.name)], p, '');
      const [t] = p.tabs;
      const names = p.tabs.map((x) => x.title).join(', ');
      return line([favicon(t.icon, t.url), h('span.title', names)], p, [
        p.tabs.length === 1 && !t.active && iconButton('moon', `Put ${t.title} to sleep`, () => call('sleepTab', t.id).then(() => { document.activeElement.blur(); setTimeout(draw, 400); })),
        p.tabs.length === 1 && iconButton('x', `Close ${t.title}`, () => call('endTab', t.id).then(() => { document.activeElement?.blur(); setTimeout(draw, 400); }))]);
    }));
  }
  draw();
  const timer = setInterval(() => { if (!document.hidden) draw(); }, 2000);
  return { el, focus: () => el.focus(), destroy: () => clearInterval(timer) };
}
