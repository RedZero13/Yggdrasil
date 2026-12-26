import { h, icon, iconButton } from '/ui/dom.js';
import { tell } from './native.js';

/** For words that people or sites wrote. */
export const OWN = { translate: 'no' };
const open = [];
/** Whether there's room for tabs along the top, as on a tablet. */
export const isWide = () => 'wide' in document.documentElement.dataset;
const putBack = (box) => { const bar = document.getElementById('bar'); if (isWide()) bar.append(box); else bar.prepend(box); };
let ids = 0;
let docked = false;
/** While a panel is open the interface sits in front of the page, and otherwise behind it. */
const front = () => tell('cover', { on: open.length > 0 || docked, dock: docked && !open.length });
export function dock(on) { docked = on; front(); }

/**
 * Opens a panel from the bottom of the screen. The back gesture, a tap outside and the button all close it.
 * @param fill call it with the panel's body to draw what's inside, again whenever it changes
 * @param options.at a kind of panel that has a place of its own on wide screens
 * @param options.theirs the title is a site's or a person's own words, so it's never translated
 * @returns { el, close, draw }
 */
export function sheet(title, fill, { full = false, at = '', tools = [], quiet = false, theirs = false, onclose } = {}) {
  const id = `sheet-${++ids}`;
  const body = h('div.body');
  const el = h(`dialog.sheet${full ? '.full' : ''}${at && `.${at}`}`, { closedby: 'any', 'aria-labelledby': id },
    h('header', h(`h1${quiet ? '.sr' : ''}`, { id, ...(theirs && OWN) }, title), h('div.tools', tools), iconButton('x', 'Close', () => el.close())), body);
  const me = { el, body, close: () => el.close(), draw: () => fill(body, me) };
  el.onclose = () => { open.splice(open.indexOf(me), 1); const box = el.querySelector('#toasts'); if (box) putBack(box); el.remove(); front(); onclose?.(el.returnValue); };
  // A tap on the shade lands on the dialog itself, for engines without closedby.
  if (!('closedBy' in HTMLDialogElement.prototype)) el.onclick = (e) => { if (e.target === el && e.clientY < el.getBoundingClientRect().top) el.close(); };
  document.body.append(el);
  open.push(me);
  me.draw();
  front();
  el.showModal();
  return me;
}
/** Closes the panel on top. @returns whether there was one */
export function closeTop() { const top = open.findLast((x) => x.el.open); top?.el.close('back'); return !!top; }
export const closeAll = () => { for (const x of open) x.el.close('back'); }; // Each leaves the list a moment later, in its own event.
export const redraw = () => { for (const s of open) if (s.live) s.draw(); };

/** A question with a few answers. Closing it is the same as the first, safe one. */
export const question = (title, text, answers, { theirs } = {}) => new Promise((done) => {
  const s = sheet(title, (body) => {
    body.replaceChildren(text ? h('p', text) : '', h('div.answers', answers.map(([value, label, kind], i) => h(`button${kind ? `.${kind}` : ''}`, { autofocus: i === 0, onclick: () => s.el.close(value) }, label))));
  }, { theirs, onclose: (value) => done(value && value !== 'back' ? value : answers[0][0]) });
});

export const row = (name, title, onclick, { sub, end, theirs, ...props } = {}) => h('button.item', { onclick, ...props }, typeof name === 'string' ? icon(name, 20) : name, h('span.words', h('span.title', theirs ? OWN : {}, title), sub && h('span.sub', sub)), end ?? '');

let timer = 0;
/** A short message, with something to do about it if that makes sense. It sits above the bar, or in the open panel. */
export function toast(text, action, then) {
  const box = document.getElementById('toasts');
  clearTimeout(timer);
  const at = open.at(-1)?.el;
  if (!at) putBack(box); else if (box.parentElement !== at) at.prepend(box);
  const hide = () => { box.replaceChildren(); putBack(box); };
  box.replaceChildren(h('p', text), action ? h('button', { onclick: () => { hide(); then(); } }, action) : '');
  timer = setTimeout(hide, action ? 9000 : 5000);
}
