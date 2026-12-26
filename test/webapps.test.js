import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appFrom, bestIcon, hueOf, inScope } from '../src/shared/webapps.js';

const page = { url: 'https://notes.example/app/inbox?x=1', title: 'Inbox (3)' };
const base = 'https://notes.example/app/manifest.json';

test('a manifest gives the name, start and scope', () => {
  const a = appFrom({ name: 'Example Notes', short_name: 'Notes', start_url: './?source=pwa', scope: '/app/', display: 'standalone', theme_color: '#336699', icons: [{ src: 'i-192.png', sizes: '192x192' }] }, base, page);
  assert.deepEqual([a.name, a.url, a.scope, a.installable], ['Notes', 'https://notes.example/app/?source=pwa', 'https://notes.example/app/', true]);
  assert.equal(a.icons[0].src, 'https://notes.example/app/i-192.png');
});

test('a site can only install itself', () => {
  const a = appFrom({ name: 'Bank', start_url: 'https://bank.example/', scope: 'https://bank.example/', display: 'standalone', icons: [{ src: 'javascript:alert(1)' }, { src: 'file:///etc/passwd' }] }, base, page);
  assert.equal(new URL(a.url).origin, 'https://notes.example');
  assert.equal(new URL(a.scope).origin, 'https://notes.example');
  assert.deepEqual([a.icons, a.installable], [[], false]);
  assert.equal(appFrom({ name: 'x', start_url: '/app/', scope: '/other/' }, base, page).scope, 'https://notes.example/app/'); // The start must be inside.
});

test('nonsense in a manifest doesn’t break anything', () => {
  for (const m of [null, 7, [], { name: 5, icons: 'x', start_url: {}, scope: 1 }, { icons: [null, 5, {}], start_url: 'http://[' }]) assert.ok(appFrom(m, base, page).name);
  assert.equal(appFrom({ name: 'A\u0000\nB' }, base, page).name, 'A  B');
  assert.equal(appFrom(null, null, page).url, 'https://notes.example/');
});

test('scope is by whole origin and path', () => {
  assert.ok(inScope('https://a.example/app/x', 'https://a.example/app/'));
  for (const u of ['https://a.example/apple', 'http://a.example/app/', 'https://a.example.evil/app/', 'nonsense']) assert.ok(!inScope(u, 'https://a.example/app/'), u);
});

test('picks a whole picture that can be drawn', () => {
  const i = (src, size, more) => ({ src, size, type: '', purpose: 'any', ...more });
  assert.deepEqual(bestIcon([i('a.svg', 0), i('mask.png', 512, { purpose: 'maskable' }), i('small.png', 48), i('big.png', 512), i('mono.png', 512, { purpose: 'monochrome' })]).slice(0, 2), ['big.png', 'mask.png']);
});

test('theme colours become hues', () => {
  assert.deepEqual(['#ff0000', '#00f', '#777', 'red', undefined].map(hueOf), [29, 264, null, null, null]);
});
