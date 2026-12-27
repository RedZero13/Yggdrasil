// Several devices changing things at the same time over a connection that fails half the time, and files that go missing on the way.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { keeper } from '../src/main/sync-server.js';
import { History } from '../src/shared/history.js';
import { newCode } from '../src/shared/sync.js';
import { Syncer } from '../src/shared/syncer.js';
import { launch, serve, until } from './harness.js';

let seed = Number(process.env.SEED ?? 5);
const random = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const box = (data) => ({ data, lost: false, save() {}, flush() {} });
class Device extends Syncer {
  constructor(name, trouble) {
    const saved = box({ bookmarks: [], later: [], tasks: [], note: '', collections: [] });
    super({ saved, history: new History(box({})), settings: { store: box({}), get: (k) => k.startsWith('sync.') && k !== 'sync.history', set(k, v) { this.store.data[k] = v; } }, passwords: { here: false, vault: { exists: false, isOpen: false } }, suite: {}, savedChanged() {}, refreshAll() {}, broadcast() {}, applySettings() {} }, box({}));
    Object.assign(this, { name, trouble, saved });
  }
  get name() { return this.called; }
  set name(v) { this.called = v; }
  async keep(secret) { this.secret = secret; }
  async open() { this.keys = await this.keysFor(this.secret.code); this.place = this.placeAt(this.secret.web, (...a) => this.send(...a)); }
  async send(url, o) {
    const r = random();
    if (this.trouble.on && r < 0.2) throw new Error('No connection');
    const got = await fetch(url, o);
    if (this.trouble.on && r < 0.4) { await got.arrayBuffer(); throw new Error('Cut off before the answer came'); }
    return got;
  }
  openTabs() { return []; }
  status() {} tell() {}
}
const look = (d) => ({ marks: d.saved.data.bookmarks.map((b) => `${b.url} ${b.title}`).sort(), tasks: d.saved.data.tasks.map((t) => `${t.id} ${t.text} ${t.done}`).sort() });

let server; let at; const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ygg-chaos-'));
before(async () => { server = http.createServer((q, s) => keep(q, s).catch(() => s.destroy())); const keep = keeper(dir); server.listen(0, '127.0.0.1'); await once(server, 'listening'); at = `http://127.0.0.1:${server.address().port}/sync`; });
after(() => { server.closeAllConnections(); server.close(); });

test('six devices, 400 changes, a poor connection: in the end all have the same, and nothing that was kept is lost', async () => {
  const trouble = { on: false }; const all = Array.from({ length: 6 }, (_, i) => new Device(`D${i}`, trouble)); const code = newCode();
  for (const [i, d] of all.entries()) { const err = await d.setUp({ kind: 'web', url: at, ...(i ? { join: code } : { join: '' }) }); if (!i) { d.secret.code = d.secret.code ?? code; } if (i) assert.equal(err, '', `${d.name}: ${err}`); else for (const x of all.slice(1)) x.first = d; if (!i) all.code = d.secret.code; if (!i) break; }
  for (const d of all.slice(1)) assert.equal(await d.setUp({ kind: 'web', url: at, join: all.code }), '');
  trouble.on = true; const must = new Set(); const gone = new Set(); let n = 0;
  for (let step = 0; step < 400; step++) {
    const d = all[Math.floor(random() * all.length)]; const { data } = d.saved; const r = random();
    if (r < 0.45) { const url = `https://m${n++}.example/`; data.bookmarks.push({ id: crypto.randomUUID(), url, title: `T${n}`, at: Date.now(), home: false }); must.add(url); }
    else if (r < 0.6 && data.bookmarks.length) { const [x] = data.bookmarks.splice(Math.floor(random() * data.bookmarks.length), 1); must.delete(x.url); gone.add(x.url); }
    else if (r < 0.75 && data.bookmarks.length) { const x = data.bookmarks[Math.floor(random() * data.bookmarks.length)]; x.title = `Renamed ${step}`; must.delete(x.url); }
    else data.tasks.push({ id: `t${step}`, text: `Task ${step}`, done: random() < 0.5 });
    if (random() < 0.35) await Promise.all(all.filter(() => random() < 0.5).map((x) => x.now()));
  }
  trouble.on = false;
  for (let i = 0; i < 4; i++) for (const d of all) { await d.now(); assert.equal(d.problem, ''); }
  for (const d of all) assert.deepEqual(look(d), look(all[0]), d.name);
  const urls = new Set(all[0].saved.data.bookmarks.map((b) => b.url));
  assert.deepEqual([...must].filter((u) => !urls.has(u)), [], 'kept'); assert.equal(all[0].saved.data.tasks.length > 50, true);
  for (const d of all) clearInterval(d.timer);
});

