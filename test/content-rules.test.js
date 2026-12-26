// The rules for WebKit, read by a small stand-in for WebKit, and held to the desktop blocker's answers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { FiltersEngine, Request } from '@ghostery/adblocker';
import { getDomain } from 'tldts';
import { contentRules, network, pattern } from '../src/shared/content-rules.js';

const read = (g) => gunzipSync(fs.readFileSync(new URL(`../resources/filters/${g}.txt.gz`, import.meta.url))).toString();
const under = (host, d) => host === d.slice(1) || host.endsWith(`.${d.slice(1)}`);
const TYPE = { script: 'script', image: 'image', stylesheet: 'style-sheet', sub_frame: 'document', xhr: 'fetch', media: 'media', font: 'font', ping: 'ping' };

/** What WebKit would do with one list: the last rule that fits decides. */
function reader(rules) {
  const list = rules.map(({ trigger: t, action }) => ({ t, action, re: new RegExp(t['url-filter'], t['url-filter-is-case-sensitive'] ? '' : 'i'), key: /^\^\[\^:\]\+:\/\/\+\(\[\^:\/\]\+\\\.\)\?((?:[a-z0-9_-]|\\\.)+)\[\/:\]$/.exec(t['url-filter'])?.[1].replaceAll('\\.', '.') }));
  const byHost = new Map(); const rest = [];
  list.forEach((r, i) => { r.i = i; if (r.key) byHost.set(r.key, [...(byHost.get(r.key) ?? []), r]); else rest.push(r); });
  return (url, page, type) => {
    const { host } = new URL(url); const from = new URL(page).hostname;
    const third = getDomain(url, { allowPrivateDomains: true }) !== getDomain(page, { allowPrivateDomains: true });
    const tries = [...rest];
    for (let h = host; h.includes('.'); h = h.slice(h.indexOf('.') + 1)) tries.push(...(byHost.get(h) ?? []));
    let blocked = false; let hides = [];
    for (const { t, action, re } of tries.sort((a, b) => a.i - b.i)) {
      if (t['resource-type'] && !t['resource-type'].includes(type === 'page' ? 'document' : TYPE[type])) continue;
      if (t['load-context'] && t['load-context'][0] !== (type === 'page' ? 'top-frame' : 'child-frame')) continue;
      if (t['load-type'] && (t['load-type'][0] === 'third-party') !== third) continue;
      if (t['if-domain'] && !t['if-domain'].some((d) => under(from, d))) continue;
      if (t['unless-domain'] && t['unless-domain'].some((d) => under(from, d))) continue;
      if (!re.test(url)) continue;
      if (action.type === 'block') blocked = true; else if (action.type === 'css-display-none') hides.push(action.selector); else { blocked = false; hides = []; }
    }
    return { blocked, hides: hides.join(',').split(',').filter(Boolean) };
  };
}

test('every kind of rule', () => {
  const { rules } = contentRules({ ads: ['||ads.test^', '||t.test^$third-party', '/banner/*/img^', '|https://start.test/x', '.swf|', '||part.test^$script,domain=example.com', '@@||ads.test/ok.js', '||x.test^$important', '@@||x.test^', '||taken.test^', '||taken.test^$badfilter', '@@||calm.test^$document', '||f.test^$subdocument', '!#if env_firefox', '||not-here.test^', '!#endif', '!#if !env_firefox', '||here.test^', '!#endif'].join('\n') });
  const see = reader(rules['ads-block']);
  const hit = (url, type = 'script', page = 'https://news.example.com/a') => see(url, page, type).blocked;
  assert.ok(hit('https://cdn.ads.test/a.js')); assert.ok(!hit('https://ads.test/ok.js')); assert.ok(!hit('https://notads.test/a.js'));
  assert.ok(hit('https://t.test/a')); assert.ok(!hit('https://t.test/a', 'script', 'https://www.t.test/'));
  assert.ok(hit('https://e.com/banner/foo/img?1')); assert.ok(hit('https://e.com/banner/foo/img')); assert.ok(!hit('https://e.com/banner/foo/image'));
  assert.ok(hit('https://start.test/xy')); assert.ok(!hit('https://e.com/?u=https://start.test/x'));
  assert.ok(hit('https://e.com/a.swf')); assert.ok(!hit('https://e.com/a.swf?x'));
  assert.ok(hit('https://part.test/a.js')); assert.ok(!hit('https://part.test/a.js', 'script', 'https://other.test/')); assert.ok(!hit('https://part.test/a.js', 'image'));
  assert.ok(hit('https://x.test/a.js')); assert.ok(!hit('https://taken.test/a.js')); assert.ok(hit('https://f.test/', 'sub_frame')); assert.ok(!hit('https://f.test/', 'image'));
  assert.ok(hit('https://here.test/')); assert.ok(!hit('https://not-here.test/'));
  assert.ok(!hit('https://ads.test/a.js', 'script', 'https://www.calm.test/')); assert.ok(!hit('https://ads.test/', 'page', 'https://ads.test/'), 'a page someone asked for always opens');
  for (const line of ['/a|b/', '/x{2}/', '||a.test^$removeparam=x', '||a.test^$csp=x', '||a.test^$domain=/x/']) assert.equal(network(line), null, line);
  assert.equal(pattern('||a.test^'), '^[^:]+://+([^:/]+\\.)?a\\.test[/:]');
});

