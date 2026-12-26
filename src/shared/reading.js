// How reading mode looks. The browser and the phone app both build their pages from this.

export const READING = {
  fonts: { serif: 'Charter,"Iowan Old Style","Source Serif 4","Noto Serif",Georgia,serif', sans: 'system-ui,"Segoe UI",Roboto,"Noto Sans",sans-serif', clear: '"Atkinson Hyperlegible Next","Atkinson Hyperlegible",Verdana,sans-serif', mono: 'ui-monospace,Menlo,Consolas,monospace' },
  widths: { narrow: '26em', medium: '34em', wide: '48em', full: 'none' },
  lines: { tight: 1.4, normal: 1.65, loose: 2 },
  letters: { normal: ['normal', 'normal'], wide: ['.05em', '.12em'], wider: ['.12em', '.16em'] },
};

/** Paper, ink, quieter ink and links. Every pair meets 4.5:1, and ink meets 7:1. */
const paper = (theme, dark, hue) => ({
  light: ['#fdfcfa', '#22201d', '#5e5a53', '#0b57a4'],
  sepia: ['#f4ead5', '#3b2f20', '#66563f', '#7a3d06'],
  dark: ['#17191a', '#e2e0dc', '#a9a6a0', '#8fc1f5'],
  black: ['#000000', '#d6d6d6', '#a3a3a3', '#8fc1f5'],
}[theme] ?? (dark
  ? [`oklch(.2 .012 ${hue})`, `oklch(.88 .01 ${hue})`, `oklch(.72 .02 ${hue})`, `oklch(.8 .1 ${hue})`]
  : [`oklch(.985 .004 ${hue})`, `oklch(.25 .02 ${hue})`, `oklch(.46 .03 ${hue})`, `oklch(.42 .1 ${hue})`]));

/** @param get reads a setting by name; @param look the browser's own colours */
export function readingCss(get, { dark, hue }) {
  const theme = get('reader.theme');
  const [bg, ink, soft, link] = paper(theme, dark, hue);
  const [letter, word] = READING.letters[get('reader.letters')];
  const isDark = theme === 'auto' ? dark : ['dark', 'black'].includes(theme);
  return `:root{color-scheme:${isDark ? 'dark' : 'light'};--bg:${bg};--ink:${ink};--soft:${soft};--link:${link};scrollbar-color:var(--soft) var(--bg)}
body{margin:0;background:var(--bg);color:var(--ink);font:${get('reader.size')}px/${READING.lines[get('reader.lines')]} ${READING.fonts[get('reader.font')]};letter-spacing:${letter};word-spacing:${word};overflow-wrap:break-word}
main{max-width:${READING.widths[get('reader.width')]};margin:0 auto;padding:4.5rem 1.5rem 60vh}
h1{font-size:2em;line-height:1.15;letter-spacing:-.015em;margin:0 0 .5rem;text-wrap:balance}h2,h3,h4{line-height:1.25;margin:2em 0 .5em}
.by{color:var(--soft);font:.8em/1.5 system-ui,sans-serif;margin:0 0 2.5rem}a{color:var(--link);text-underline-offset:.15em}:focus-visible{outline:3px solid var(--link);outline-offset:2px}
img,video,svg{max-width:100%;height:auto;border-radius:4px}pre{overflow:auto;font-size:.8em;padding:1em;background:color-mix(in oklch,var(--ink) 7%,transparent)}
blockquote{margin:1.5em 0;padding-inline-start:1.25em;border-inline-start:2px solid var(--soft)}table{display:block;overflow:auto}td,th{padding:.4em .7em;border:1px solid color-mix(in oklch,var(--ink) 25%,transparent)}figcaption{color:var(--soft);font-size:.8em}
${get('reader.pictures') ? '' : 'img,video,svg,picture,figure:not(:has(figcaption)){display:none!important}'}
${get('reader.links') ? '' : 'a{color:inherit;text-decoration:none}'}
#ygg-progress{position:fixed;inset:0 0 auto;height:3px;background:var(--link);transform-origin:left;transform:scaleX(0)}[dir=rtl] #ygg-progress{transform-origin:right}
#ygg-line{position:fixed;inset-inline:0;top:38vh;height:${(READING.lines[get('reader.lines')] * 3).toFixed(1)}em;box-shadow:0 0 0 200vh color-mix(in srgb,var(--bg) 82%,transparent);border-block:2px solid var(--soft);pointer-events:none;display:${get('reader.line') ? 'block' : 'none'}}
::highlight(ygg-spoken){background-color:${isDark ? '#5b4a00' : '#ffe58a'};color:${isDark ? '#fff' : '#1b1600'}}
@media(prefers-reduced-motion:no-preference){html{scroll-behavior:smooth}}`;
}

