import { chromium } from 'playwright-core';
import { execFileSync, spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import electron from 'electron';

const ROOT = path.join(import.meta.dirname, '..');
const mac = process.platform === 'darwin';
export const SLOW = process.env.CI ? 4 : 1; // Hosted machines are small and run several suites at once.
export const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });

export async function until(fn, what = fn, ms = 8000) {
  const end = Date.now() + ms * SLOW;
  let last;
  while (Date.now() < end) {
    try { last = await fn(); if (last) return last; } catch (err) { last = err; }
    await wait(50);
  }
  throw new Error(`Timed out waiting for ${what} (last: ${last?.message ?? JSON.stringify(last)})`);
}

/** A web server standing in for the whole internet: every hostname resolves to it. */
export async function serve(routes) {
  const seen = [];
  const server = http.createServer((req, res) => {
    const host = req.headers.host.split(':')[0];
    const url = new URL(req.url, `http://${req.headers.host}`);
    seen.push({ host, path: url.pathname + url.search, headers: req.headers });
    const hit = routes[`${host}${url.pathname}`] ?? routes[url.pathname];
    if (!hit) { res.writeHead(404, { 'content-type': 'text/html' }); res.end('missing'); return; }
    const { status = 200, headers = {}, body = '' } = typeof hit === 'string' ? { body: hit } : hit;
    res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', ...headers });
    res.end(body);
  });
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  server.unref(); // A test that fails before closing it must not wait here until its time is up.
  return { port: server.address().port, seen, close: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }) };
}

/** Runs functions in the main process over Node's inspector. They receive (electron, arg). */
async function inspect(url) {
  const ws = new WebSocket(url);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  const waiting = new Map();
  let stuck = '';
  let n = 0;
  ws.onmessage = ({ data }) => { const m = JSON.parse(data); if (m.method === 'Debugger.paused') stuck = m.params.callFrames.slice(0, 12).map((f) => `${f.functionName || '…'} ${f.url.split('/').slice(-2).join('/')}:${f.location.lineNumber + 1}`).join(' < '); waiting.get(m.id)?.(m); waiting.delete(m.id); };
  const send = (method, params) => new Promise((resolve) => { waiting.set(++n, resolve); ws.send(JSON.stringify({ id: n, method, params })); });
  const evaluate = async (fn, arg) => {
    // The debugger breaks in anywhere, even halfway through Node putting a timer in its list. Setting another one then would ruin the list, so wait for a turn first.
    const expression = `(async () => { await null; const e = process.getBuiltinModule('module').createRequire(process.cwd() + '/')('electron'); return JSON.stringify(await (${fn})(e, ${JSON.stringify(arg) ?? 'undefined'})); })()`;
    let timer; // Without an end to it, a test that hangs doesn't say where.
    const { result, error } = await Promise.race([send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }), new Promise((r) => { timer = setTimeout(r, 30_000 * SLOW, { error: { message: `No answer from the browser to: ${String(fn).slice(0, 300)} ${JSON.stringify(arg)?.slice(0, 300) ?? ''}` } }); })]);
    clearTimeout(timer);
    if (error?.message?.startsWith('No answer')) { // Where is it? A pause gets through even to a loop without end.
      ws.send(JSON.stringify({ id: ++n, method: 'Debugger.enable' })); ws.send(JSON.stringify({ id: ++n, method: 'Debugger.pause' }));
      await wait(1500); ws.send(JSON.stringify({ id: ++n, method: 'Debugger.disable' }));
      error.message += stuck ? `\nIt is in: ${stuck}` : '\nNo script of its own is running.';
    }
    if (error || result.exceptionDetails) throw new Error(error?.message ?? result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    return result.result.value === undefined ? undefined : JSON.parse(result.result.value);
  };
  evaluate.detach = () => ws.close(); // Node won't exit while a debugger is attached.
  return evaluate;
}

/** Opens Yggdrasil. If that fails, nothing is left running to keep the test process alive. */
export async function launch(options) {
  const started = [];
  try { return await start(options, started); } catch (err) { for (const stop of started) stop(); if (started.log?.()) err.message += `\n${started.log().replace(/^\[\d+:.*(dbus|gpu|vaapi).*\n?/gm, '').slice(-3000)}`; throw err; }
}

