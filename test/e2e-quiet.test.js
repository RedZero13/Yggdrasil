import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launch, wait } from './harness.js';

test('an idle launch contacts nobody', async () => {
  const log = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ygg-net-')), 'net.json');
  // Port 9 (discard) stands in for the internet, so an attempt is recorded but goes nowhere.
  const k = await launch({ port: 9, args: [`--log-net-log=${log}`, '--net-log-capture-mode=Everything'] });
  await wait(6000);
  await k.close();
  const hosts = new Set([...fs.readFileSync(log, 'utf8').matchAll(/"(?:url|host)":"((?:https?|wss?):\/\/)?([^"/:]+)/g)].map((m) => m[2]));
  hosts.delete('127.0.0.1');
  for (const h of ['ui', 'yggdrasil', 'file', 'data']) hosts.delete(h);
  assert.deepEqual([...hosts], []);
});
