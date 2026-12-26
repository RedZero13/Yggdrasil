import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseInput, stripTracking, upgradeHttps, siteOf, isThirdParty, parseCustomEngines, matchesDomain, domainList, ENGINES } from '../src/shared/url.js';
import { calculate } from '../src/shared/calc.js';
import { accelerator, prettyKey } from '../src/shared/keys.js';
import { DEFAULTS, isValid } from '../src/shared/settings.js';
import { parseBookmarksHtml, toBookmarksHtml } from '../src/shared/bookmarks.js';
import { Store } from '../src/main/store.js';
import { History } from '../src/shared/history.js';
import { branches } from '../src/shared/branches.js';
import { skyAt, treeFor } from '../src/ui/tree.js';

test('address bar: addresses', () => {
  const url = (s) => { const r = parseInput(s); return r.type === 'url' ? r.url : `search:${r.query}`; };
  assert.equal(url('example.com'), 'https://example.com/');
  assert.equal(url('example.com/a?b=c#d'), 'https://example.com/a?b=c#d');
  assert.equal(url('localhost:3000/x'), 'http://localhost:3000/x');
  assert.equal(url('devbox:8080'), 'http://devbox:8080/');
  assert.equal(url('192.168.1.1'), 'http://192.168.1.1/');
  assert.equal(url('[::1]:80'), 'http://[::1]/');
  assert.equal(url('http://plain.com'), 'http://plain.com/');
  assert.equal(url('user.github.io'), 'https://user.github.io/');
});

test('address bar: searches', () => {
  for (const q of ['hello world', 'cats', 'node.js', 'what is example.com', 'javascript:alert(1)', 'data:text/html,x', '3.14', 'foo@bar.com', 'localhostess']) {
    assert.equal(parseInput(q).type, 'search', q);
  }
  assert.equal(parseInput('a&b c').url, 'https://duckduckgo.com/?q=a%26b%20c');
  assert.equal(parseInput('$& $1 x').url, 'https://duckduckgo.com/?q=%24%26%20%241%20x');
  assert.equal(parseInput('   '), null);
});

test('address bar: bangs and custom engines', () => {
  assert.match(parseInput('!w sextant').url, /wikipedia.*search=sextant$/);
  assert.match(parseInput('tidal lock !gh').url, /github\.com\/search\?q=tidal%20lock$/);
  assert.match(parseInput('!nope thing').url, /duckduckgo/);
  const custom = parseCustomEngines('so Stack Overflow https://stackoverflow.com/search?q=%s\nbroken line');
  assert.equal(custom.length, 1);
  assert.equal(custom[0].name, 'Stack Overflow');
  assert.equal(parseInput('!so tabs', { engines: [...ENGINES, ...custom] }).url, 'https://stackoverflow.com/search?q=tabs');
});

test('tracking parameters', () => {
  assert.equal(stripTracking('https://a.com/?utm_source=x&id=5&fbclid=1#h'), 'https://a.com/?id=5#h');
  assert.equal(stripTracking('https://a.com/?gclid=1'), 'https://a.com/');
  assert.equal(stripTracking('https://a.com/?q=a+b%20c'), null);
  assert.equal(stripTracking('https://a.com/?q=a+b%20c&utm_id=1'), 'https://a.com/?q=a+b%20c');
});

test('HTTPS upgrades skip local hosts and custom ports', () => {
  assert.equal(upgradeHttps('http://a.com/x'), 'https://a.com/x');
  for (const u of ['http://localhost/', 'http://10.0.0.1/', 'http://router/', 'http://nas.local/', 'http://a.com:8080/', 'https://a.com/']) assert.equal(upgradeHttps(u), null, u);
});

test('site identity', () => {
  assert.equal(siteOf('https://a.b.example.co.uk/x'), 'example.co.uk');
  assert.equal(isThirdParty('https://cdn.example.com', 'https://www.example.com'), false);
  assert.equal(isThirdParty('https://one.github.io', 'https://two.github.io'), true);
  assert.ok(matchesDomain('https://m.reddit.com/r', domainList('https://www.reddit.com/ x.com')));
  assert.ok(!matchesDomain('https://netflix.com', ['x.com']));
});

