// Runs in the page, in a world of its own, and is sent there as text: only on pages being translated.
// It hands out pieces of the page that are near the screen, and puts their translations back into the same elements.

/* global document, MutationObserver, IntersectionObserver, NodeFilter, Node, getComputedStyle */
function translatePage(to) {
  if (globalThis.yggTranslate) return;
  const SKIP = 'script, style, noscript, template, code, pre, kbd, samp, var, svg, math, textarea, select, canvas, iframe, object, audio, video, [translate="no"], .notranslate, [contenteditable=""], [contenteditable="true"]';
  const LETTER = /\p{L}/u;
  const esc = (s) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
  const plain = (s) => s.replace(/&(?:#(\d+)|#x([\da-f]+)|(amp|lt|gt|quot|apos|nbsp));/gi, (_m, d, x, n) => (n ? { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' }[n.toLowerCase()] : String.fromCodePoint(d ? Number(d) : parseInt(x, 16))));

  const pieces = new Map(); // element → what it held
  const inside = new WeakSet(); // elements that belong to a piece
  const attributes = []; // [element, name, original]
  const queue = new Set(); // elements, and { el, name } for attributes
  let wake = null;
  let on = true;
  const push = (x) => { queue.add(x); wake?.(); };
  const seen = new IntersectionObserver((entries) => { for (const e of entries) if (e.isIntersecting) { seen.unobserve(e.target); push(e.target); } }, { rootMargin: '100% 0px' });

  const outside = (el) => { const d = getComputedStyle(el).display; return !/^(inline|contents|ruby|none)/.test(d) || /^inline-(block|flex|grid|table)$/.test(d); };
  function scan(root) {
    const start = root.nodeType === Node.ELEMENT_NODE ? root : root.host ?? root;
    if (start.closest?.(SKIP)) return;
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT, (el) => (el.matches(SKIP) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT));
    for (let el = walk.currentNode; el; el = walk.nextNode()) {
      if (el.nodeType !== Node.ELEMENT_NODE) continue;
      if (el.shadowRoot) { scan(el.shadowRoot); watch.observe(el.shadowRoot, LOOK); }
      for (const name of ['placeholder', 'title', 'alt', 'aria-label']) { const v = el.getAttribute(name); if (v && LETTER.test(v) && v.length < 500) push({ el, name }); }
      if (pieces.has(el) || inside.has(el)) continue;
      const over = el.parentElement;
      if (over && (pieces.has(over) || inside.has(over)) && !outside(el)) { inside.add(el); continue; } // Part of the sentence around it.
      if (![...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && LETTER.test(n.data))) continue;
      pieces.set(el, null);
      if (getComputedStyle(el).display === 'contents') push(el); else seen.observe(el); // Those have no box to come into view.
    }
  }

  /** The piece as simple markup: numbered elements, with anything that isn't running text as a numbered gap. */
  function write(el) {
    const parts = [el];
    const go = (node) => [...node.childNodes].map((n) => {
      if (n.nodeType === Node.TEXT_NODE) return esc(n.data);
      if (n.nodeType !== Node.ELEMENT_NODE) return '';
      const id = parts.push(n) - 1;
      if (n.matches(SKIP) || !n.childNodes.length || outside(n) || n.shadowRoot) return `<br id="${id}">`;
      inside.add(n);
      return `<b id="${id}">${go(n)}</b>`;
    }).join('');
    return { html: go(el), parts };
  }

  const states = new WeakMap(); // element → what's being translated
  function put(el, html) {
    const s = states.get(el);
    if (!s || s.now !== el.textContent) return; // The page changed it meanwhile. It's queued again already.
    const was = s.parts.map((n) => [n, [...n.childNodes].map((c) => [c, c.nodeType === Node.TEXT_NODE ? c.data : null])]);
    const spare = new Map(s.parts.map((n) => [n, [...n.childNodes].filter((c) => c.nodeType === Node.TEXT_NODE)]));
    const order = new Map();
    const stack = [el];
    const used = new Set();
    const say = (text) => {
      if (!text) return;
      const at = stack.at(-1);
      if (!order.has(at)) order.set(at, []);
      const node = spare.get(at)?.shift() ?? document.createTextNode('');
      if (node.data !== text) node.data = text;
      order.get(at).push(node);
    };
    for (const [, close, tag, id, text] of html.matchAll(/<(\/?)(\w+)(?: id="?(\d+)"?)?[^>]*>|([^<]+)/g)) {
      if (text !== undefined) { say(plain(text)); continue; }
      if (close) { if (stack.length > 1 && tag !== 'br') stack.pop(); continue; }
      const n = s.parts[Number(id)];
      const at = stack.at(-1);
      if (n && n !== el && !used.has(n)) { used.add(n); if (!order.has(at)) order.set(at, []); order.get(at).push(n); }
      if (tag !== 'br') stack.push(n ?? at); // A tag met twice is one element whose words were pulled apart.
    }
    for (const n of s.parts) if (n !== el && !used.has(n)) { const p = n.parentNode; if (p) { if (!order.has(p)) order.set(p, []); order.get(p).push(n); } } // Never lose a link or a button.
    for (const [node, texts] of spare) if (order.has(node) || node === el) for (const t of texts) t.data = '';
    for (const [node, kids] of order) {
      let next = null;
      for (const k of kids.toReversed()) { if (k.nextSibling !== next || k.parentNode !== node) node.insertBefore(k, next); next = k; }
    }
    pieces.set(el, pieces.get(el) ?? was);
    s.now = el.textContent;
  }

  const LOOK = { childList: true, characterData: true, subtree: true };
  const watch = new MutationObserver(noticed);
  function noticed(records) {
    for (const r of records) {
      let piece = r.target.nodeType === Node.ELEMENT_NODE ? r.target : r.target.parentElement;
      while (piece && !states.has(piece)) piece = piece.parentElement;
      if (piece && states.get(piece).now !== piece.textContent) { pieces.set(piece, null); states.delete(piece); push(piece); continue; } // New words from the page.
      for (const n of r.addedNodes) if (n.nodeType === Node.ELEMENT_NODE && n.isConnected) scan(n); else if (n.nodeType === Node.TEXT_NODE && n.parentElement && LETTER.test(n.data)) scan(n.parentElement);
      if (r.type === 'characterData' && !piece && r.target.parentElement) scan(r.target.parentElement);
    }
  }

  globalThis.yggTranslate = {
    /** The next few pieces, once there are any. Null when it's over. */
    async next() {
      while (on && !queue.size) { const wait = Promise.withResolvers(); wake = wait.resolve; await wait.promise; wake = null; }
      if (!on) return null;
      this.sent = [];
      const out = [];
      let size = 0;
      for (const x of queue) {
        if (size > 1500 || out.length >= 24) break;
        queue.delete(x);
        if (x.name) { const text = x.el.getAttribute(x.name); if (text) { this.sent.push({ ...x, text }); out.push(esc(text)); size += text.length; } continue; }
        if (!x.isConnected || !pieces.has(x)) continue;
        const { parts, html } = write(x);
        states.set(x, { parts, now: x.textContent });
        this.sent.push(x);
        out.push(html);
        size += html.length;
      }
      return out;
    },
    put(texts) {
      if (!on) return;
      noticed(watch.takeRecords());
      texts.forEach((t, i) => {
        const x = this.sent[i];
        if (!x.name) { try { put(x, t); } catch { /* The page took it apart. */ } return; }
        if (x.el.getAttribute(x.name) !== x.text) return;
        attributes.push([x.el, x.name, x.text]);
        x.el.setAttribute(x.name, plain(t));
      });
      watch.takeRecords(); // Our own changes.
    },
    stop() {
      on = false;
      watch.disconnect(); seen.disconnect(); wake?.();
      for (const [el, name, text] of attributes) el.setAttribute(name, text);
      for (const [, was] of [...pieces].reverse()) for (const [node, kids] of was ?? []) {
        const keep = new Set(kids.map(([k]) => k));
        for (const c of [...node.childNodes]) if (c.nodeType === Node.TEXT_NODE && !keep.has(c)) c.remove();
        let next = null;
        for (const [k, data] of kids.toReversed()) { if (data !== null) k.data = data; if (k.nextSibling !== next || k.parentNode !== node) node.insertBefore(k, next); next = k; }
      }
      delete globalThis.yggTranslate;
    },
  };
  if (document.title) push({ el: { getAttribute: () => document.title, setAttribute: (_n, v) => { document.title = v; } }, name: 'title' });
  attributes.push([document.documentElement, 'lang', document.documentElement.lang]); // Screen readers choose their voice by it.
  document.documentElement.lang = to;
  scan(document.body);
  watch.observe(document.body, LOOK);
}

/** Enough of the page's words to tell its language. */
function sample() {
  const walk = document.createTreeWalker(document.body ?? document.documentElement, NodeFilter.SHOW_TEXT, (n) => (n.parentElement?.closest('script, style, noscript, template, code, pre, textarea') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT));
  let out = '';
  while (out.length < 6000 && walk.nextNode()) { const t = walk.currentNode.data.trim(); if (t.length > 2) out += `${t} `; }
  return { text: out, lang: document.documentElement.lang || document.querySelector('meta[http-equiv="content-language" i]')?.content || '' };
}

export const pageCode = (to) => `(${translatePage})(${JSON.stringify(to)})`;
export const SAMPLE = `(${sample})()`;
