import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { launch, serve, until } from './harness.js';

test('site CSS applies, and "clear when I quit" leaves nothing about where you went', async () => {
  const net = await serve({ 'secret.test/': { headers: { 'set-cookie': 'id=1; Path=/; Max-Age=9999' }, body: '<title>Secret</title><p>hi</p>' } });
  let k = await launch({ port: net.port, settings: { 'privacy.clear': true } });
  await k.go('http://secret.test/');
  await k.call('setSite', { css: 'p { color: rgb(1, 2, 3) }' });
  await until(async () => await k.page(`getComputedStyle(document.querySelector('p')).color`) === 'rgb(1, 2, 3)');
  await k.call('setSite', { css: '' });
  await k.main(() => { globalThis.yggBrowser.cast.close = () => { throw new Error('on purpose'); }; }); // Something else going wrong mustn't leave traces.
  await k.close();
  for (const f of fs.readdirSync(path.join(k.profile, 'yggdrasil')).filter((x) => x.endsWith('.json'))) {
    assert.doesNotMatch(fs.readFileSync(path.join(k.profile, 'yggdrasil', f), 'utf8'), /secret/i, `${f}\n${k.log().slice(-1500)}`);
  }
  k = await launch({ port: net.port, profile: k.profile });
  assert.equal((await k.current()).page, 'home');
  net.seen.length = 0;
  await k.go('http://secret.test/');
  assert.equal(net.seen[0].headers.cookie, undefined);
  await k.close();
  await net.close();
});
