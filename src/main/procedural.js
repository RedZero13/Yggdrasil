import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

// Some rules can't be written as a stylesheet: "hide the box around any link that says Sponsored". The adblocker's own
// reader for those runs in the page's process, apart from the page. Preload scripts can't load modules, so its files are
// joined into one script, and it's only sent to pages that have such rules.
let library;
function code() {
  if (library) return library;
  const dir = path.dirname(createRequire(import.meta.url).resolve('@ghostery/adblocker-extended-selectors'));
  const files = ['types', 'parse', 'extended', 'eval'].map((n) => `${JSON.stringify(`./${n}.js`)}: (exports, require) => {${fs.readFileSync(path.join(dir, `${n}.js`), 'utf8').replace(/^\s*(\/\/|\*|\/\*).*$/gm, '')}}`);
  return (library = `(() => { const files = {${files.join(',')}}; const made = {}; const load = (n) => { if (!made[n]) { made[n] = {}; files[n](made[n], load); } return made[n]; }; return load('./eval.js'); })()`);
}

/* global document, MutationObserver */
/** Runs in the page's process. Self-contained, because it's sent as text. */
function run({ querySelectorAll, handlePseudoDirective }, rules) {
  const marked = new Map(); // attribute → elements hidden by it
  let timer = null;
  let pause = 80;
  const look = () => {
    timer = null;
    const began = performance.now();
    const now = new Map();
    for (const { ast, attribute, directive } of rules) {
      let found;
      try { found = querySelectorAll(document, ast); } catch { continue; } // A rule this version can't read.
      for (const el of found) {
        if (directive) handlePseudoDirective(el, directive);
        if (!attribute) continue;
        if (!now.has(attribute)) now.set(attribute, new Set());
        now.get(attribute).add(el);
      }
    }
    // Lists that scroll reuse their boxes, so one that held an ad may hold something else now.
    for (const [a, els] of marked) for (const el of els) if (!now.get(a)?.has(el)) el.removeAttribute(a);
    for (const [a, els] of now) { for (const el of els) if (!el.hasAttribute(a)) el.setAttribute(a, ''); marked.set(a, els); }
    pause = Math.min(3000, Math.max(80, (performance.now() - began) * 20)); // At most a twentieth of the page's time.
  };
  const soon = () => { timer ??= setTimeout(look, pause); };
  const start = () => { look(); new MutationObserver(soon).observe(document, { childList: true, subtree: true, characterData: true }); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true }); else start();
}

export const procedural = (rules) => (rules?.length ? `(${run})(${code()}, ${JSON.stringify(rules)})` : undefined);
