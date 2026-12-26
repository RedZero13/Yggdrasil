import fs from 'node:fs';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { articleCode, articlePage, readingCode, readingCss } from '../shared/reading.js';

const READABILITY = fs.readFileSync(createRequire(import.meta.url).resolve('@mozilla/readability/Readability.js'), 'utf8');
const articles = new Map();

// Untrusted HTML from the page. This policy, not sanitising, is what keeps it inert: no scripts, frames or forms.
const CSP = "default-src 'none'; img-src https: http: data:; media-src https: http:; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'";

/** Extracts the article from a page and returns a ygg-reader:// address for it, or null. */
export async function readerUrl(wc) {
  const source = wc.getURL();
  // What's selected, if that's a passage; the article; or, on pages that aren't articles, all of the main text.
  const article = await wc.executeJavaScriptInIsolatedWorld(998, [{
    code: articleCode(READABILITY),
  }]);
  if (!article) return null;
  const id = randomUUID();
  articles.set(id, { ...article, source });
  if (articles.size > 50) articles.delete(articles.keys().next().value);
  return `ygg-reader://${id}/`;
}

/** The words of the page: its article if it has one, otherwise everything in it. */
export async function articleOf(wc) {
  return wc.executeJavaScriptInIsolatedWorld(998, [{
    code: `(() => { ${READABILITY}
      const a = new Readability(document.cloneNode(true)).parse();
      const lang = a?.lang || document.documentElement.lang || '';
      if (a && a.length > 200) { const d = new DOMParser().parseFromString(a.content, 'text/html'); return { lang, text: a.title + '.\\n' + [...d.querySelectorAll('h1,h2,h3,h4,p,li,blockquote,td')].filter((e) => !e.querySelector('p,li')).map((e) => e.textContent.trim()).filter(Boolean).join('\\n') }; }
      return { lang, text: (document.querySelector('main') ?? document.body).innerText }; })()`,
  }]);
}

/** Where each article was left, by address, so a long one can be picked up again. */
const places = new Map();

/** Dresses a reading page. Runs on arrival and whenever a reading setting changes. */
export async function dressReader(wc, get, look) {
  if (!readerSource(wc.getURL())) return;
  const old = wc.yggReadingCss;
  wc.yggReadingCss = await wc.insertCSS(readingCss(get, look()));
  if (old) await wc.removeInsertedCSS(old).catch(() => {});
  await wc.executeJavaScriptInIsolatedWorld(998, [{ code: readingCode(places.get(readerSource(wc.getURL()))) }]);
}

/** One of the reading page's own functions: place, contents, go or spoken. */
export async function askReader(wc, what, arg) {
  const source = readerSource(wc.getURL());
  if (!source) return null;
  const answer = await wc.executeJavaScriptInIsolatedWorld(998, [{ code: `globalThis.yggReading?.${what}(${JSON.stringify(arg) ?? ''})` }]).catch(() => null);
  if (what === 'place' && typeof answer === 'number') { places.delete(source); places.set(source, answer); if (places.size > 200) places.delete(places.keys().next().value); }
  return answer;
}

export const readerSource = (url) => {
  try { return articles.get(new URL(url).hostname)?.source; } catch { return undefined; }
};

export function serveReader(ses) {
  ses.protocol.handle('ygg-reader', (req) => {
    const a = articles.get(new URL(req.url).hostname);
    if (!a) return new Response('This reader page has expired. Go back to reload the original.', { status: 404 });
    return new Response(articlePage(a), {
      headers: { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': CSP, 'Referrer-Policy': 'no-referrer' },
    });
  });
}
