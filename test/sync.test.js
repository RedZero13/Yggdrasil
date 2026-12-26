import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { changes, joinTexts, keysFrom, mark, merge, newCode, pairing, readCode, readPairing, seal, unseal } from '../src/shared/sync.js';
import { keeper } from '../src/main/sync-server.js';
import { Web } from '../src/shared/syncer.js';
import { qr } from '../src/shared/qr.js';

test('codes survive being read aloud, and catch a wrong letter', () => {
  const code = newCode();
  assert.match(code, /^([0-9A-HJKMNP-TV-Z]{4}-){7}[0-9A-HJKMNP-TV-Z]{4}$/);
  assert.equal(readCode(code.toLowerCase().replace(/-/g, ' ').replace(/0/g, 'o').replace(/1/g, 'l')), code);
  for (let i = 0; i < 35; i++) if (code[i] !== '-') assert.equal(readCode(code.slice(0, i) + (code[i] === '7' ? '8' : '7') + code.slice(i + 1)), null, `letter ${i}`);
  for (const bad of ['', null, 'ABCD', `${code}0`]) assert.equal(readCode(bad), null);
});

test('pairing carries the place, and refuses anything that isn’t a web address', () => {
  const code = newCode();
  assert.deepEqual(readPairing(pairing(code, { url: 'https://dav.example/x', user: 'é', pass: 'p"w' })), { code, place: { url: 'https://dav.example/x', user: 'é', pass: 'p"w' } });
  assert.equal(readPairing(pairing(code, { url: 'file:///etc' })).place, null);
  assert.deepEqual(readPairing(code), { code, place: null });
  for (const bad of ['yggsync:%', 'yggsync:[]', 'yggsync:null', 'https://x']) assert.equal(readPairing(bad), null);
});

test('only the code opens the file, and any change to it is noticed', async () => {
  const [a, b] = await Promise.all([keysFrom(newCode()), keysFrom(newCode())]);
  const doc = { items: { 'mark:https://secret.example/': { at: 5, by: 'x', v: { title: 'Secret plans' } } } };
  const box = await seal(a.lock, doc);
  assert.deepEqual(await unseal(a.lock, box), doc);
  assert.doesNotMatch(Buffer.from(box).toString('latin1'), /secret/i);
  await assert.rejects(unseal(b.lock, box));
  for (const i of [0, 9, 25, box.length - 1]) { const c = box.slice(); c[i] ^= 1; await assert.rejects(unseal(a.lock, c), `byte ${i}`); }
  assert.notDeepEqual(await seal(a.lock, doc), box, 'never the same twice');
  assert.ok(a.id !== a.token.slice(0, 32) && a.id !== b.id);
});

test('devices agree whatever order they meet in', () => {
  const pick = (n) => Math.floor(Math.random() * n);
  for (let round = 0; round < 300; round++) {
    const docs = ['a', 'b', 'c'].map((by) => ({ items: Object.fromEntries(Array.from({ length: 6 }, () => [`k${pick(6)}`, { at: 1000 + pick(4), by, ...(pick(3) && { v: by }) }])) }));
    const [x, y, z] = docs;
    const one = merge(merge(x, y, 2000), z, 2000);
    assert.deepEqual(merge(z, merge(y, x, 2000), 2000), one);
    assert.deepEqual(merge(one, one, 2000), one);
  }
});

test('changes, deletions and joining', () => {
  const o = { by: 'me', remote: { items: {} }, handled: (k) => !k.startsWith('off:'), now: 100 };
  const seen = { a: { at: 10, by: 'x', m: mark(1) }, b: { at: 10, by: 'x', m: mark(1) }, c: { at: 10, by: 'x', m: mark(1) }, d: { at: 10, by: 'x', m: null }, 'off:e': { at: 10, by: 'x', m: 'z' } };
  const { items } = changes(new Map([['a', { v: 1 }], ['b', { v: 2 }], ['n', { v: 3 }]]), seen, o);
  assert.deepEqual(items, { a: { at: 10, by: 'x', v: 1 }, b: { at: 100, by: 'me', v: 2 }, n: { at: 100, by: 'me', v: 3 }, c: { at: 100, by: 'me' }, d: { at: 10, by: 'x' } });
  // A clock that runs behind still counts as a later change.
  assert.equal(changes(new Map([['a', { v: 2 }]]), { a: { at: 500, by: 'x', m: mark(1) } }, o).items.a.at, 501);
  // On joining, what's shared wins, but an old deletion elsewhere doesn't take what's here.
  const remote = { items: { a: { at: 50, by: 'x', v: 9 }, b: { at: 900, by: 'x' } } };
  const joined = merge(remote, changes(new Map([['a', { v: 1 }], ['b', { v: 1 }]]), null, { ...o, remote }), 1000);
  assert.deepEqual([joined.items.a.v, joined.items.b.v], [9, 1]);
});

test('old deletions are forgotten in the end', () => {
  const now = 1e12;
  assert.deepEqual(Object.keys(merge({ items: { old: { at: now - 200 * 86_400_000, by: 'x' }, new: { at: now - 5, by: 'x' } } }, { items: {} }, now).items), ['new']);
});

