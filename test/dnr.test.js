import test from 'node:test';
import assert from 'node:assert/strict';
import { Rules, sitePattern, urlPattern } from '../src/shared/dnr.js';
import { isThirdParty } from '../src/shared/url.js';

const make = (rules, more) => new Rules(rules.map((r, i) => ({ id: i + 1, ...r })), { thirdParty: isThirdParty, base: 'chrome-extension://abc/', ...more });
const ask = (url, more = {}) => ({ url, type: 'script', initiator: 'https://site.test/', page: 'https://site.test/', ...more });

test('address filters', () => {
  const yes = [['||ads.test^', 'https://x.ads.test/a'], ['||ads.test^', 'https://ads.test:80/'], ['|https://a.test/*.js|', 'https://a.test/b/c.js'], ['/banner/*/img^', 'https://a.test/banner/1/img?x'], ['ABC', 'https://a.test/abc'], ['a.test/end^', 'https://a.test/end']];
  const no = [['||ads.test^', 'https://badads.test/'], ['||ads.test^', 'https://a.test/?u=ads.test/'], ['|https://a.test/*.js|', 'https://a.test/b/c.js?x'], ['ads.test^', 'https://ads.testing/']];
  for (const [f, u] of yes) assert.ok(urlPattern(f).test(u), `${f} ${u}`);
  for (const [f, u] of no) assert.ok(!urlPattern(f).test(u), `${f} ${u}`);
  assert.ok(!urlPattern('ABC', true).test('https://a.test/abc'));
});

test('who wins: priority first, then the kindest', () => {
  const r = make([{ action: { type: 'block' }, condition: { urlFilter: '||cdn.test^' } }, { action: { type: 'allow' }, condition: { urlFilter: '||cdn.test/good.js' } }, { priority: 3, action: { type: 'block' }, condition: { urlFilter: 'good.js?evil', requestDomains: ['cdn.test'] } }]);
  assert.equal(r.before(ask('https://cdn.test/a.js')).cancel, true);
  assert.equal(r.before(ask('https://cdn.test/good.js')), null);
  assert.equal(r.before(ask('https://cdn.test/good.js?evil')).cancel, true);
  assert.equal(r.before(ask('https://cdn.test/', { type: 'main_frame', initiator: '' })), null, 'whole pages are left alone unless a rule says so');
});

test('conditions', () => {
  const only = (condition, q) => !!make([{ action: { type: 'block' }, condition }]).before(q);
  const q = ask('https://b.cdn.test/x.js', { method: 'POST', tab: 4 });
  for (const [c, want] of [[{ initiatorDomains: ['site.test'] }, true], [{ excludedInitiatorDomains: ['site.test'] }, false], [{ requestDomains: ['cdn.test'] }, true], [{ requestDomains: ['a.cdn.test'] }, false], [{ domainType: 'thirdParty' }, true], [{ domainType: 'firstParty' }, false],
    [{ requestMethods: ['post'] }, true], [{ requestMethods: ['get'] }, false], [{ resourceTypes: ['image'] }, false], [{ excludedResourceTypes: ['script'] }, false], [{ tabIds: [4] }, true], [{ tabIds: [5] }, false], [{ regexFilter: '^https://b\\.cdn.*js$' }, true], [{ regexFilter: '(' }, false]]) assert.equal(only(c, q), want, JSON.stringify(c));
});

test('a page can be let off everything', () => {
  const r = make([{ action: { type: 'block' }, condition: { urlFilter: 'ad.js' } }, { priority: 2, action: { type: 'allowAllRequests' }, condition: { urlFilter: '||site.test^', resourceTypes: ['main_frame'] } }]);
  assert.equal(r.before(ask('https://x.test/ad.js')), null);
  assert.equal(r.before(ask('https://x.test/ad.js', { initiator: 'https://other.test/', page: 'https://other.test/' })).cancel, true);
});

test('redirects', () => {
  const to = (action, url, condition = {}) => make([{ action: { type: 'redirect', redirect: action }, condition: { ...condition, resourceTypes: ['main_frame', 'script'] } }]).before(ask(url))?.redirectURL;
  assert.equal(to({ extensionPath: '/a.js' }, 'https://x.test/'), 'chrome-extension://abc/a.js');
  assert.equal(to({ transform: { host: 'new.test', queryTransform: { removeParams: ['utm'], addOrReplaceParams: [{ key: 'b', value: '2' }] } } }, 'https://old.test/p?utm=1&a=1'), 'https://new.test/p?a=1&b=2');
  assert.equal(to({ regexSubstitution: 'https://new.test/\\1' }, 'https://old.test/item/42', { regexFilter: '^https://old\\.test/item/(\\d+)$' }), 'https://new.test/42');
  assert.equal(to({ url: 'javascript:alert(1)' }, 'https://x.test/'), undefined);
  assert.equal(make([{ action: { type: 'upgradeScheme' }, condition: { urlFilter: '||x.test^' } }]).before(ask('http://x.test/a')).redirectURL, 'https://x.test/a');
  assert.equal(make([{ action: { type: 'redirect', redirect: { url: 'https://y.test/' } }, condition: {} }], { may: sitePattern(['https://z.test/*']) }).before(ask('https://x.test/')), null, 'not on sites it wasn’t given');
});

test('header changes', () => {
  const set = (header, value, operation = 'set', priority = 1) => ({ priority, action: { type: 'modifyHeaders', requestHeaders: [{ header, operation, value }], responseHeaders: [{ header, operation, value }] }, condition: {} });
  const h = { Accept: 'a', Cookie: 'c=1', Referer: 'r' };
  make([set('accept', 'low'), set('ACCEPT', 'high', 'set', 2), set('cookie', 'd=2', 'append'), set('referer', undefined, 'remove')]).headers(ask('https://x.test/'), 'requestHeaders', h);
  assert.deepEqual(h, { Accept: 'high', Cookie: 'c=1; d=2' });
  const res = { 'x-a': ['1'] };
  make([set('x-a', '2', 'append'), set('x-b', '3')]).headers(ask('https://x.test/'), 'responseHeaders', res);
  assert.deepEqual(res, { 'x-a': ['1', '2'], 'x-b': ['3'] });
});

test('thirty thousand rules cost a request very little', () => {
  const r = make(Array.from({ length: 30_000 }, (_, i) => ({ action: { type: 'block' }, condition: i % 2 ? { urlFilter: `||ads${i}.test^` } : { requestDomains: [`track${i}.test`] } })));
  const start = performance.now();
  for (let i = 0; i < 2000; i++) r.before(ask(`https://static.example.com/assets/${i}/main.bundle.js?v=${i}`));
  const each = (performance.now() - start) / 2000;
  assert.ok(each < 0.2, `${each.toFixed(3)} ms`);
  assert.equal(r.before(ask('https://ads7.test/x')).cancel, true);
  assert.equal(r.before(ask('https://a.track8.test/x')).cancel, true);
});
