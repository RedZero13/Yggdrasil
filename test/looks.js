// Judges how a screen looks, the way a careful eye would: contrast, words that are cut off, squeezed or tiny, words on
// top of each other, and anything that sticks out. Used on every page, with names of every length.
import fs from 'node:fs';

export const AXE = fs.readFileSync(new URL('../node_modules/axe-core/axe.min.js', import.meta.url), 'utf8');

/** What people really call things: very short, very long, in one piece, in other scripts and directions. */
export const NAMES = [
  'A', 'Il',
  'The complete and unabridged history of the northern harbours, their keepers and everyone who ever waited there for a boat that did not come',
  'Donaudampfschifffahrtselektrizitätenhauptbetriebswerkbauunterbeamtengesellschaftskapitänsmütze', 'W'.repeat(70), 'quarterly_report_final_v2_really_final_2026-12-27_reviewed_by_everyone.xlsx',
  'समुद्र के किनारे बसे उस छोटे से शहर की लंबी कहानी जिसे लोग धीरे-धीरे भूल गए', 'قصة طويلة جدًا عن الميناء القديم والناس الذين انتظروا هناك', '港口的漫长故事以及所有在那里等待过的人们和他们从未到来的船只', '👩‍👩‍👧‍👦🏳️‍🌈🚢🌊', 'Z̷̢͇a̸͓͝l̶̰̽g̵̩̈o̶̗͝',
];

