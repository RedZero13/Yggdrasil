import { articleCode, articlePage, readingCode, readingCss } from '/shared/reading.js';
import { ask, tell, on } from './native.js';
import { changed, history, isApple, keepIcon, isOurs, nameOf, resolve, settings, suite, sync, tabsFile } from './state.js';
import { web } from '/shared/syncer.js';
import { closeAll, question, toast } from './sheet.js';

const READ = 'https://read.yggdrasil.invalid/';
const { data } = tabsFile;
/** Tabs as they are right now. Private ones are never written down. */
export const tabs = { list: data.tabs.filter((t) => t.id && (t.url === '' || web(t.url))).map((t) => ({ ...t, title: String(t.title ?? '') })), current: data.current };
if (!tabs.list.length) tabs.list.push(fresh());
if (!tabs.list.some((t) => t.id === tabs.current)) tabs.current = tabs.list[0].id;

function fresh(more = {}) { return { id: crypto.randomUUID().slice(0, 13), url: '', title: '', ...more }; }
export const current = () => tabs.list.find((t) => t.id === tabs.current);
const find = (id) => tabs.list.find((t) => t.id === id);
/** The address a person would recognise: an article's own page, not the reading page made from it. */
export const addressOf = (t) => t.source ?? t.url;

function keep() {
  data.tabs = tabs.list.filter((t) => !t.private).map(({ id, url, title, source }) => ({ id, url: source ?? url, title }));
  data.current = tabs.current;
  tabsFile.save();
  sync.soon();
  changed();
}

export function show(id) {
  const t = find(id);
  if (!t) return;
  tabs.current = id;
  if (!t.url || t.failed) tell('none'); else tell('show', { id, private: !!t.private, url: t.source ?? t.url });
  if (t.source && t.asleep) { t.url = t.source; t.source = undefined; }
  t.asleep = false;
  keep();
}

/** Opens something typed, chosen or sent by another app. */
export function go(text, { fresh: other = false, behind = false, isPrivate = false } = {}) {
  const to = /^https?:\/\//i.test(text) && !/\s/.test(text) ? text : resolve(text)?.url;
  if (!to) return;
  let t = current();
  if (other || (isPrivate && !t.private)) {
    t = fresh({ private: isPrivate || (behind && t.private) || undefined, from: tabs.current });
    tabs.list.splice(tabs.list.findIndex((x) => x.id === tabs.current) + 1, 0, t);
  }
  Object.assign(t, { url: to, title: '', failed: null, source: undefined, progress: 0 });
  tell('open', { id: t.id, private: !!t.private, url: to, behind });
  if (!behind) { tabs.current = t.id; closeAll(); }
  keep();
}
export function newTab(isPrivate = false) {
  const t = fresh({ private: isPrivate || undefined });
  tabs.list.push(t);
  closeAll();
  show(t.id);
}
export function close(id, quiet = false) {
  const at = tabs.list.findIndex((t) => t.id === id);
  if (at < 0) return;
  const [t] = tabs.list.splice(at, 1);
  tell('close', { id });
  if (t.private && !tabs.list.some((x) => x.private)) { tell('clearPrivate'); suite.clearPrivate?.(); }
  if (!tabs.list.length) tabs.list.push(fresh());
  if (tabs.current === id) show((find(t.from) ?? tabs.list[Math.min(at, tabs.list.length - 1)]).id); else keep();
  if (!quiet && !t.private && t.url) toast(`${t.title || nameOf(addressOf(t))} was closed.`, 'Undo', () => { t.url = addressOf(t); t.source = undefined; tabs.list.splice(at, 0, t); show(t.id); });
}
export function closeMany(isPrivate) { for (const t of tabs.list.filter((x) => !!x.private === isPrivate)) close(t.id, true); }

/** The back gesture: a panel, then the page's own history, then the tab this one came from, then the home screen. */
export function back() {
  const t = current();
  if (t.source) { go(t.source); return; }
  if (t.url && !t.failed && t.back) { tell('back', { id: t.id }); return; }
  if (t.failed && t.back) { t.failed = null; show(t.id); return; }
  if (t.from && find(t.from)) { close(t.id, true); return; }
  if (t.url) { Object.assign(t, { url: '', title: '', failed: null, back: false }); tell('close', { id: t.id }); show(t.id); return; }
  tell('leave');
}
export const goHome = () => { const t = current(); if (t.url) { if (tabs.list.some((x) => !x.url && !x.private && !t.private)) show(tabs.list.find((x) => !x.url && !x.private).id); else newTab(!!t.private); } };

// ── Reading mode ──

