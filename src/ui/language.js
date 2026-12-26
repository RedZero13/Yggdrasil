import { translator } from '/shared/language.js';
import { call } from './state.js';

const NAMES = ['title', 'aria-label', 'placeholder', 'aria-description'];
const SKIP = 'textarea, script, style, code, pre, [translate="no"], [contenteditable]';

/** Puts the interface into another language as it's drawn, before anyone sees it. Nothing runs when it's English. */
export async function speak(lang, root = document.documentElement) {
  if (lang === 'en') return;
  const words = await call('words', lang);
  if (!words) return;
  const say = translator(words);
  root.lang = lang;
  const text = (n) => { const to = say(n.data); if (to !== n.data) n.data = to; };
  const names = (el) => { for (const k of NAMES) { const v = el.getAttribute(k); if (v) { const to = say(v); if (to !== v) el.setAttribute(k, to); } } };
  const walk = (n) => {
    if (n.nodeType === 3) { text(n); return; }
    if (n.nodeType !== 1 || n.matches('[translate="no"], script, style')) return;
    names(n);
    if (!n.matches(SKIP)) for (const c of n.childNodes) walk(c);
  };
  new MutationObserver((list) => {
    for (const m of list) {
      if (m.type === 'childList') { if (!m.target.closest(SKIP)) m.addedNodes.forEach(walk); } else if (m.type === 'characterData') { if (m.target.parentElement && !m.target.parentElement.closest(SKIP)) text(m.target); } else if (!m.target.closest('[translate="no"]')) names(m.target);
    }
  }).observe(root, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: NAMES });
  walk(root);
}