test('two versions of a note are both kept', () => {
  assert.equal(joinTexts('milk', 'eggs'), 'milk\n\neggs');
  assert.equal(joinTexts('milk', 'milk\neggs'), 'milk\neggs');
  assert.equal(joinTexts('', 'eggs'), 'eggs');
});

test('the server keeps a file for its owner only, and never lets one device overwrite another', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ygg-keeper-'));
  const server = http.createServer(keeper(dir));
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  const at = `http://127.0.0.1:${server.address().port}`;
  const { id, token } = await keysFrom(newCode());
  const ask = (method, { headers, body, key = token, to = `/${id}` } = {}) => fetch(at + to, { method, body, headers: { authorization: `Bearer ${key}`, ...headers } });
  const put = async (body, headers) => { const r = await ask('PUT', { body, headers }); return [r.status, r.headers.get('etag')]; };
  assert.equal((await ask('GET')).status, 404);
  const [made, tag] = await put('one', { 'if-none-match': '*' });
  assert.equal(made, 204);
  assert.equal((await put('two', { 'if-none-match': '*' }))[0], 412);
  assert.equal((await put('two'))[0], 412);
  assert.equal((await put('two', { 'if-match': tag }))[0], 204);
  assert.equal((await put('three', { 'if-match': tag }))[0], 412);
  assert.equal(await (await ask('GET')).text(), 'two');
  // Many at once: exactly one gets through.
  const now = (await ask('GET')).headers.get('etag');
  assert.equal((await Promise.all(Array.from({ length: 8 }, (_, i) => put(`race ${i}`, { 'if-match': now })))).filter(([s]) => s === 204).length, 1);
  assert.equal((await ask('GET', { key: 'f'.repeat(64) })).status, 403);
  assert.equal((await ask('DELETE', { key: 'f'.repeat(64) })).status, 403);
  assert.equal((await ask('GET', { headers: { origin: 'https://evil.example' } })).status, 403);
  for (const to of ['/', '/../../etc/passwd', `/${id}.sync.key`, '/%2e%2e/x']) assert.equal((await ask('GET', { to })).status, 404, to);
  assert.ok(!fs.readFileSync(path.join(dir, `${id}.sync.key`), 'utf8').includes(token), 'only a fingerprint of the proof is kept');
  for (let i = 0; i < 40; i++) await ask('GET', { to: `/${String(i).padStart(32, '0')}`, key: 'nope' });
  assert.equal((await ask('GET')).status, 429, 'guessing is cut short');
  server.close(); server.closeAllConnections();
  fs.rmSync(dir, { recursive: true });
});

test('QR codes have their corners and the right size', () => {
  const g = qr('hello');
  assert.equal(g.length, 21);
  for (const [x, y] of [[0, 0], [14, 0], [0, 14]]) assert.ok(g[y][x] && !g[y + 1][x + 1] && g[y + 3][x + 3]);
  assert.throws(() => qr('x'.repeat(2000)));
});

test('a cloud folder with a name and password: checked, shared, and never overwritten blindly', async (t) => {
  // Answers as Nextcloud does: a login for everything, tags in quotes, and 412 when a file has moved on.
  const files = new Map();
  let n = 0;
  let mode = '';
  const server = http.createServer(async (req, res) => {
    const say = (code, headers = {}, body = undefined) => { res.writeHead(code, headers); res.end(body); };
    if (mode === 'moved') return say(302, { location: 'http://127.0.0.1:9/elsewhere' });
    if (req.headers.authorization !== `Basic ${Buffer.from('åstrid:pass:word').toString('base64')}`) return say(401);
    if (mode === 'full') return say(507);
    const it = files.get(req.url);
    if (req.method === 'GET') return it ? say(200, { etag: it.tag }, it.data) : say(404);
    const parts = [];
    for await (const p of req) parts.push(p);
    if (req.headers['if-none-match'] === '*' ? it : req.headers['if-match'] && req.headers['if-match'] !== it?.tag) return say(412);
    files.set(req.url, { data: Buffer.concat(parts), tag: `"${++n}"` });
    return say(it ? 204 : 201);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}/remote.php/dav/files/astrid/`;
  const keys = await keysFrom(newCode());
  const at = (pass = 'pass:word') => new Web({ url, user: 'åstrid', pass }, keys);
  const [one, two] = [at(), at()];
  assert.deepEqual(await one.get(), { data: [], tag: null });
  assert.equal(await one.put(new Uint8Array([1]), null), true);
  assert.deepEqual([...files.keys()], [`/remote.php/dav/files/astrid/yggdrasil-${keys.id}.sync`]);
  assert.equal(await two.put(new Uint8Array([2]), null), false, 'a file that appeared meanwhile is left alone');
  const { data, tag } = await two.get();
  assert.deepEqual([[...data[0]], tag], [[1], '"1"']);
  assert.equal(await two.put(new Uint8Array([2]), tag), true);
  assert.equal(await one.put(new Uint8Array([3]), tag), false, 'and so is a newer one');
  await assert.rejects(at('wrong').get(), /didn’t accept the name and password/);
  mode = 'full';
  await assert.rejects(one.put(new Uint8Array([4]), '"2"'), /is full/);
  mode = 'moved';
  await assert.rejects(one.get(), /can’t be reached/, 'a redirect never gets the password');
  assert.throws(() => new Web({ url: 'http://cloud.example/', user: 'a', pass: 'b' }, keys), /needs https/);
});
