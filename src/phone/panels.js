import { h, icon, iconButton, favicon, count } from '/ui/dom.js';
import { hostOf, siteOf } from '/shared/url.js';
import { calculate } from '/shared/calc.js';
import { parseWhen, sayWhen } from '/shared/when.js';
import { ask, tell } from './native.js';
import { boot, history, iconFor, isApple, isMarked, isOurs, keep, mark, nameOf, putOff, resolve, saved, setShields, settings, shieldsOff, suite, sync } from './state.js';
import { OWN, question, row, sheet, toast } from './sheet.js';
import { addressOf, close, closeMany, current, go, isReading, newTab, read, show, tabs } from './tabs.js';
import { locale } from '/shared/language.js';

export const ago = (t) => { const m = Math.round((Date.now() - t) / 60_000); return m < 1 ? 'just now' : m < 60 ? `${count(m, 'minute')} ago` : m < 1440 ? `${count(Math.round(m / 60), 'hour')} ago` : `${count(Math.round(m / 1440), 'day')} ago`; };
const bare = (url) => url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '');
const place = (x, onclick, end) => h('div.row', row(favicon(iconFor(x.url), x.url, 20), x.title || bare(x.url), onclick ?? (() => go(x.url)), { sub: x.sub ?? bare(x.url), theirs: true }), end);

// ── Typing an address ──

function suggestions(text) {
  const out = [];
  const task = /^\+\s*(.+)/.exec(text);
  if (task) {
    const { text: what, due } = parseWhen(task[1]);
    return [['check', `Add to do: ${what || task[1]}`, due ? sayWhen(due) : '', () => { saved.data.tasks.push({ id: crypto.randomUUID(), text: what || task[1], due, done: false }); keep(); toast('Added to your list.'); }]];
  }
  const sum = calculate(text);
  if (sum !== null) out.push(['calculator', String(sum), 'Tap to copy', () => { tell('copy', { text: String(sum) }); toast('Copied.'); }]);
  const to = resolve(text);
  if (to) out.push(to.type === 'url' ? ['globe', bare(to.url), 'Open', () => go(to.url), true] : ['search', to.query, `Search with ${to.engine.name}`, () => go(to.url), true]);
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  const fits = (x) => words.every((w) => `${x.title} ${x.url}`.toLowerCase().includes(w));
  const seen = new Set([to?.url]);
  const add = (list, then, note) => { for (const x of list) { if (seen.has(x.url) || out.length > 9) continue; seen.add(x.url); out.push([favicon(iconFor(x.url), x.url, 20), x.title || bare(x.url), note ?? bare(x.url), () => then(x), true]); } };
  add(tabs.list.filter((t) => t.url && t.id !== tabs.current && !!t.private === !!current().private && fits(t)).slice(0, 2), (t) => show(t.id), 'Switch to tab');
  add(saved.data.bookmarks.filter(fits).slice(0, 4), (x) => go(x.url));
  if (!current().private) add(history.search(text, 8), (x) => go(x.url));
  if (suite.suggest) for (const s of suite.suggest(text)) out.push(s);
  return out;
}

export function openAddress(text = isOurs(addressOf(current())) ? '' : addressOf(current()), { adding = false } = {}) {
  const t = current();
  const list = h('ul.results', { 'aria-label': 'Suggestions' });
  const said = h('span.sr', { role: 'status' });
  const input = h('input', { type: 'text', inputmode: 'url', enterkeyhint: 'go', autocapitalize: 'none', autocomplete: 'off', spellcheck: 'false', autofocus: true, 'aria-label': adding ? 'Address to add to Launch' : 'Search or enter address', placeholder: adding ? 'example.com' : 'Search or enter address', value: text, oninput: () => draw() });
  let first = null;
  const draw = () => {
    const typed = input.value.trim();
    const rows = adding ? [] : typed && input.value !== text ? suggestions(typed) : [];
    first = rows[0]?.[3];
    list.replaceChildren(...rows.map(([i, title, sub, then, theirs]) => h('li', row(i, title, () => { s.close(); then(); }, { sub, theirs }))));
    said.textContent = rows.length ? count(rows.length, 'suggestion') : '';
    here.hidden = adding || !!(typed && input.value !== text);
    clear.hidden = !input.value;
  };
  const clear = iconButton('x', 'Clear', () => { input.value = ''; input.focus(); draw(); }, { type: 'button' });
  const here = h('div', t.url && !adding && !isOurs(addressOf(t)) ? h('div.quick', h('button', { onclick: () => { tell('copy', { text: addressOf(t) }); s.close(); toast('Address copied.'); } }, icon('copy', 18), 'Copy'), h('button', { onclick: () => { s.close(); share(t); } }, icon('send', 18), 'Share')) : '');
  const form = h('form.address', { onsubmit(e) {
    e.preventDefault();
    const typed = input.value.trim();
    if (!typed) return;
    s.close();
    if (adding) { const to = resolve(typed); if (to?.type === 'url') mark(to.url, bare(to.url), true); else toast('That isn’t a web address.'); } else if (typed === text) go(typed); else first?.();
  } }, icon(t.private ? 'hat-glasses' : 'search', 20), input, clear);
  const s = sheet(adding ? 'Add a site to Launch' : 'Address', (body) => { body.replaceChildren(form, said, here, list); draw(); }, { full: true, at: 'typing' });
  input.focus();
  input.select();
}

