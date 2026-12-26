// Stands in for 1Password's `op` and Bitwarden's `bw`, with the same commands and shapes, so the tests need no account.
import fs from 'node:fs';
import path from 'node:path';

const SHARED = `#!/usr/bin/env node
const fs = require('fs'); const path = require('path');
const dir = __dirname; const args = process.argv.slice(2);
fs.appendFileSync(path.join(dir, 'log'), JSON.stringify(args) + '\\n');
const file = path.join(dir, path.basename(__filename) + '.json');
const db = JSON.parse(fs.readFileSync(file, 'utf8')); const save = () => fs.writeFileSync(file, JSON.stringify(db));
const input = () => fs.readFileSync(0, 'utf8'); const say = (x) => process.stdout.write(typeof x === 'string' ? x : JSON.stringify(x)); const no = (m) => { process.stderr.write(m); process.exit(1); };
`;
const OP = `${SHARED}
if (db.refuse) no('[ERROR] 2026/01/01 10:00:00 authorization prompt dismissed, please try again');
const [, what, id] = args; const at = db.items.find((i) => i.id === id);
if (what === 'list') say(db.items.map(({ fields, ...i }) => ({ ...i, additional_information: fields[0].value })));
else if (what === 'get') say(at);
else if (what === 'create' && id === '-') { const i = { ...JSON.parse(input()), id: 'new1', updated_at: '2026-01-01T00:00:00Z' }; db.items.push(i); save(); say(i); }
else if (what === 'edit') { Object.assign(at, JSON.parse(input())); save(); say(at); }
else no('unknown command');`;
const BW = `${SHARED}
const [what, , id] = args; const at = db.items.find((i) => i.id === id);
if (what === 'status') say({ status: db.login ? 'locked' : 'unauthenticated' });
else if (what === 'unlock') { if (args[1] !== '--passwordenv' || process.env[args[2]] !== 'open sesame') no('Invalid master password.'); say('key123\\n'); }
else if (process.env.BW_SESSION !== 'key123') no('Vault is locked.');
else if (what === 'sync') say('Syncing complete.');
else if (what === 'list') say(db.items);
else if (what === 'get') say(at);
else if (what === 'lock') say('Your vault is locked.');
else { const i = JSON.parse(Buffer.from(input(), 'base64')); if (what === 'create') db.items.push({ ...i, id: 'new1' }); else Object.assign(at, i); save(); say(i); }`;

/** @returns {{dir, log(): string, items(name): object[], set(name, patch)}} */
export function fakeManagers(dir) {
  const write = (name, code, data) => { fs.writeFileSync(path.join(dir, name), code, { mode: 0o755 }); fs.writeFileSync(path.join(dir, `${name}.json`), JSON.stringify(data)); };
  write('op', OP, { items: [{ id: 'op1', title: 'Shop', category: 'LOGIN', updated_at: '2026-01-01T00:00:00Z', urls: [{ primary: true, href: 'https://shop.test' }, { href: 'http://shop.test/login' }], fields: [{ id: 'username', purpose: 'USERNAME', value: 'sam' }, { id: 'password', purpose: 'PASSWORD', value: 'op secret' }] }] });
  write('bw', BW, { login: true, items: [{ id: 'bw1', type: 1, name: 'Shop', revisionDate: '2026-01-01T00:00:00Z', login: { uris: [{ uri: 'http://shop.test/login' }], username: 'sam', password: 'bw secret' } }, { id: 'bw2', type: 2, name: 'A note' }] });
  const read = (name) => JSON.parse(fs.readFileSync(path.join(dir, `${name}.json`), 'utf8'));
  return { dir, log: () => fs.readFileSync(path.join(dir, 'log'), 'utf8'), items: (name) => read(name).items, set: (name, patch) => fs.writeFileSync(path.join(dir, `${name}.json`), JSON.stringify({ ...read(name), ...patch })) };
}
