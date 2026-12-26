import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { launch, serve, until } from './harness.js';

const bundled = gunzipSync(fs.readFileSync(path.join(import.meta.dirname, '../resources/filters/ads.txt.gz'))).toString();
const EASYLIST = `${bundled.slice(0, 2_300_000)}\n||only-in-paste.test^\n`;
const listed = (k) => k.call('filterLists');
const shields = async (k) => {
  await k.call('command', 'open.settings');
  await k.ui.getByRole('button', { name: 'Shields', exact: true }).first().click();
  await k.ui.locator('.lists').waitFor();
};
const paste = (k, text) => k.ui.locator('#s-shields\\.custom').evaluate((el, t) => {
  const data = new DataTransfer();
  data.setData('text/plain', t);
  el.focus();
  return el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
}, text);
const blocks = (k, url) => k.main((_e, u) => !!globalThis.yggBrowser.shields.check({ id: 1, url: u, resourceType: 'script' }, 'http://site.test/'), url);

let net; let k; const answers = {};
before(async () => {
  net = await serve({
    'site.test/': '<title>site</title>',
    '127.0.0.1/list.txt': answers.list = { headers: { 'content-type': 'text/plain' }, body: '[Adblock Plus 2.0]\n! Title: Small list\n||from-address.test^\n' },
    '127.0.0.1/page': '<!doctype html><title>Not a list</title>',
  });
  k = await launch({ port: net.port });
});
after(async () => { await k?.close(); await net?.close(); });

test('a whole list pasted into My filters is added, takes effect and survives a restart', async () => {
  await shields(k);
  assert.equal(await paste(k, EASYLIST), false, 'the paste is handled');
  await k.ui.getByText('EasyList added.').waitFor();
  await k.ui.getByText('Shields already includes this list.').waitFor();
  await until(() => blocks(k, 'http://only-in-paste.test/x.js'), 'the list to take effect', 30_000);
  assert.equal(await k.ui.inputValue('#s-shields\\.custom'), '');

  await k.ui.reload();
  await shields(k);
  await k.ui.locator('.lists').getByText('EasyList', { exact: true }).waitFor();

  await k.close();
  k = await launch({ port: net.port, profile: k.profile });
  assert.deepEqual((await listed(k)).map((l) => [l.title, l.on]), [['EasyList', true]]);
  await until(() => blocks(k, 'http://only-in-paste.test/x.js'), 'the list to apply after a restart', 30_000);
});

test('adding a list again replaces it, and it can be turned off and removed', async () => {
  await shields(k);
  await paste(k, EASYLIST);
  await k.ui.getByText('EasyList added.').waitFor();
  assert.equal((await listed(k)).length, 1);
  await k.ui.getByRole('switch', { name: 'EasyList' }).click();
  await until(async () => !(await blocks(k, 'http://only-in-paste.test/x.js')), 'the list to stop', 30_000);
  await k.ui.getByRole('button', { name: 'Remove EasyList' }).click();
  await k.ui.getByText('EasyList removed.').waitFor();
  assert.deepEqual(await listed(k), []);
});

test('a list can be added by address, and anything else is refused with a reason', async () => {
  await shields(k);
  const add = async (url) => { await k.ui.getByLabel('Address of a filter list').fill(url); await k.ui.locator('.lists').getByRole('button', { name: 'Add', exact: true }).click(); };
  await add(`http://127.0.0.1:${net.port}/page`);
  await k.ui.getByText('That isn’t a filter list.').waitFor();
  await add('http://site.test/list.txt');
  await k.ui.getByText('Use an address that starts with https://.').waitFor();
  await add(`http://127.0.0.1:${net.port}/list.txt`);
  await k.ui.getByText('Small list added.').waitFor();
  await until(() => blocks(k, 'http://from-address.test/x.js'), 'the list to take effect', 30_000);
  answers.list.body = '! Title: Small list\n||newer-copy.test^\n';
  await k.main((_e, u) => globalThis.yggBrowser.added.refresh(() => globalThis.fetch(u)), `http://127.0.0.1:${net.port}/list.txt`);
  await k.main(() => globalThis.yggBrowser.shields.rebuild());
  assert.equal(await blocks(k, 'http://newer-copy.test/x.js'), true);
});

test('a few rules of one’s own still go in the box and are kept', async () => {
  await shields(k);
  assert.equal(await paste(k, '||mine.test^'), true, 'the paste is left alone');
  await k.ui.locator('#s-shields\\.custom').fill('||mine.test^');
  await k.ui.reload();
  await shields(k);
  assert.equal(await k.ui.inputValue('#s-shields\\.custom'), '||mine.test^');
});

test('controls keep their distance from the rows above, and labels stay on one line', async () => {
  for (const name of ['Home', 'Privacy', 'Updates', 'Shields']) {
    await k.ui.locator('.settings nav').getByRole('button', { name, exact: true }).click();
    const gaps = await k.ui.evaluate(() => {
      const last = [...document.querySelectorAll('.content > .setting')].filter((e) => !e.hidden).at(-1).getBoundingClientRect().bottom;
      return [...document.querySelectorAll('.content > .setting ~ :not(.setting) :is(button, p, h3)')].filter((e) => e.getClientRects().length).map((e) => e.getBoundingClientRect().top - last);
    });
    assert.ok(Math.min(...gaps) >= 16, `${name}: ${gaps}`);
    const tall = await k.ui.$$eval('.segments span', (all) => all.filter((e) => e.offsetHeight > 36).map((e) => e.textContent));
    assert.deepEqual(tall, [], name);
  }
});

test('interface ran without errors', () => assert.deepEqual(k.problems, []));