// ── The page's menu ──

/** An iPad asks for the desktop version unless told otherwise. */
const isDesktop = (t) => t.desktop ?? boot.system === 'ipados';
export const share = (t) => tell('share', { text: addressOf(t), title: t.title ?? '' });
export function openMenu() {
  const t = current();
  const on = !!t.url && !t.failed;
  const web = on && !isOurs(addressOf(t));
  const url = addressOf(t);
  const marked = isMarked(url);
  const s = sheet('Menu', (body) => {
    const act = (then) => () => { s.close(); then(); };
    const big = (name, label, then, props = {}) => h('button', { onclick: act(then), ...props }, icon(name, 22), h('span', label));
    body.replaceChildren(
      h('div.grid', { role: 'group', 'aria-label': 'This page' },
        big('arrow-right', 'Forward', () => tell('forward', { id: t.id }), { disabled: !on || !t.forward }),
        t.progress < 100 && on ? big('x', 'Stop', () => tell('stop', { id: t.id })) : big('rotate-cw', 'Reload', () => (t.failed ? go(t.failed.url) : tell('reload', { id: t.id })), { disabled: !t.url }),
        big('bookmark', marked ? 'Bookmarked' : 'Bookmark', () => { mark(url, t.title); toast(marked ? 'Bookmark removed.' : 'Bookmarked.', marked ? 'Undo' : undefined, () => mark(url, t.title)); }, { disabled: !web, 'aria-pressed': String(marked) }),
        big('send', 'Share', () => share(t), { disabled: !web })),
      web ? h('div.items',
        row('book-open', isReading(t) ? 'Leave reading mode' : 'Reading mode', act(read)),
        row('text-cursor-input', 'Find in page', act(() => import('./app.js').then((a) => a.openFind()))),
        row('clock', 'Save for later', act(() => { putOff(url, t.title); toast('Saved for later.'); })),
        saved.data.bookmarks.some((b) => b.url === url && b.home) ? '' : row('house', 'Add to Home', act(() => { mark(url, t.title, true); toast('Added to your Home screen.'); })),
        row('monitor', isDesktop(t) ? (isApple ? 'Mobile version of this site' : 'Phone version of this site') : 'Desktop version of this site', act(() => { t.desktop = !isDesktop(t); tell('desktop', { id: t.id, on: t.desktop }); })),
        row('printer', 'Print or save as PDF', act(() => tell('print', { id: t.id })))) : '',
      h('div.items',
        row('plus', 'New tab', act(() => newTab())),
        boot.private ? row('hat-glasses', 'New private tab', act(() => newTab(true))) : '',
        suite.menu ? suite.menu(act) : '',
        row('notebook-pen', 'Notes, memos and journal', act(() => import('./notes.js').then((m) => m.openNotes()))),
        row('library', 'Bookmarks, later and history', act(() => openLibrary())),
        row('settings', 'Settings', act(() => import('./settings.js').then((m) => m.openSettings())))));
  }, { quiet: true, at: 'menu' });
}

// ── Tabs ──

