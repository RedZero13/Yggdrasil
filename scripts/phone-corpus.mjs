// Asks the desktop engine about a few thousand addresses, so the phone's own blocker can be held to the same answers.
import { writeFileSync } from 'node:fs';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { FiltersEngine, Request } from '@ghostery/adblocker';

const text = ['ads', 'trackers', 'annoyances'].map((g) => gunzipSync(readFileSync(new URL(`../resources/filters/${g}.txt.gz`, import.meta.url))).toString()).join('\n');
const engine = FiltersEngine.parse(text, { enableCompression: false, loadCosmeticFilters: false });
let seed = 7;
const random = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
const pick = (a) => a[Math.floor(random() * a.length)];
const TYPES = ['script', 'image', 'stylesheet', 'sub_frame', 'xhr', 'media', 'font', 'ping'];
const PAGES = ['https://www.theguardian.com/uk', 'https://en.wikipedia.org/wiki/Tide', 'https://news.bbc.co.uk/story', 'https://shop.example.com/item?id=4', 'https://www.google.de/search?q=x', 'https://m.youtube.com/watch?v=1'];
const PLAIN = ['https://www.theguardian.com/assets/app.js', 'https://upload.wikimedia.org/wikipedia/commons/a/a9/Example.jpg', 'https://cdn.jsdelivr.net/npm/vue@3/dist/vue.js', 'https://fonts.gstatic.com/s/roboto/v30/x.woff2',
  'https://static.files.bbci.co.uk/core/bundle.css', 'https://i.ytimg.com/vi/abc/hqdefault.jpg', 'https://api.github.com/repos/a/b', 'https://ajax.googleapis.com/ajax/libs/jquery/3.7.1/jquery.min.js', 'https://shop.example.com/api/cart?add=1',
  'https://images.example.net/header/adapter.png', 'https://accounts.google.com/gsi/client', 'https://js.stripe.com/v3/', 'https://www.gstatic.com/recaptcha/releases/x/recaptcha__en.js', 'https://player.vimeo.com/video/1', 'https://maps.googleapis.com/maps/api/js'];
const rows = [];
const ask = (url, page, type) => {
  try { new URL(url); } catch { return; }
  if (/\s/.test(url)) return;
  const { match } = engine.match(Request.fromRawDetails({ url, sourceUrl: page, type }));
  rows.push([match ? 1 : 0, type, page, url].join('\t'));
};
for (const url of PLAIN) for (const page of PAGES) for (const type of TYPES.slice(0, 5)) ask(url, page, type);
const rules = text.split('\n').filter((l) => l && !/^[![#]|#[@?$%]*#/.test(l) && !/^@?@?\/.*\/(\$|$)/.test(l));
for (let i = 0; i < 9000; i++) {
  const rule = pick(rules);
  const [, pattern, options = ''] = /^(?:@@)?(.*?)(?:\$([^$]*))?$/.exec(rule);
  const domain = /(?:domain|from)=([^,|~]+)/.exec(options)?.[1]?.replace('.*', '.com');
  let url = pattern.replace(/\^/g, '/').replace(/\*/g, 'x').replace(/\|$/, '');
  url = url.startsWith('||') ? `https://${random() < 0.3 ? 'cdn.' : ''}${url.slice(2)}` : url.startsWith('|') ? url.slice(1) : `https://static.example.org/${url.replace(/^[/.]/, (c) => (c === '/' ? '' : 'a.'))}`;
  if (random() < 0.4) url += random() < 0.5 ? '?v=2' : 'x';
  const type = TYPES.find((t) => options.includes({ sub_frame: 'subdocument', xhr: 'xmlhttprequest' }[t] ?? t)) ?? pick(TYPES);
  ask(url, domain && random() < 0.8 ? `https://${domain}/` : pick(PAGES), type);
}
const out = process.argv[2] ?? new URL('../android/app/build/corpus.tsv', import.meta.url);
writeFileSync(out, `${rows.join('\n')}\n`);
console.log(`${rows.length} addresses, ${rows.filter((r) => r[0] === '1').length} blocked`);