test('tabs branch from their opener only while they sit beneath it', () => {
  const t = (id, parent) => ({ id, parent });
  const depths = (tabs, folded) => branches(tabs, folded).map((r) => `${r.tab.id}${r.depth}`).join(' ');
  assert.equal(depths([t('a'), t('b', 'a'), t('c', 'b'), t('d', 'a'), t('e')]), 'a0 b1 c2 d1 e0');
  assert.equal(depths([t('b', 'a'), t('a'), t('e'), t('d', 'a')]), 'b0 a0 e0 d0'); // Moved above, or away, detaches.
  assert.equal(depths([t('a', 'gone'), t('b', 'b')]), 'a0 b0');
  assert.equal(depths([t('a'), t('b', 'a'), t('c', 'b'), t('d', 'c'), t('e', 'd')]), 'a0 b1 c2 d3 e3'); // No deeper than three.
  assert.equal(depths([t('a'), t('b', 'a'), t('c', 'b'), t('e')], new Set(['a'])), 'a0 e0');
  const [a, b, c] = branches([t('a'), t('b', 'a'), t('c', 'b'), t('d', 'a')]);
  assert.equal(a.count, 3);
  assert.deepEqual([b.limbs, c.limbs], [['fork'], ['through', 'end']]);
});

test('every world grows its own tree, and always the same one', () => {
  const ids = ['main', '4f0c1d6e-2f4b-4c55-9a0b-1f0f7c9a0001', '9b2e0c11-7a5d-4d8e-8b51-3d5f0e7a0002'];
  for (const id of ids) {
    const { nodes, spots } = treeFor(id);
    assert.ok(nodes.length > 600 && nodes.every((n) => Number.isFinite(n.x + n.y + n.w)));
    assert.equal(spots.length, 14);
    assert.ok(spots.every((s) => s.x > 0 && s.x < 1000 && s.y > 0 && s.y < 430));
  }
  assert.notDeepEqual(treeFor(ids[0]).spots, treeFor(ids[1]).spots);
  assert.equal(new Set(Array.from({ length: 24 }, (_, h) => skyAt(new Date(2026, 5, 1, h), true).top)).size, 24);
});

test('calculator', () => {
  assert.equal(calculate('2+3*4'), 14);
  assert.equal(calculate('(1+2)^2 / 3'), 3);
  assert.equal(calculate('0.1+0.2'), 0.3);
  assert.equal(calculate('1,200 x 3'), 3600);
  assert.equal(calculate('200*15%'), 30);
  assert.equal(calculate('10 % 4'), 2);
  assert.equal(calculate('-2^2'), -4);
  for (const s of ['42', '1/0', '2+', 'alert(1)', '192.168.1.1', '555-', '(2']) assert.equal(calculate(s), null, s);
});

test('shortcuts', () => {
  assert.equal(accelerator({ key: 't', ctrl: true }, false), 'Mod+T');
  assert.equal(accelerator({ key: 'T', code: 'KeyT', ctrl: true, shift: true }, false), 'Mod+Shift+T');
  assert.equal(accelerator({ key: '+', code: 'Equal', ctrl: true, shift: true }, false), 'Mod+Plus');
  assert.equal(accelerator({ key: '=', code: 'Equal', ctrl: true }, false), 'Mod+Plus');
  assert.equal(accelerator({ key: 'Control', ctrl: true }, false), null);
  assert.equal(prettyKey('Mod+Shift+T', true), '⌘⇧T');
});

test('every default setting passes its own validation', () => {
  for (const [k, v] of Object.entries(DEFAULTS)) assert.ok(isValid(k, v), k);
  assert.ok(!isValid('look.theme', 'neon'));
  assert.ok(!isValid('home.modules', [{ id: 'tasks', wide: true }, { id: 'tasks', wide: true }]));
  assert.ok(!isValid('__proto__', {}));
});

test('bookmarks survive an export and import', () => {
  const items = [{ url: 'https://a.com/?x=1&y=2', title: 'A <b> & "c"', at: 0 }];
  assert.deepEqual(parseBookmarksHtml(toBookmarksHtml(items)), [{ url: items[0].url, title: items[0].title }]);
});

test('store keeps a damaged file aside', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ygg-')), 's.json');
  fs.writeFileSync(file, '{oops');
  const s = new Store(file, { ok: true });
  assert.deepEqual(s.data, { ok: true });
  assert.equal(fs.readFileSync(`${file}.damaged`, 'utf8'), '{oops');
  s.data.n = 1; s.save(); s.flush();
  assert.deepEqual(new Store(file, {}).data, { ok: true, n: 1 });
});

test('history ranks by frequency and recency', () => {
  const h = new History({ data: {}, save() {} });
  h.visit('https://github.com/', 'GitHub'); h.visit('https://github.com/'); h.visit('https://old.example/git', 'Old');
  h.visit('file:///etc/passwd');
  assert.equal(h.search('git')[0].url, 'https://github.com/');
  assert.equal(h.search('').length, 2);
  h.clear(0);
  assert.equal(h.search('').length, 0);
});