export function openTabs(view = current().private ? 'private' : 'open') {
  const s = sheet('Tabs', (body) => {
    const list = tabs.list.filter((t) => !!t.private === (view === 'private'));
    const views = [['open', 'Open'], ...(boot.private ? [['private', 'Private']] : []), ['devices', 'Other devices']];
    const pick = h('div.segments', { role: 'group', 'aria-label': 'Which tabs' }, views.map(([id, label]) => h('button', { 'aria-pressed': String(view === id), onclick: () => { view = id; s.draw(); body.querySelector('[aria-pressed="true"]').focus(); } }, label)));
    if (view === 'devices') { body.replaceChildren(pick, ...devices()); return; }
    body.replaceChildren(pick,
      h('ul.tabs', list.map((t) => {
        const name = t.url ? t.title || bare(addressOf(t)) : 'Home';
        return h('li.row', { 'aria-current': t.id === tabs.current ? 'true' : null },
          row(t.url ? favicon(t.private ? null : iconFor(addressOf(t)), addressOf(t), 20) : 'house', name, () => { s.close(); show(t.id); }, { sub: t.url ? nameOf(addressOf(t)) : '', theirs: !!t.url }),
          iconButton('x', `Close ${name}`, () => { close(t.id); s.draw(); body.querySelector('.tabs button')?.focus(); }));
      })),
      list.length ? '' : h('p.empty', 'No private tabs are open. What you do in one is forgotten when you close them all.'),
      h('div.actions', h('button.primary', { onclick: () => newTab(view === 'private') }, view === 'private' ? 'New private tab' : 'New tab'),
        list.length > 1 || view === 'private' ? h('button', { disabled: !list.length, onclick: async () => {
          if (await question(`Close ${count(list.length, 'tab')}?`, '', [['no', 'Keep them'], ['yes', 'Close all', 'danger']]) !== 'yes') return;
          s.close(); closeMany(view === 'private');
        } }, 'Close all') : ''));
  }, { full: true });
  s.live = true;
}
function devices() {
  if (!sync.isOn) return [h('p.empty', 'Turn on Sync to pick up the tabs you left open on your computers.'), h('div.actions', h('button.primary', { onclick: () => import('./sync.js').then((m) => m.openSync()) }, 'Set up Sync'))];
  return [...sync.others.flatMap((d) => [h('h2', `${d.name}, ${ago(d.at)}`), ...d.tabs.map((x) => place(x, () => go(x.url, { fresh: !!current().url })))]), sync.others.some((d) => d.tabs.length) ? '' : h('p.empty', 'No tabs from other devices yet.')];
}

// ── Library ──

export function openLibrary(view = 'bookmarks') {
  let query = '';
  const search = h('input', { type: 'search', placeholder: 'Search', 'aria-label': 'Search your library', oninput() { query = this.value.trim().toLowerCase(); rows(); } });
  const list = h('div.items');
  const views = [['bookmarks', 'Bookmarks'], ...((saved.data.collections ?? []).length ? [['collections', 'Collections']] : []), ['later', 'Later'], ['history', 'History']];
  const pick = h('div.segments', { role: 'group', 'aria-label': 'What to show' });
  const fits = (x) => !query || `${x.title} ${x.url}`.toLowerCase().includes(query);
  let shown = 200;
  let of = '';
  const nearing = new IntersectionObserver((seen) => { for (const e of seen) if (e.isIntersecting) e.target.click(); }, { rootMargin: '600px' });
  const rows = () => {
    nearing.disconnect();
    pick.replaceChildren(...views.map(([id, label]) => h('button', { 'aria-pressed': String(view === id), onclick: () => { view = id; rows(); pick.querySelector('[aria-pressed="true"]').focus(); } }, label)));
    const bin = (label, then) => iconButton('trash-2', label, () => { then(); rows(); list.querySelector('button')?.focus(); });
    if (view === 'history') {
      let day = '';
      const all = history.recent(query, 200);
      const days = new Intl.DateTimeFormat(locale(), { weekday: 'long', day: 'numeric', month: 'long' });
      list.replaceChildren(...all.flatMap((x) => { const d = days.format(x.at); const head = d === day ? [] : [h('h2', d)]; day = d; return [...head, place(x, null, bin(`Forget ${x.title || x.url}`, () => { history.remove(x.url); sync.soon(); }))]; }),
        all.length ? '' : h('p.empty', query ? `Nothing matches “${query}”.` : 'Pages you visit appear here. They stay on this phone unless you choose to sync them.'));
      return;
    }
    if (view === 'collections') { // Made on a computer, read here.
      const mine = (saved.data.collections ?? []).map((c) => [c, c.items.filter((x) => fits(x) || c.name.toLowerCase().includes(query))]).filter(([, xs]) => !query || xs.length);
      list.replaceChildren(...mine.flatMap(([c, xs]) => [h('h2', c.name ? OWN : {}, c.name || 'Unnamed collection'), c.note ? h('p.help', OWN, c.note) : '', ...xs.flatMap((x) => [place(x), x.note ? h('p.help', OWN, x.note) : ''])]), mine.length ? '' : h('p.empty', `Nothing matches “${query}”.`));
      return;
    }
    const all = saved.data[view].filter(fits);
    const at = `${view} ${query}`;
    if (at !== of) { of = at; shown = 200; }
    // In folders, and only as many as anyone has scrolled to: years of bookmarks would keep the phone busy for seconds.
    const sorted = all.map((x, i) => [x.folder ?? '', i, x]).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] - b[1]));
    const line = ([f, , x], i) => [f && (!i || sorted[i - 1][0] !== f) && h('h2', OWN, f), place(x, null, bin(`Delete ${x.title}`, () => { const from = view; saved.data[from] = saved.data[from].filter((y) => y !== x); keep(); toast('Deleted.', 'Undo', () => { saved.data[from].unshift(x); keep(); rows(); }); }))];
    const part = (from) => {
      const upTo = Math.min(sorted.length, Math.max(shown, from + 200));
      const lines = sorted.slice(from, upTo).flatMap((x, i) => line(x, from + i)).filter(Boolean);
      if (upTo === sorted.length) return lines;
      const more = h('button', { onclick() {
        nearing.unobserve(more);
        const here = document.activeElement === more;
        shown = upTo + 200;
        const next = part(upTo);
        more.replaceWith(...next);
        if (here) next.map((x) => (x.matches('button') ? x : x.querySelector('button'))).find(Boolean)?.focus();
      } }, 'Show more');
      nearing.observe(more);
      return [...lines, more];
    };
    list.replaceChildren(...part(0),
      all.length ? '' : h('p.empty', query ? `Nothing matches “${query}”.` : view === 'later' ? 'Pages you save to read later wait here.' : 'Bookmark a page from the menu and it appears here, and on your computers if you use Sync.'));
  };
  sheet('Library', (body) => { body.replaceChildren(pick, search, list); rows(); }, { full: true });
}

