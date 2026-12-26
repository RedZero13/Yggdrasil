import { translator } from '/shared/language.js';

const NAMES = ['title', 'aria-label', 'placeholder', 'aria-description'];
const SKIP = 'textarea, script, style, code, pre, [translate="no"], [contenteditable]';
const same = (text) => text;

/** Says something in the interface's language, for the few words that don't end up on the screen by way of it. */
export let say = same;
/** A last touch to every word drawn, whatever the language. */
let finish = same;
export const finishWith = (then) => { finish = then; };
let watching = false;
/** What was written in English before it was replaced, so that the language can change again. */
const texts = new WeakMap(); const names = new WeakMap();

function put(was, now, write) {
  const english = was && was.shown === now ? was.english : now;
  const shown = say(english);
  if (shown !== now) write(shown);
  return { english, shown };
}
const text = (n) => { if (say !== same || texts.has(n)) texts.set(n, put(texts.get(n), n.data, (to) => { n.data = to; })); };
function named(el) {
  const kept = names.get(el) ?? {};
  for (const k of NAMES) { const v = el.getAttribute(k); if (v) kept[k] = put(kept[k], v, (to) => el.setAttribute(k, to)); }
  names.set(el, kept);
}
function walk(n) {
  if (n.nodeType === 3) { text(n); return; }
  if (n.nodeType !== 1 || n.matches('[translate="no"], script, style')) return;
  named(n);
  if (!n.matches(SKIP)) for (const c of n.childNodes) walk(c);
}

/**
 * Puts the interface into another language as it's drawn, before anyone sees it. Nothing runs until it's first needed.
 * @param load gets the words of a language, or nothing if they can't be read
 */
export async function speak(lang, load, root = document.documentElement) {
  if (lang === root.lang && (finish === same || watching)) return;
  const words = lang === 'en' ? null : await load(lang);
  if (lang !== 'en' && !words) return;
  const said = words ? translator(words) : same;
  say = finish === same ? said : (text) => finish(said(text));
  root.lang = lang;
  if (!watching) {
    watching = true;
    new MutationObserver((list) => {
      for (const m of list) {
        if (m.type === 'childList') { if (!m.target.closest(SKIP)) m.addedNodes.forEach(walk); } else if (m.type === 'characterData') { if (m.target.parentElement && !m.target.parentElement.closest(SKIP)) text(m.target); } else if (!m.target.closest('[translate="no"]')) named(m.target);
      }
    }).observe(root, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: NAMES });
  }
  walk(root);
}