/** Runs in the page. @returns what's wrong with what can be seen, as short sentences */
export function look({ smallest = 11 } = {}) {
  const wrong = new Set();
  const call = (e) => `${e.tagName.toLowerCase()}${e.id ? `#${e.id}` : ''}${typeof e.className === 'string' && e.className ? `.${e.className.trim().split(/\s+/).slice(0, 2).join('.')}` : ''} in ${[e.parentElement, e.parentElement?.parentElement].filter(Boolean).map((p) => (typeof p.className === 'string' && p.className.split(' ')[0]) || p.id || p.tagName.toLowerCase()).join(' in ')}`;
  const top = [...document.querySelectorAll('dialog[open]')].at(-1);
  const words = [];
  const walk = document.createTreeWalker(top ?? document.body, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const e = n.parentElement; const text = n.data.trim();
    if (!text || !e.checkVisibility({ contentVisibilityAuto: true, opacityProperty: true, visibilityProperty: true }) || e.closest('svg, script, style, noscript, option, [data-look="off"]')) continue;
    const c = getComputedStyle(e);
    const range = document.createRange(); range.selectNodeContents(n);
    // What can be seen of it, once everything around it has cut off its part.
    let [l, t, r, b] = [-Infinity, -Infinity, Infinity, Infinity]; let scrolls = false; let sideways = false; let clipped = null; let hidden = false; let given = false;
    const own = range.getBoundingClientRect();
    for (let p = e; p && p !== document.documentElement; p = p.parentElement) {
      const s = getComputedStyle(p); const box = p.getBoundingClientRect();
      if (s.clipPath !== 'none' || (box.width <= 2 && s.overflow === 'hidden')) { hidden = true; break; }
      if ((s.textOverflow === 'ellipsis' && !/flex|grid/.test(s.display)) || s.webkitLineClamp !== 'none') given = true;
      if (s.maskImage !== 'none') given = true;
      if (['auto', 'scroll'].includes(s.overflowX) || ['auto', 'scroll'].includes(s.overflowY)) scrolls = true;
      if (['auto', 'scroll'].includes(s.overflowX) && p.scrollWidth > p.clientWidth) sideways = true;
      if (s.overflowX !== 'visible' && s.position !== 'inline') {
        if (!sideways && !given && !clipped && ['hidden', 'clip'].includes(s.overflowX) && (own.right > box.right + 2 || own.left < box.left - 2)) clipped = p;
        if (!scrolls && !given && !clipped && ['hidden', 'clip'].includes(s.overflowY) && own.bottom > box.bottom + own.height * 0.3) clipped = p;
        l = Math.max(l, box.left); t = Math.max(t, box.top); r = Math.min(r, box.right); b = Math.min(b, box.bottom);
      }
      if (s.position === 'fixed') break;
    }
    if (hidden || !own.width) continue;
    const said = `“${text.slice(0, 24)}”, ${call(e)}`;
    if (parseFloat(c.fontSize) < smallest && !e.closest('[aria-hidden="true"]')) wrong.add(`tiny, ${c.fontSize}: ${said}`);
    if (clipped) wrong.add(`cut off: ${said}`);
    if (!scrolls && (own.right > innerWidth + 1 || own.left < -1) && Math.min(r, own.right) > innerWidth + 1) wrong.add(`off the side: ${said}`);
    if (given && !sideways && text.length > 3 && Math.min(r, own.right) - Math.max(l, own.left) < 24 && r > 0 && l < innerWidth && b > t) wrong.add(`squeezed to nothing: ${said}`);
    // Out of the card it belongs to.
    if (!clipped) for (let p = e; p && p !== document.body; p = p.parentElement) {
      const s = getComputedStyle(p); if (s.overflowX !== 'visible') break;
      const box = p.getBoundingClientRect();
      if (s.display !== 'inline' && (s.backgroundColor !== 'rgba(0, 0, 0, 0)' || parseFloat(s.borderLeftWidth) > 0) && box.width) { if (own.right > box.right + 1.5 || own.left < box.left - 1.5 || own.bottom > box.bottom + 3 || own.top < box.top - 3) wrong.add(`sticks out of ${call(p)}: ${said}`); break; }
    }
    const zalgo = /\p{M}{3}/u.test(text);
    for (const q of range.getClientRects()) { const x = { l: Math.max(q.left, l), t: Math.max(q.top, t), r: Math.min(q.right, r), b: Math.min(q.bottom, b) }; if (x.r - x.l > 3 && x.b - x.t > 3 && !zalgo) words.push({ ...x, e, said, size: parseFloat(c.fontSize) }); }
  }
  // Words on words: only the middle of a line counts, as lines may sit close.
  words.sort((x, y) => x.l - y.l);
  for (let i = 0; i < words.length; i++) for (let j = i + 1; j < words.length && words[j].l < words[i].r - 3; j++) {
    const [x, y] = [words[i], words[j]];
    if (x.e === y.e || Math.min(x.b, y.b) - Math.max(x.t, y.t) < Math.min(x.b - x.t, y.b - y.t) * 0.5 || Math.min(x.r, y.r) - Math.max(x.l, y.l) < 4) continue;
    const at = [(Math.max(x.l, y.l) + Math.min(x.r, y.r)) / 2, (Math.max(x.t, y.t) + Math.min(x.b, y.b)) / 2]; const front = document.elementFromPoint(...at);
    if (!front) continue; // Not on the screen now.
    // One is in front with something solid behind it: a panel over a page, not words on words.
    let solid = false; for (let p = front; p && !(p.contains(x.e) && p.contains(y.e)); p = p.parentElement) { const s = getComputedStyle(p); if (s.backgroundImage !== 'none' || !/, 0\)$|^rgba\(.*, 0(\.\d+)?\)$|\/ 0(\.\d+)?\)$/.test(s.backgroundColor)) solid = true; }
    if (!solid) wrong.add(`on top of each other: ${x.said} and ${y.said}`);
  }
  // Something that is read from top to bottom shouldn't need moving sideways as well.
  for (const e of (top ?? document.body).querySelectorAll('*')) if (e.scrollWidth > e.clientWidth + 2 && e.clientHeight > 160 && e.clientWidth > 100 && e.checkVisibility() && ['auto', 'scroll'].includes(getComputedStyle(e).overflowX) && !e.matches('pre, textarea, [data-look="wide"]') && getComputedStyle(e).scrollSnapType === 'none') wrong.add(`moves sideways by ${e.scrollWidth - e.clientWidth} px: ${call(e)}`);
  if (top && top.scrollWidth > top.clientWidth + 2) wrong.add(`moves sideways by ${top.scrollWidth - top.clientWidth} px: ${call(top)}`);
  if (document.documentElement.scrollWidth > innerWidth + 1) wrong.add(`the page is ${document.documentElement.scrollWidth - innerWidth} px too wide`);
  return [...wrong].slice(0, 40);
}

/** Runs in the page, after axe-core: contrast and the rest of WCAG 2.2 AA. */
export const rules = async () => (await globalThis.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'], resultTypes: ['violations'] })).violations.flatMap((v) => v.nodes
  // A card that is one button is named after its title, not after every word on it.
  .filter((n) => { if (v.id !== 'label-content-name-mismatch') return true; const el = document.querySelector(n.target[0]); const name = el?.getAttribute('aria-label')?.toLowerCase() ?? ''; return !(el?.childElementCount > 0 && [...el.querySelectorAll('*')].flatMap((x) => [...x.childNodes]).some((x) => x.nodeType === 3 && x.data.trim().length > 2 && name.includes(x.data.trim().toLowerCase()))); }).slice(0, 6).map((n) => `${v.id}: ${n.target.join(' ')} ${n.any[0]?.message ?? n.failureSummary?.split('\n')[1] ?? ''}`.slice(0, 260)));
