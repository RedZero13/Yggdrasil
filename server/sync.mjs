#!/usr/bin/env node
// A place for Yggdrasil's sync files on a machine of your own. It needs Node 22 or later and nothing else:
//   node server/sync.mjs [folder] [port]
// Put it behind HTTPS (Caddy, nginx, Tailscale) before reaching it from outside your home. Files arrive already locked.
import http from 'node:http';
import path from 'node:path';
import { keeper } from '../src/main/sync-server.js';

const [dir = 'yggdrasil-sync', port = '47390'] = process.argv.slice(2);
const server = http.createServer(keeper(path.resolve(dir)));
server.requestTimeout = 60_000;
server.listen(Number(port), process.env.HOST ?? '127.0.0.1', () => console.log(`Keeping sync files in ${path.resolve(dir)}, at http://${process.env.HOST ?? '127.0.0.1'}:${server.address().port}`));
