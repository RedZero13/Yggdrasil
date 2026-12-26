// Opens a packaged build and checks that it draws and browses, and that a suite's tools run if it has one.
// node scripts/smoke.mjs <executable> [folder for screenshots]
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';

const [app, shots] = process.argv.slice(2);
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
const until = async (fn, what) => { for (let i = 0; i < 300; i++) { const r = await fn(); if (r) return r; await wait(100); } throw new Error(`Timed out waiting for ${what}`); };
const server = http.createServer((_q, r) => { r.setHeader('content-type', 'text/html'); r.end('<title>Smoke</title><h1>Hello from a page</h1>'); });
await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
let log = '';
const child = spawn(app, ['--remote-debugging-port=0'], { env: { ...process.env, YGG_PROFILE: fs.mkdtempSync(path.join(os.tmpdir(), 'ygg-smoke-')) }, stdio: ['ignore', 'ignore', 'pipe'] });
child.stderr.on('data', (d) => { log += d; });
let code = 0;
try {
  const [, ws] = await until(() => log.match(/DevTools listening on (ws:\S+)/), 'the app to start');
  const browser = await chromium.connectOverCDP(ws);
  const pages = () => browser.contexts().flatMap((c) => c.pages());
  const ui = await until(() => pages().find((p) => p.url().startsWith('ygg://ui')), 'the window');
  await ui.waitForSelector('.pane');
  const call = (...a) => ui.evaluate((x) => window.ygg.call(...x), a);
  const look = async (name) => {
    if (!shots) return;
    fs.mkdirSync(shots, { recursive: true });
    await wait(1500);
    if (process.platform === 'darwin') execFileSync('screencapture', ['-x', path.join(shots, `${name}.png`)]);
    else await ui.screenshot({ path: path.join(shots, `${name}.png`) });
  };
  await look('home');
  await call('command', 'bar.menu');
  await look('menu');
  await ui.keyboard.press('Escape');
  await call('go', `http://127.0.0.1:${server.address().port}/`);
  await until(async () => (await call('boot')).state.tabs.some((t) => t.title === 'Smoke' && !t.loading), 'a page');
  await look('page');
  if ((await call('boot')).suite) {
    await call('desk', 'word-counter', 'Four words right here');
    const tool = await until(() => pages().find((p) => p.url().includes('/word-counter/')), 'a Desk tool');
    await until(async () => /4\s*Words/i.test(await tool.locator('main').innerText()), 'the word count');
    await look('desk');
  }
  console.log('Home, menu, and a page all work.');
} catch (err) {
  console.error(err.message, log.slice(-3000));
  code = 1;
}
child.kill();
process.exit(code);