let readability = null;
const look = () => ({ dark: document.documentElement.dataset.theme === 'dark', hue: settings.get('look.hue') });
export async function read() {
  const t = current();
  if (t.source) { go(t.source); return; }
  readability ??= await (await fetch('/lib/Readability.js')).text();
  const article = JSON.parse(await ask('run', { id: t.id, code: articleCode(readability) }) || 'null');
  if (!article) { toast('There’s no article to read on this page.'); return; }
  const source = t.url;
  // The size is an ordinary page's, so the phone's own text size counts here too.
  const head = `<meta name="viewport" content="width=device-width, initial-scale=1"><style>${readingCss(settings.get, look())}main{padding-top:2.5rem}</style>`;
  const at = await ask('article', { id: t.id, html: articlePage(article, head) });
  Object.assign(t, { url: at, source, title: article.title });
  keep();
}
export const isReading = (t = current()) => !!t.source;

// ── What the app says about its pages ──

on('page', (m) => {
  const t = find(m.id);
  if (!t) return;
  const reading = m.url.startsWith(READ);
  if (!reading && t.source && m.url !== t.url) t.source = undefined;
  if (t.failed && m.progress < 100) t.failed = null;
  Object.assign(t, { url: m.url && m.url !== 'about:blank' ? m.url : t.url, title: reading ? t.title : m.title || t.title, progress: m.progress, back: m.back, forward: m.forward, blocked: m.blocked });
  if (reading && m.progress === 100) tell('run', { id: t.id, code: readingCode(0) });
  if (reading) changed(); else keep();
});
on('arrived', (m) => {
  const t = find(m.id);
  if (t && !t.private && settings.get('privacy.history') && !isOurs(m.url)) { history.visit(m.url, m.title); sync.soon(); }
});
on('icon', (m) => { keepIcon(m.host, m.icon); changed(); });
on('slept', (m) => { const t = find(m.id); if (t) t.asleep = true; });
on('failed', (m) => { const t = find(m.id); if (!t) return; Object.assign(t, { failed: { url: m.url, why: m.why, http: m.http, listed: m.listed }, url: m.url, progress: 100 }); if (t.id === tabs.current) tell('none'); keep(); });
on('lost', (m) => { const t = find(m.id); if (!t) return; Object.assign(t, { failed: { url: addressOf(t), why: m.crashed ? 'crashed' : 'memory' }, progress: 100 }); if (t.id !== tabs.current && !m.crashed) { t.failed = null; t.asleep = true; } changed(); });
on('opened', (m) => { const from = tabs.list.findIndex((t) => t.id === m.from); tabs.list.splice(from + 1, 0, fresh({ id: m.id, private: m.private || undefined, from: m.from, url: 'about:blank' })); tabs.current = m.id; tell('show', { id: m.id, private: m.private, url: '' }); keep(); });
on('closing', (m) => close(m.id, true));
on('notice', (m) => toast(m.text));
on('asked', async ({ text, start }) => {
  if (start) { goHome(); closeAll(); if (start === 'search') { const { openAddress } = await import('./panels.js'); openAddress(''); } return; }
  if (text.startsWith('yggsync:')) { closeAll(); const { joinWith } = await import('./sync.js'); joinWith(text); return; }
  const link = /https?:\/\/\S+/.exec(text)?.[0] ?? text;
  go(link, { fresh: !!current().url });
});

const ASKS = {
  camera: 'use your camera', microphone: 'use your microphone', 'camera+microphone': 'use your camera and microphone', 'microphone+camera': 'use your camera and microphone', location: 'know where you are',
};
on('ask', async (m) => {
  const say = (v) => tell('answer', { key: m.key, say: v });
  if (m.what === 'app') { say(await Promise.resolve(suite.answer?.(m)).then((ok) => ({ ok: ok ?? null }), (err) => ({ error: err.message }))); return; }
  const host = m.host?.replace(/^www\./, '');
  if (m.id !== tabs.current && m.what !== 'download') { say(null); return; } // Only the page being looked at may ask.
  if (m.what === 'signin') { const { signIn } = await import('./panels.js'); say(await signIn(host, m.realm)); return; }
  const [title, text, yes] = m.what === 'download' ? [`Save ${m.name}?`, `From ${isOurs(`https://${host}/`) ? 'this app' : host || 'this page'}${m.size > 0 ? `, ${(m.size / 1e6).toFixed(1)} MB` : ''}. ${isApple ? 'You’ll find it in the Files app.' : 'It goes to your phone’s Downloads.'}`, 'Save']
    : m.what === 'outside' ? [`Open ${m.app}?`, 'This page wants to open another app.', 'Open']
      : m.what === 'video' ? ['Play protected video?', `${host} uses your phone’s built-in copy protection, which gives it a way to recognise this phone.`, 'Play'] : [`Let ${host} ${ASKS[m.what] ?? 'do that'}?`, '', 'Allow'];
  say({ yes: await question(title, text, [['no', m.what === 'download' ? 'Cancel' : 'Don’t allow'], ['yes', yes, 'primary']]) === 'yes' });
});