test('the server stands up to cut-off uploads, floods and nonsense', async () => {
  const { port } = server.address(); const raw = (text, ms = 60) => new Promise((yes) => { const s = net.connect(port, '127.0.0.1', () => s.write(text)); s.on('error', () => {}); setTimeout(() => { s.destroy(); yes(); }, ms); });
  const id = 'a'.repeat(32); const token = 'b'.repeat(64);
  await Promise.all(Array.from({ length: 25 }, (_, i) => raw([`PUT /sync/${id} HTTP/1.1\r\nhost: x\r\nauthorization: Bearer ${token}\r\ncontent-length: 100000\r\n\r\nhalf`, 'GET /../../etc/passwd HTTP/1.1\r\nhost: x\r\n\r\n', '\0\0\0', `GET /sync/${'z'.repeat(9000)} HTTP/1.1\r\nhost: x\r\n\r\n`][i % 4])));
  assert.ok(!fs.existsSync(path.join(dir, `${id}.sync`)), 'half a file isn’t kept');
  const ok = await fetch(`${at}/${id}`, { headers: { authorization: `Bearer ${token}` } }); assert.ok([404, 429].includes(ok.status), String(ok.status));
});

test('a browser whose own files were damaged gets everything back, and deletes nothing elsewhere', async () => {
  const web = await serve({}); const env = { YGG_KEYCHAIN: 'off' };
  let [a, b] = await Promise.all([launch({ port: web.port, env }), launch({ port: web.port, env })]);
  try {
    for (let i = 0; i < 12; i++) await a.call('addBookmark', { text: `https://k${i}.example/`, title: `K${i}` });
    await a.call('addTask', 'Mend the net'); await a.call('set', 'look.hue', 300);
    assert.ok(!(await a.call('startSync', { kind: 'here' }))); const { link } = await a.call('syncInvite');
    assert.ok(!(await b.call('startSync', { join: link }))); await b.call('syncNow');
    const count = (k) => k.main(() => [globalThis.yggBrowser.saved.data.bookmarks.length, globalThis.yggBrowser.saved.data.tasks.length]);
    assert.deepEqual(await count(b), [12, 1]);
    for (const harm of [(f) => fs.truncateSync(f, 30), (f) => fs.rmSync(f), (f) => fs.writeFileSync(f, 'null')]) {
      const { profile } = b; await b.close(); harm(path.join(profile, 'yggdrasil', 'saved.json')); fs.writeFileSync(path.join(profile, 'yggdrasil', 'settings.json'), '{"a');
      b = await launch({ profile, port: web.port, env }); assert.deepEqual(await count(b), [0, 0]);
      await b.call('syncNow'); await a.call('syncNow');
      await until(async () => (await count(b))[0] === 12, 'everything back');
      assert.deepEqual(await count(b), [12, 1]); assert.deepEqual(await count(a), [12, 1], 'nothing deleted on the other one');
      assert.equal(await b.main(() => globalThis.yggBrowser.settings.get('look.hue')), 300);
    }
  } finally { await Promise.all([a.close(), b.close()]); await web.close(); }
});
