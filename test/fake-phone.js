// The phone app's interface in an ordinary browser, with a stand-in for the Android code around it.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium } from 'playwright-core';

const ROOT = path.join(import.meta.dirname, '..');
const CHROMIUM = '/opt/pw-browsers/chromium';
const LIB = { 'tldts.js': 'tldts/dist/index.esm.min.js', 'jsQR.js': 'jsqr/dist/jsQR.js', 'Readability.js': '@mozilla/readability/Readability.js' };
const TYPES = { html: 'text/html', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml', woff2: 'font/woff2' };
/** The policy the app serves its interface under, read from its own source so the two can't drift apart. */
const POLICY = /FACE_RULES = "([^"]+)"/.exec(fs.readFileSync(path.join(ROOT, 'android/app/src/main/kotlin/world/terratalesmedia/yggdrasil/Files.kt'), 'utf8'))[1];

const server = http.createServer((req, res) => {
  const at = new URL(req.url, 'http://x').pathname;
  const file = at === '/' ? path.join(ROOT, 'src/phone/index.html') : at.startsWith('/lib/') ? path.join(ROOT, 'node_modules', LIB[at.slice(5)] ?? 'none') : at.startsWith('/suite/') && process.env.YGG_SUITE_PHONE ? path.join(process.env.YGG_SUITE_PHONE, at.slice(7)) : path.join(ROOT, 'src', at);
  if (!fs.existsSync(file)) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type': TYPES[path.extname(file).slice(1)] ?? 'application/octet-stream', 'content-security-policy': POLICY }).end(at === '/shared/url.js' ? fs.readFileSync(file, 'utf8').replace("'tldts'", "'/lib/tldts.js'") : fs.readFileSync(file)); // As the app's build does.
});

/** @param kept what the app remembers from last time, by file name  @param answers replies to things the interface asks for */
export async function phone({ kept = {}, boot = {}, answers = {}, dark = false, args = [], width = 412, height = 892, scale = 1, locale = 'en-US' } = {}) {
  if (!server.listening) await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  server.unref();
  const browser = await chromium.launch({ ...(fs.existsSync(CHROMIUM) ? { executablePath: CHROMIUM } : { channel: 'chrome' }), args });
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: scale, hasTouch: true, isMobile: true, locale, permissions: ['camera'] });
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  const problems = []; const told = [];
  page.on('pageerror', (e) => problems.push(process.env.STACKS ? e.stack : e.message));
  page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); });
  await page.exposeFunction('yggHeard', async (text) => {
    const m = JSON.parse(text);
    told.push(m);
    if (m.do === 'save') kept[m.name] = m.text;
    if (!m.n) return null;
    if (m.do === 'boot') return { kept, dark, version: '0', device: 'Test phone', engine: '156', private: true, suite: !!process.env.YGG_SUITE_PHONE, isDefault: false, ...boot };
    if (m.do === 'lock') return `locked:${Buffer.from(m.text).toString('base64')}`;
    if (m.do === 'unlock') return Buffer.from(m.text.slice(7), 'base64').toString();
    if (m.do === 'confirm' && !answers.confirm) return true;
    if (m.do === 'http') { // What the Android code does: one plain request.
      const r = await fetch(m.url, { redirect: m.follow ? 'follow' : 'manual', method: m.method, headers: m.headers, ...(m.body && { body: Buffer.from(m.body, 'base64') }) });
      return { status: r.status, etag: r.headers.get('etag') ?? '', type: r.headers.get('content-type') ?? '', url: r.url, body: Buffer.from(await r.arrayBuffer()).toString('base64') };
    }
    return answers[m.do] ? answers[m.do](m) : null;
  });
  await page.addInitScript(() => {
    globalThis.yggNative = { postMessage: (text) => { const { n } = JSON.parse(text); const say = (m) => { if (n) globalThis.yggNative.onmessage({ data: JSON.stringify({ re: n, ...m }) }); }; globalThis.yggHeard(text).then((ok) => say({ ok }), (err) => say({ no: err.message })); } };
  });
  const k = {
    page, problems, told, kept,
    /** Something the Android code would say. */
    say: (what, more = {}) => page.evaluate((m) => globalThis.yggNative.onmessage({ data: JSON.stringify(m) }), { on: what, ...more }),
    last: (what) => told.findLast((m) => m.do === what),
    /** Waits for the interface to open an address. @returns the tab's id */
    async opened(url) { const site = new URL(url).host; for (let i = 0; i < 100; i++) { const m = told.findLast((x) => x.do === 'open'); if (m && new URL(m.url).host.endsWith(site.replace(/^www\./, ''))) return m.id; await page.waitForTimeout(20); } throw new Error(`${url} was never opened`); },
    /** A page finished loading in the tab last opened. */
    async arrive(url, title, more = {}) { const id = await k.opened(url); await k.say('page', { id, url, title, progress: 100, back: false, forward: false, blocked: 0, ...more }); await k.say('arrived', { id, url, title }); },
    press: (name, role = 'button') => page.getByRole(role, { name, exact: typeof name === 'string' }).last().click(),
    close: () => browser.close(),
  };
  await page.goto(`http://localhost:${server.address().port}/`);
  await page.waitForSelector('html[data-ready]', { timeout: 8000 }).catch((err) => { throw new Error(problems.join('\n') || err.message); });
  await k.say('insets', { top: 28, bottom: 20, left: 0, right: 0, keys: false });
  return k;
}
