import test from 'node:test';
import assert from 'node:assert/strict';
import { compare, wanted, shapeOf } from '../src/shared/changes.js';
import { parseFeed } from '../src/shared/feeds.js';
import { parseWhen, sayWhen, laterTimes } from '../src/shared/when.js';
import { outline } from '../src/shared/branches.js';

const page = (s) => s.trim().split('\n').map((l) => l.trim()).map((l) => (l.startsWith('# ') ? [l.slice(2), true] : [l, false]));
const texts = (a, b, noise) => compare(page(a), page(b), noise).map((c) => c.text);

test('page changes: a price is described with what it belongs to', () => {
  assert.deepEqual(texts('# Blue kettle\n£20.00\nFree delivery', '# Blue kettle\n£18.00\nFree delivery'), ['Blue kettle: £20.00 → £18.00, down 10%']);
  assert.deepEqual(texts('Total: $1,000', 'Total: $1,250'), ['Total: $1,000 → $1,250, up 25%']);
  assert.deepEqual(texts('Preis 1.299,00 €', 'Preis 999,00 €'), ['Preis: 1.299,00 € → 999,00 €, down 23%']);
});

test('page changes: stock, numbers, wording, new and gone', () => {
  assert.deepEqual(texts('# Tent\nSold out', '# Tent\nIn stock, 4 left'), ['Tent: now available (“In stock, 4 left”)']);
  assert.deepEqual(texts('Applicants: 12', 'Applicants: 15'), ['Applicants: 12 → 15']);
  assert.deepEqual(texts('Doors open at noon', 'Doors open at midday'), ['“Doors open at noon” became “Doors open at midday”']);
  assert.deepEqual(texts('One\nTwo', 'One\n# Exam results\nTwo'), ['New: “Exam results”']);
  assert.deepEqual(texts('One\nTwo\nThree', 'One\nThree'), ['Gone: “Two”']);
});

test('page changes: things that aren’t news', () => {
  assert.deepEqual(texts('Posted 5 minutes ago\nHello', 'Posted 2 hours ago\nHello'), []);
  assert.deepEqual(texts('A\nB\nC', 'C\nA\nB'), [], 'reordered');
  assert.deepEqual(texts('Views: 1,204\nHello', 'Views: 1,377\nHello', [shapeOf('Views: 9')]), []);
  assert.deepEqual(texts('  Hello   there ', 'hello there'), []);
});

test('page changes: the most telling comes first', () => {
  assert.deepEqual(texts('Old\n# Lamp\n£5\nTail', 'Fresh words here\n# Lamp\n£4\nTail')[0], 'Lamp: £5 → £4, down 20%');
});

test('page changes: huge pages finish', () => {
  const big = (n) => Array.from({ length: 4000 }, (_, i) => [`line ${n} of ${i} ${n * i}`, false]);
  const t = Date.now();
  assert.ok(compare(big(1), big(2)).length > 0);
  assert.ok(Date.now() - t < 6000);
});

test('page changes: only what was asked for', () => {
  const [a, b] = [page('Tickets soon\n£20'), page('Tickets on sale\n£25')];
  const c = compare(a, b);
  assert.ok(wanted(c, { when: 'any' }, a, b));
  assert.ok(wanted(c, { when: 'appears', text: 'ON SALE' }, a, b));
  assert.ok(!wanted(c, { when: 'appears', text: 'refund' }, a, b));
  assert.ok(wanted(c, { when: 'gone', text: 'soon' }, a, b));
  assert.ok(!wanted(c, { when: 'drop' }, a, b), 'the price rose');
  assert.ok(wanted(compare(b, a), { when: 'drop' }, b, a));
});