async function start({ port, profile = fs.mkdtempSync(path.join(os.tmpdir(), 'ygg-test-')), settings, args = [], env = {} } = {}, started) {
  if (settings) {
    fs.mkdirSync(path.join(profile, 'yggdrasil'), { recursive: true });
    fs.writeFileSync(path.join(profile, 'yggdrasil', 'settings.json'), JSON.stringify(settings));
  }
  const child = spawn(electron, [
    '--inspect=0', '--remote-debugging-port=0', ROOT, ...(process.getuid?.() === 0 ? ['--no-sandbox'] : []), '--no-proxy-server', ...(mac ? ['--use-mock-keychain'] : []),
    ...(port ? [`--host-resolver-rules=MAP * 127.0.0.1:${port}`] : []), ...args,
  ], { cwd: ROOT, env: { ...process.env, YGG_PROFILE: profile, YGG_TEST: '1', NODE_OPTIONS: '', YGG_SUITE: 'off', ...env }, stdio: ['ignore', 'ignore', 'pipe'] });
  process.once('exit', () => child.kill('SIGKILL')); // A failed test must not leave a browser running.
  started.push(() => child.kill('SIGKILL'));
  const exited = new Promise((r) => { child.once('exit', r); });
  let log = '';
  started.log = () => log;
  child.stderr.on('data', (d) => { log += d; });
  const [, nodeWs] = await until(() => log.match(/Debugger listening on (ws:\S+)/), 'main process');
  const [, chromeWs] = await until(() => log.match(/DevTools listening on (ws:\S+)/), 'DevTools');
  const evaluate = await inspect(nodeWs);
  started.push(() => evaluate.detach());
  if (args.includes('--quiet')) { // No window will come.
    await until(() => evaluate(() => !!globalThis.yggBrowser?.started), 'start');
    return { main: evaluate, close: async () => { evaluate.detach(); child.kill('SIGKILL'); await exited; } };
  }
  await until(() => evaluate(() => !!globalThis.yggBrowser?.lastWindow), 'first window');
  const browser = await chromium.connectOverCDP(chromeWs);
  const windows = () => browser.contexts().flatMap((c) => c.pages());
  const problems = [];
  const ui = await until(() => windows().find((w) => w.url().startsWith('ygg://ui/')), 'interface');
  ui.context().setDefaultTimeout(6000 * SLOW);
  ui.on('pageerror', (e) => problems.push(e.message));
  ui.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); });
  await ui.waitForSelector('.pane', { timeout: 6000 * SLOW }).catch(async () => {
    await ui.reload(); // Errors from the first load predate our listeners.
    await wait(500);
    throw new Error(`Interface didn't render: ${problems.join('\n')}`);
  });
  const main = evaluate;
  // A first launch compiles the filter lists, and pages wait for that. Not every test should time it.
  await until(() => main(() => Promise.race([globalThis.yggBrowser.shields.ready.then(() => true), new Promise((r) => { setTimeout(r, 200); })])), 'filters', 30_000);
  const state = () => main(() => globalThis.yggBrowser.lastWindow.state());
  const current = async () => { const s = await state(); return s.tabs.find((t) => t.id === s.active); };
  const call = (...a) => ui.evaluate((x) => window.ygg.call(...x), a);
  /** Evaluate in the active tab's page. */
  const page = (code) => main((_e, c) => globalThis.yggBrowser.lastWindow.current.view.webContents.executeJavaScript(c, true), code);
  const go = async (url) => {
    await call('go', url);
    await until(async () => { const t = await current(); return !t.loading && (t.page || await page('document.readyState') === 'complete'); }, `load of ${url}`);
  };
  /** A real key press, routed like the user's. 'mod' is Command on a Mac and Control elsewhere. */
  const press = (keyCode, modifiers = [], where = 'ui') => main((_e, a) => {
    const w = globalThis.yggBrowser.lastWindow;
    const wc = a.where === 'ui' ? w.ui.webContents : w.current.view.webContents;
    wc.sendInputEvent({ type: 'keyDown', keyCode: a.keyCode, modifiers: a.modifiers });
    wc.sendInputEvent({ type: 'keyUp', keyCode: a.keyCode, modifiers: a.modifiers });
  }, { keyCode, modifiers: modifiers.map((m) => (m === 'mod' ? (mac ? 'meta' : 'control') : m)), where });
  const close = async ({ late = false } = {}) => {
    await main(({ dialog }) => { dialog.showMessageBoxSync = () => 0; setTimeout(() => globalThis.yggBrowser.quit(), 50); }); // Nobody is here to say whether to leave unsaved words.
    evaluate.detach();
    let killed = false;
    const forced = setTimeout(() => {
      killed = true;
      // Where it hangs is the first thing anyone will want to know.
      if (process.env.CI && mac) try { console.log(execFileSync('sample', [String(child.pid), '1', '-mayDie'], { encoding: 'utf8' }).split('\n').slice(0, 90).join('\n')); } catch { /* it ended after all */ }
      child.kill('SIGKILL');
    }, 20_000 * (SLOW > 1 ? 2 : 1)); // Longer than Yggdrasil gives itself.
    const code = await exited;
    clearTimeout(forced);
    await browser.close().catch(() => {});
    const wrong = log.indexOf('Went wrong in the main process:');
    if (wrong >= 0) throw new Error(log.slice(wrong, wrong + 1500));
    const held = /(Quitting took too long|Part of the browser did not finish).*/.exec(log)?.[0];
    if (held) console.log(held);
    if (held && !late) throw new Error(`It had to be ended: ${held}\n${log.slice(-800)}`);
    if (code !== 0 && !(held && code === null && !killed)) throw new Error(`Yggdrasil exited with ${code}\n${log.slice(-800)}`);
  };
  return { exited, log: () => log, detach: () => evaluate.detach(), ui, main, state, current, call, page, go, press, profile, problems, close };
}

/** Types into the page of the current tab as a person would. `get` returns the running browser. */
export function typing(get) {
  const type = async (id, text) => {
    const k = get();
    await k.main(() => globalThis.yggBrowser.lastWindow.current.view.webContents.focus());
    const typed = async () => (await k.page(`document.getElementById('${id}').value`)).endsWith(text);
    // Chromium drops keys pressed before a page's first frame, so type again if nothing arrived.
    await until(async () => {
      await k.page(`(() => { const e = document.getElementById('${id}'); e.focus(); e.select(); })()`);
      await k.main((_e, t) => globalThis.yggBrowser.lastWindow.current.view.webContents.sendInputEvent && Promise.all([...t].map((c) => globalThis.yggBrowser.lastWindow.current.view.webContents.sendInputEvent({ type: 'char', keyCode: c }))), text);
      for (let i = 0; i < 20; i++) { if (await typed()) return true; await wait(50); }
      return false;
    }, `typing ${text}`);
  };
  // A form only submits on the character event, which press() doesn't send.
  const submit = () => get().main(() => { const wc = globalThis.yggBrowser.lastWindow.current.view.webContents; for (const type of ['keyDown', 'char', 'keyUp']) wc.sendInputEvent({ type, keyCode: 'Enter' }); });
  return { type, submit };
}