test('hiding what is left behind, and scripts', () => {
  const { rules, scripts } = contentRules({ ads: ['##.ad-box', '###top-ad', 'example.com##.promo', '~example.com##.elsewhere', 'news.example.com#@#.promo', 'example.com##.a:has-text(x)', '##div:has(> .x)', 'other.test#@#.ad-box', '@@||quiet.test^$generichide', 'quiet.test##.own', 'example.com,~shop.example.com##+js(set, a.b, true)', 'quiet.test#@#+js()', 'example.*##+js(x)'].join('\n') });
  const see = reader(rules['ads-hide']);
  const at = (host) => see(`https://${host}/`, `https://${host}/`, 'page').hides.sort();
  assert.deepEqual(at('example.com'), ['###top-ad'.slice(2), '.ad-box', '.promo', 'div:has(> .x)']);
  assert.deepEqual(at('other.test'), ['#top-ad', '.elsewhere', 'div:has(> .x)']);
  assert.deepEqual(at('quiet.test'), ['.own']);
  assert.deepEqual(scripts, { on: { 'example.com': ['set, a.b, true'], 'example.*': ['x'] }, off: { 'shop.example.com': ['set, a.b, true'] } }); // An empty +js() is left to the page rules.
});

test('agrees with the desktop blocker, within what WebKit can say', () => {
  const groups = Object.fromEntries(['ads', 'trackers', 'annoyances'].map((g) => [g, read(g)]));
  const { rules } = contentRules(groups);
  for (const [name, list] of Object.entries(rules)) {
    assert.ok(list.length > 5 && list.length < 150_000, `${name} has ${list.length} rules, and WebKit takes 150,000`);
    for (const { trigger: t } of list) assert.ok(!(t['if-domain'] && t['unless-domain']) && !/[^ -~]|\\[a-zA-Z0-9]|(?<!\\)[|{}]/.test(t['url-filter']), t['url-filter']);
  }
  const readers = Object.entries(rules).filter(([n]) => n.endsWith('-block')).map(([, r]) => reader(r));
  const engine = FiltersEngine.parse(Object.values(groups).join('\n'), { enableCompression: false, loadCosmeticFilters: false });
  const lines = Object.values(groups).join('\n').split('\n').filter((l) => /^\|\|[a-z0-9.-]+\^|^[/.&?_-][a-z]/.test(l) && !/#@?[?$%]?#/.test(l));
  const pages = ['https://www.theguardian.com/uk', 'https://shop.example.com/item?id=4', 'https://www.google.de/search?q=x'];
  let asked = 0; const wrong = [];
  for (let i = 0; i < lines.length; i += Math.floor(lines.length / 400)) {
    const [text, options = ''] = lines[i].split('$');
    const part = text.replace(/\^/g, '/').replace(/\*/g, 'x').replace(/\|$/, '');
    const url = part.startsWith('||') ? `https://${part.slice(2)}` : `https://static.example.org/${part.replace(/^\//, '')}`;
    const type = Object.keys(TYPE).find((t) => options.includes({ sub_frame: 'subdocument', xhr: 'xmlhttprequest' }[t] ?? t)) ?? Object.keys(TYPE)[i % 8];
    const page = pages[i % 3];
    const want = engine.match(Request.fromRawDetails({ url, sourceUrl: page, type })).match;
    asked++;
    if (readers.some((see) => see(url, page, type).blocked) !== want) wrong.push(`${want ? 'missed' : 'too much'} ${type} ${url} on ${page}, from ${lines[i]}`);
  }
  for (const url of ['https://www.theguardian.com/assets/app.js', 'https://js.stripe.com/v3/', 'https://accounts.google.com/gsi/client', 'https://cdn.jsdelivr.net/npm/vue@3/dist/vue.js', 'https://www.gstatic.com/recaptcha/releases/x/recaptcha__en.js']) for (const page of pages) assert.ok(!readers.some((see) => see(url, page, 'script').blocked), url);
  assert.ok(asked > 300 && wrong.length <= asked / 50, `${wrong.length} of ${asked} differ:\n${wrong.join('\n')}`);
});