test('feeds: RSS, Atom and JSON', () => {
  const rss = parseFeed('<?xml version="1.0"?><rss><channel><title>News &amp; more</title><link>https://a.example/</link><item><title><![CDATA[<b>Big</b> &amp; bold]]></title><link>/one?a=1&amp;b=2</link><guid>g1</guid><pubDate>Tue, 03 Mar 2026 10:00:00 GMT</pubDate></item><item><title>Bad</title><link>javascript:alert(1)</link></item></channel></rss>', 'https://a.example/feed');
  assert.equal(rss.title, 'News & more');
  assert.deepEqual(rss.items.map((i) => [i.id, i.title, i.url]), [['g1', 'Big & bold', 'https://a.example/one?a=1&b=2']]);
  assert.equal(rss.items[0].at, Date.UTC(2026, 2, 3, 10));
  const atom = parseFeed('<feed xmlns="http://www.w3.org/2005/Atom"><title type="text">Blog</title><entry><title>Hi &#8217;there</title><link rel="edit" href="https://b.example/e"/><link href="https://b.example/hi"/><id>1</id><updated>2026-01-02T00:00:00Z</updated></entry></feed>', 'https://b.example/');
  assert.deepEqual([atom.title, atom.items[0].title, atom.items[0].url], ['Blog', 'Hi ’there', 'https://b.example/hi']);
  assert.equal(parseFeed('{"version":"https://jsonfeed.org/version/1.1","title":"J","items":[{"id":"1","url":"https://c.example/1","title":"One"}]}', 'https://c.example/').items.length, 1);
  assert.equal(parseFeed('<!doctype html><title>Not a feed</title>', 'https://c.example/'), null);
});

test('due times in plain words', () => {
  const now = new Date(2026, 2, 4, 14, 0); // Wednesday
  const say = (s) => { const { text, due } = parseWhen(s, now); return [text, due && new Date(due).toLocaleString('sv').slice(0, 16)]; };
  assert.deepEqual(say('call Sam tomorrow 3pm'), ['call Sam', '2026-03-05 15:00']);
  assert.deepEqual(say('pay rent on friday'), ['pay rent', '2026-03-06 09:00']);
  assert.deepEqual(say('stretch in 20 minutes'), ['stretch', '2026-03-04 14:20']);
  assert.deepEqual(say('tea in an hour'), ['tea', '2026-03-04 15:00']);
  assert.deepEqual(say('standup at 9:30'), ['standup', '2026-03-05 09:30'], 'already past today');
  assert.deepEqual(say('party 24 dec at 19'), ['party', '2026-12-24 19:00']);
  assert.deepEqual(say('renew Jan 5'), ['renew', '2027-01-05 09:00']);
  assert.deepEqual(say('film tonight'), ['film', '2026-03-04 20:00']);
  assert.deepEqual(say('buy 3 eggs'), ['buy 3 eggs', null]);
  assert.deepEqual(say('read chapter 12'), ['read chapter 12', null]);
  assert.deepEqual(say('march with friends'), ['march with friends', null]);
  assert.equal(sayWhen(new Date(2026, 2, 5, 9).getTime(), now), 'Tomorrow 09:00');
  assert.ok(laterTimes(now).every(([, t]) => t > now.getTime()));
});

test('sidebar outline: groups sit where their first tab is', () => {
  const t = (id, group = null, parent = null) => ({ id, group, parent });
  const g = { id: 'g', name: 'Trip' };
  const rows = (tabs, group = g, active = null) => outline(tabs, [group], new Set(), active).map((r) => (r.group ? `[${r.count}]` : `${r.in ? '-' : ''}${r.tab.id}${r.depth || ''}`));
  assert.deepEqual(rows([t('a'), t('b', 'g'), t('c'), t('d', 'g', 'b')]), ['a', '[2]', '-b', '-d1', 'c']);
  assert.deepEqual(rows([t('a'), t('b', 'g'), t('d', 'g')], { ...g, folded: true }, 'd'), ['a', '[2]', '-d']);
  assert.deepEqual(rows([t('a', 'missing')]), ['a']);
});