/** Runs inside the reading page, where page scripts can't: place in the text, contents, and the sentence being spoken. */
export const readingCode = (at) => `(() => {
  if (globalThis.yggReading) return;
  const root = document.scrollingElement;
  const bar = document.createElement('div'); bar.id = 'ygg-progress'; bar.setAttribute('aria-hidden', 'true');
  const line = document.createElement('div'); line.id = 'ygg-line'; line.setAttribute('aria-hidden', 'true');
  document.body.append(bar, line);
  const end = () => Math.max(1, root.scrollHeight - innerHeight * 1.4);
  const draw = () => { bar.style.transform = 'scaleX(' + Math.min(1, root.scrollTop / end()) + ')'; };
  addEventListener('scroll', draw, { passive: true });
  if (${Number(at) || 0} > 0.01) root.scrollTo({ top: ${Number(at) || 0} * end(), behavior: 'instant' });
  draw();
  const heads = [...document.querySelectorAll('main h1, main h2, main h3')].filter((h) => h.textContent.trim());
  let text = null, from = 0;
  const index = () => {
    const parts = []; let length = 0;
    const walk = document.createTreeWalker(document.querySelector('main'), NodeFilter.SHOW_TEXT);
    for (let n; (n = walk.nextNode());) { parts.push([length, n]); length += n.data.length; }
    text = { parts, all: parts.map((p) => p[1].data).join('') };
  };
  const find = (offset) => { const p = text.parts.findLast((x) => x[0] <= offset); return [p[1], Math.min(offset - p[0], p[1].data.length)]; };
  globalThis.yggReading = {
    place: () => Math.min(1, root.scrollTop / end()),
    contents: () => heads.map((h, i) => ({ i, level: Number(h.localName[1]), text: h.textContent.trim().slice(0, 120) })),
    go: (i) => { heads[i]?.scrollIntoView({ block: 'start' }); if (heads[i]) { heads[i].tabIndex = -1; heads[i].focus({ preventScroll: true }); } },
    spoken: (said) => {
      CSS.highlights.delete('ygg-spoken');
      if (!said) return;
      if (!text) index();
      const words = said.trim().split(/\\s+/).slice(0, 400).map((w) => w.replace(/[.*+?^\${}()|[\\]\\\\]/g, '\\\\$&'));
      const re = new RegExp(words.join('\\\\s*'), 'g');
      re.lastIndex = from;
      let m = re.exec(text.all);
      if (!m) { re.lastIndex = 0; m = re.exec(text.all); }
      if (!m) return;
      from = m.index;
      const range = new Range();
      range.setStart(...find(m.index)); range.setEnd(...find(m.index + m[0].length));
      CSS.highlights.set('ygg-spoken', new Highlight(range));
      const r = range.getBoundingClientRect();
      if (r.top < 60 || r.bottom > innerHeight * 0.8) root.scrollBy({ top: r.top - innerHeight * 0.3 });
    },
  };
})()`;

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/** Runs in a page: what's selected, if that's a passage; the article; or, on pages that aren't articles, all of the main text. */
export const articleCode = (readability) => `(() => { ${readability}
      const lang = document.documentElement.lang, dir = document.documentElement.dir;
      const picked = getSelection();
      if (picked.rangeCount && picked.toString().trim().length > 400) {
        const box = document.createElement('div');
        box.append(picked.getRangeAt(0).cloneContents());
        for (const el of box.querySelectorAll('script,style,iframe,object,form,input,button')) el.remove();
        return { title: document.title, html: box.innerHTML, length: box.textContent.length, lang, dir };
      }
      const read = (options) => new Readability(document.cloneNode(true), options).parse();
      let a = read();
      if (!a || a.length <= 200) a = read({ charThreshold: 80 });
      return a && a.length > 200 ? { title: a.title || document.title, byline: a.byline, site: a.siteName, html: a.content, length: a.length, lang: a.lang || lang, dir: a.dir || dir } : null; })()`;

/** The reading page for an article. Its HTML is untrusted, so it's only ever served under a policy that allows no scripts. */
export function articlePage(a, head = '') {
  const minutes = Math.max(1, Math.round(a.length / 1200));
  return `<!doctype html><html lang="${esc(a.lang || 'en')}" dir="${esc(a.dir || 'auto')}"><meta charset="utf-8">${head}<title>${esc(a.title)}</title><body>
<main><h1>${esc(a.title)}</h1><p class="by">${[a.byline, a.site, minutes >= 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min read` : `${minutes} min read`].filter(Boolean).map(esc).join(' · ')}</p>${a.html}</main></body></html>`;
}