// ── This site ──

export function openSite() {
  const t = current();
  const url = addressOf(t);
  const host = hostOf(url).replace(/^www\./, '');
  const s = sheet(host, (body) => {
    const off = shieldsOff(url);
    const secure = url.startsWith('https:');
    body.replaceChildren(
      h('p.state', icon(secure ? 'lock' : 'lock-open', 20), secure ? 'The connection is encrypted.' : 'This connection isn’t encrypted. Anyone on the network can read what you send.'),
      h('label.setting', h('span', h('span.label', { id: 'sh' }, 'Shields'), h('span.help', off ? 'Ads and trackers can load on this site.' : t.blocked ? `${count(t.blocked, 'request')} blocked on this page.` : t.blocked === null ? 'Ads and trackers are stopped before they load.' : 'Nothing has needed blocking on this page.')),
        h('input.switch', { type: 'checkbox', role: 'switch', checked: !off, 'aria-labelledby': 'sh', disabled: !settings.get('shields.enabled'), onchange(e) { setShields(url, e.target.checked); s.draw(); body.querySelector('.switch').focus(); tell('reload', { id: t.id }); } })),
      h('p.help', off ? '' : 'If something on this site is broken, turn Shields off here.'),
      h('div.actions', h('button', { onclick: async () => {
        if (await question(`Sign out of ${siteOf(url)}?`, 'This deletes the cookies and data it keeps on this phone.', [['no', 'Cancel'], ['yes', 'Delete', 'danger']]) !== 'yes') return;
        await ask('forget', { site: url }); s.close(); tell('reload', { id: t.id }); toast('Cookies and data deleted.');
      } }, 'Delete cookies and data')));
  }, { theirs: true, at: 'site' });
}

/** A press held on a link or picture. */
export function openHeld({ link, image, text }) {
  const s = sheet(text || bare(link || image).slice(0, 80), (body) => {
    const act = (then) => () => { s.close(); then(); };
    body.replaceChildren(h('div.items', link ? [
      row('plus', 'Open in new tab', act(() => { go(link, { fresh: true, behind: true }); toast('Opened in a new tab.', 'Switch', () => show(tabs.list[tabs.list.findIndex((t) => t.id === tabs.current) + 1].id)); })),
      boot.private && !current().private ? row('hat-glasses', 'Open in private tab', act(() => go(link, { isPrivate: true }))) : '',
      row('copy', 'Copy link', act(() => { tell('copy', { text: link }); toast('Link copied.'); })),
      row('send', 'Share link', act(() => tell('share', { text: link }))),
      row('clock', 'Save link for later', act(() => { putOff(link, text || bare(link)); toast('Saved for later.'); })),
    ] : '', image ? [row('image', 'Open picture', act(() => go(image, { fresh: true }))), row('download', 'Save picture', act(() => tell('fetchFile', { id: current().id, url: image })))] : ''));
  }, { theirs: true });
}

export const signIn = (host, realm) => new Promise((done) => {
  let said = null;
  const user = h('input', { type: 'text', autocomplete: 'username', autocapitalize: 'none', autofocus: true, required: true, id: 'si-u' });
  const pass = h('input', { type: 'password', autocomplete: 'current-password', id: 'si-p' });
  const s = sheet(`Sign in to ${host}`, (body) => body.replaceChildren(h('form.stack', { onsubmit(e) { e.preventDefault(); said = { user: user.value, pass: pass.value }; s.close(); } }, realm ? h('p.help', `It says: “${realm.slice(0, 80)}”`) : '', h('label', { for: 'si-u' }, 'User name'), user, h('label', { for: 'si-p' }, 'Password'), pass, h('div.actions', h('button.primary', 'Sign in')))), { onclose: () => done(said) });
});

