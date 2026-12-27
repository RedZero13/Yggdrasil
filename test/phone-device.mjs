// Drives the installed app on a phone or emulator: real touches and keys through adb, and a look inside through the debug port.
// node test/phone-device.mjs [folder for screenshots]
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { keeper } from '../src/main/sync-server.js';
import { keysFrom, newCode, seal } from '../src/shared/sync.js';

const APP = 'world.terratalesmedia.yggdrasil';
const out = process.argv[2] ?? fs.mkdtempSync(path.join(os.tmpdir(), 'ygg-device-'));
fs.mkdirSync(out, { recursive: true });
const adb = (...a) => execFileSync('adb', a, { encoding: 'utf8', maxBuffer: 5e7 });
const sh = (...a) => adb('shell', ...a);
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
async function until(what, why, ms = 20_000) { const end = Date.now() + ms; for (;;) { const got = await Promise.resolve().then(what).catch(() => null); if (got) return got; if (Date.now() > end) throw new Error(`Timed out: ${why}`); await wait(150); } }
const picture = (name) => fs.writeFileSync(path.join(out, `${name}.png`), execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 5e7 }));

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ygg-kept-'));
const sync = keeper(dir, {});
const PAGES = {
  '/': '<!doctype html><title>Harbour</title><meta name="viewport" content="width=device-width"><h1>Harbour</h1><p><a id="on" href="/second" style="display:block;padding:40px;background:#cde">Second page</a><div class="ad-banner-300x250" id="ad" style="height:90px">Advert</div><script src="https://securepubads.g.doubleclick.net/tag/js/gpt.js"></script><script>document.cookie="seen=yes;path=/";localStorage.seen="yes"</script>',
  '/second': '<!doctype html><title>Second</title><meta name="viewport" content="width=device-width"><h1>Second</h1>',
  '/tall': `<!doctype html><title>Tall</title><meta name="viewport" content="width=device-width"><style>body{margin:0;background:#123;color:#fff}nav{position:fixed;inset:auto 0 0;background:#950;padding:12px}header{height:100vh;background:#246}</style><header>Top</header><b>Some words</b>${'<p>One more line of a long page.</p>'.repeat(200)}<nav>Fixed to the bottom</nav>`,
  '/story': `<!doctype html><title>The long tide</title><meta name="viewport" content="width=device-width"><nav>Menu</nav><article><h1>The long tide</h1>${'<p>The sea came up the lane at four in the morning, slowly, as if it had been asked to and was in no hurry to refuse. By the time the bell rang there was nobody left to hear it.</p>'.repeat(12)}</article>`,
};
const seen = [];
const server = http.createServer((q, s) => {
  if (/^\/[0-9a-f]{32,}/.test(q.url)) { sync(q, s).catch(() => s.destroy()); return; }
  seen.push({ url: q.url, headers: q.headers });
  s.writeHead(PAGES[q.url] ? 200 : 404, { 'content-type': 'text/html' }).end(PAGES[q.url] ?? '');
});
await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
const { port } = server.address();
const site = `http://localhost:${port}`;
adb('reverse', `tcp:${port}`, `tcp:${port}`);

/** The views of web pages the app has open, by address. */
let door = 0;
async function views() {
  const pid = sh('pidof', APP).trim();
  if (door !== pid) { adb('forward', 'tcp:9333', `localabstract:webview_devtools_remote_${pid}`); door = pid; }
  return (await fetch('http://127.0.0.1:9333/json')).json();
}
async function run(address, code) {
  const view = (await views()).find((v) => v.type === 'page' && v.url.startsWith(address));
  if (!view) throw new Error(`${address} isn't open`);
  const ws = new WebSocket(view.webSocketDebuggerUrl);
  await new Promise((yes, no) => { ws.onopen = yes; ws.onerror = no; });
  try {
    ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: code, awaitPromise: true, returnByValue: true, userGesture: true } }));
    const { result } = await new Promise((yes, no) => { ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id === 1) yes(m); }; ws.onclose = no; });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? 'failed');
    return result.result.value;
  } finally { ws.close(); }
}
const FACE = 'https://ui.yggdrasil.invalid/';
const face = (code) => run(FACE, code);
const scale = Number(/(\d+)\s*$/.exec(sh('wm', 'density'))[1]) / 160;
/** A busy emulator says that its own parts aren't responding, in a box over everything. One about this app is left there, as that's a fault. */
async function clear() {
  if (!/mCurrentFocus=.*(Application Not Responding|Application Error): (?!world\.terratalesmedia)/.test(sh('dumpsys', 'window', 'displays'))) return;
  sh('uiautomator', 'dump', '/sdcard/ui.xml');
  const [, ...box] = /text="Wait"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(sh('cat', '/sdcard/ui.xml')) ?? [];
  if (!box.length) return;
  const [l, t, r, b] = box.map(Number);
  sh('input', 'tap', (l + r) >> 1, (t + b) >> 1); console.log('(put away a box about the emulator itself)'); await wait(800);
}
/** Touches the middle of something in the interface, with a real finger's route through the window. */
async function touch(find, what) {
  await clear();
  const at = await until(() => face(`(() => { const e = ${find}; if (!e || e.disabled) return null; e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); return r.width ? [r.x + r.width / 2, r.y + r.height / 2] : null; })()`), what);
  await wait(350); // Panels slide in.
  const [x, y] = await face(`(() => { const r = (${find}).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`) ?? at;
  sh('input', 'tap', Math.round(x * scale), Math.round(y * scale));
}
const button = (label) => `[...document.querySelectorAll('button')].findLast((b) => b.checkVisibility() && (b.getAttribute('aria-label') ?? b.querySelector('.title')?.textContent ?? b.textContent).trim().startsWith(${JSON.stringify(label)}))`;
const press = (label) => touch(button(label), `a button that says ${label}`);
const open = (count) => until(async () => (await face('document.querySelectorAll("dialog[open]").length')) === count, `${count} panels open`);
async function type(text) {
  await touch('[...document.querySelectorAll(".field, .pill .address")].find((e) => e.checkVisibility())', 'the address');
  await until(() => face('document.activeElement?.matches("form.address input")'), 'the address field is ready');
  await face('document.activeElement.select()');
  sh('input', 'text', text.replace(/([&?'"()])/g, '\\$1'));
  await until(() => face(`document.querySelector('form.address input').value === ${JSON.stringify(text)}`), 'it was typed');
}
const enter = () => sh('input', 'keyevent', '66');
const back = () => sh('input', 'keyevent', '4');
const start = async () => { sh('am', 'start', '-W', '-n', `${APP}/.MainActivity`); await until(() => face('document.documentElement.dataset.ready === ""'), 'the interface is ready', 60_000); };

const results = [];
async function check(name, what) {
  const from = Date.now();
  try { await clear(); await what(); results.push(true); console.log(`ok   ${name} (${Date.now() - from} ms)`); } catch (err) {
    results.push(false); console.log(`FAIL ${name}\n     ${err.stack}`);
    try { picture(`failed-${results.length}`); console.log(await views().then((v) => v.map((x) => x.url))); } catch { /* Nothing to look at. */ }
  }
}

sh('pm', 'clear', APP); adb('logcat', '-c');
await check('opens, and welcomes a new person', async () => { await start(); await open(1); await until(() => /rules ready/.test(adb('logcat', '-d', '-s', 'Yggdrasil:I')), 'the rules', 90_000); await wait(800); picture('1-welcome'); await press('Start browsing'); await open(0); await wait(400); picture('2-home'); });
await check('typing an address opens the page above the bar', async () => {
  await type(`localhost:${port}`); await wait(700); picture('3-typing');
  const seen = await face('(() => { const r = document.querySelector("form.address").getBoundingClientRect(); return r.bottom < innerHeight; })()'); assert.ok(seen, 'the field stays above the keyboard');
  enter(); await until(() => run(site, 'document.title === "Harbour"'), 'the page opened'); await open(0); await wait(600); picture('4-page');
});
await check('adverts are blocked and the space they leave is hidden', async () => {
  await until(() => face('/[1-9]\\d* blocked/.test(document.querySelector(".shield").getAttribute("aria-label"))'), 'the count');
  await until(() => run(site, 'getComputedStyle(document.getElementById("ad")).display === "none"'), 'the advert is hidden');
});
await check('sites see an ordinary browser that asks not to be tracked', async () => {
  const { headers } = seen.find((r) => r.url === '/');
  assert.equal(headers['sec-gpc'], '1'); assert.equal(headers['x-requested-with'], '', 'an address typed here doesn’t name the app'); assert.doesNotMatch(headers['user-agent'], /wv|Version\/|Build\//); assert.match(headers['user-agent'], /Chrome\/\d+/);
  assert.equal(await run(site, 'navigator.globalPrivacyControl'), true); assert.equal(await run(site, 'typeof yggNative'), 'undefined');
});
await check('a finger on a link reaches the page, and back returns', async () => {
  const inset = await face('parseFloat(document.documentElement.style.getPropertyValue("--in-top"))');
  const [x, y] = await run(site, '(() => { const r = document.getElementById("on").getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()');
  sh('input', 'tap', Math.round(x * scale), Math.round((y + inset) * scale));
  await until(() => run(site, 'document.title === "Second"'), 'the link opened'); await wait(500);
  back(); await until(() => run(site, 'document.title === "Harbour"'), 'back');
});
await check('panels come in front of the page, and back closes them', async () => {
  await press('Menu'); await open(1); await wait(500); picture('5-menu'); back(); await open(0);
  await press('Tabs'); await open(1); await wait(500); picture('6-tabs'); back(); await open(0);
});
await check('the bar steps aside while scrolling down, and scrolling up brings it back', async () => {
  await type(`localhost:${port}/tall`); enter(); await until(() => run(site, 'document.title === "Tall"'), 'the tall page'); await open(0); await wait(700);
  const tall = () => run(site, 'innerHeight');
  const swipe = (from, to) => sh('input', 'swipe', '500', String(from), '500', String(to), '300');
  const first = await tall();
  const width = () => run(site, '(() => { const r = new Range(); r.selectNodeContents(document.querySelector("b")); return Math.round(r.getBoundingClientRect().width); })()');
  const usual = await width();
  swipe(1500, 700); await until(async () => (await tall()) >= first + 50, 'the page has the bar’s room'); await wait(900); picture('14-tucked');
  assert.ok((await tall()) >= first + 50, 'it stays away'); const at = await run(site, 'scrollY');
  swipe(1500, 700); await wait(1200); assert.ok((await run(site, 'scrollY')) > at, 'it went on scrolling'); assert.ok((await tall()) >= first + 50, 'and stayed away');
  swipe(900, 1300); await until(async () => (await tall()) === first, 'the bar is back'); await wait(900); picture('15-back');
  assert.equal(await tall(), first, 'it stays');
  swipe(1500, 700); await until(async () => (await tall()) >= first + 50, 'away again');
  for (let i = 0; i < 6; i++) swipe(500, 1700);
  await until(async () => (await run(site, 'scrollY')) === 0 && (await tall()) === first, 'at the top it’s always there');
  // A phone set to slightly larger text gets the same pages as in Chrome. One set to large gets larger text.
  sh('settings', 'put', 'system', 'font_scale', '1.15'); await wait(1500); assert.equal(await width(), usual, 'sites keep their layout');
  sh('settings', 'put', 'system', 'font_scale', '1.5'); await until(async () => (await width()) > usual * 1.3, 'large text is respected');
  sh('settings', 'put', 'system', 'font_scale', '1.0'); await until(async () => (await width()) === usual, 'as before');
});
await check('reading mode', async () => {
  await type(`localhost:${port}/story`); enter(); await until(() => run(site, 'document.title === "The long tide"'), 'the story');
  await press('Menu'); await press('Reading mode');
  await until(() => run('https://read.yggdrasil.invalid/', 'document.querySelectorAll("p").length > 8'), 'the article'); await wait(500); picture('7-reading');
  back(); await until(() => run(site, 'document.title === "The long tide"'), 'back to the page');
});
await check('private tabs share nothing, and stay out of screenshots', async () => {
  await press('Menu'); await press('New private tab'); await wait(300);
  await type(`localhost:${port}/second`); enter(); await until(() => run(`${site}/second`, 'document.title === "Second"'), 'opened');
  assert.deepEqual(await run(`${site}/second`, '[document.cookie, localStorage.seen ?? ""]'), ['', '']);
  assert.match(sh('dumpsys', 'window', 'windows'), /SECURE/);
  await press('Tabs'); await press('Close all'); await wait(500); await press('Close all'); await open(0);
  assert.doesNotMatch(await face('JSON.stringify([...document.querySelectorAll("#home *")].map((e) => e.textContent))'), /second/);
});
await check('another app can hand it a link', async () => {
  sh('am', 'start', '-a', 'android.intent.action.VIEW', '-d', `${site}/second`, '-p', APP);
  await until(() => run(`${site}/second`, 'document.title === "Second"'), 'the link opened');
});
await check('an app that came with the browser opens, loads its files and is answered', async () => {
  await press('Home'); await touch(`[...document.querySelectorAll('#home button.open')].find((b) => b.textContent === 'Try')`, 'the app');
  const at = 'https://try.apps.yggdrasil.invalid/';
  await until(() => run(at, 'document.getElementById("said").textContent.startsWith("Answer:")'), 'the app was answered');
  assert.deepEqual(JSON.parse((await run(at, 'document.getElementById("said").textContent')).slice(8)), { re: 1, got: { ok: { app: 'try', said: 'hello' } } });
  assert.equal(await face('document.querySelector(".pill .address").textContent'), 'Try');
  await wait(500); picture('11-app'); await press('Tabs'); await press('Close Try'); await until(() => face('/^Try was closed/.test(document.querySelector("#toasts p")?.textContent)'), 'it’s called by its name');
  while (await face('document.querySelectorAll("dialog[open]").length')) { back(); await wait(400); }
});
await check('nothing moves sideways on a smaller screen with larger text', async () => {
  const before = sh('wm', 'density');
  sh('wm', 'density', '460'); sh('settings', 'put', 'system', 'font_scale', '1.3'); await wait(2500); // Android starts the window over for this.
  await until(() => face('document.documentElement.dataset.ready === ""'), 'ready again', 60_000);
  if (await face('document.querySelector("[aria-label=Home]").checkVisibility()')) await press('Home');
  await until(() => face('getComputedStyle(document.documentElement).fontSize === "20.8px"'), 'the text grew once'); picture('12-large');
  sh('input', 'swipe', '900', '1200', '150', '1200', '200'); await wait(700); picture('13-swiped');
  assert.ok(Math.abs(await face('innerWidth') * 460 / 160 - Number(/(\d+)x\d+\s*$/.exec(sh('wm', 'size'))[1])) < 4, 'as wide as the screen');
  assert.deepEqual(await face('[scrollX, visualViewport.offsetLeft, visualViewport.scale, document.documentElement.scrollWidth - innerWidth]'), [0, 0, 1, 0]);
  sh('wm', 'density', /Override/.test(before) ? /Override density: (\d+)/.exec(before)[1] : 'reset'); sh('settings', 'put', 'system', 'font_scale', '1.0'); await wait(2500); await until(() => face('document.documentElement.dataset.ready === ""'), 'ready again', 60_000);
});
await check('nothing is lost when Android closes the app', async () => {
  await wait(1200); sh('input', 'keyevent', '3'); await wait(1000); sh('am', 'force-stop', APP); await wait(500);
  await start(); await until(() => run(`${site}/second`, 'document.title === "Second"'), 'the tab came back');
});
await check('syncs through a server', async () => {
  const code = newCode(); const keys = await keysFrom(code);
  const put = await fetch(`${site}/${keys.id}`, { method: 'PUT', headers: { authorization: `Bearer ${keys.token}`, 'if-none-match': '*' }, body: await seal(keys.lock, { items: {} }) });
  assert.ok(put.ok, `the server said ${put.status}`);
  const later = await face(`(async () => { const s = await import('/phone/state.js'); return await s.sync.setUp({ join: ${JSON.stringify(code)}, kind: 'web', url: ${JSON.stringify(site)}, user: '', pass: '' }); })()`);
  assert.ok(!later, String(later));
  await press('Menu'); await press('Settings'); await press('Sync'); await wait(700); picture('8-sync');
  assert.match(await face('document.querySelector("dialog:last-of-type").textContent'), /Synced/);
  const holds = (text) => sh('su', '0', 'sh', '-c', `"grep -rl '${text}' /data/data/${APP} || true"`).trim();
  assert.ok(holds('localhost'), 'the app’s own files could be read');
  assert.ok(!holds(code.slice(0, 9)), 'the code is only on the phone locked');
  while (await face('document.querySelectorAll("dialog[open]").length')) { back(); await wait(400); }
});
await check('dark mode follows the phone', async () => {
  sh('cmd', 'uimode', 'night', 'yes'); await until(() => face('document.documentElement.dataset.theme === "dark"'), 'dark');
  await press('Home'); await wait(700); picture('9-dark'); sh('cmd', 'uimode', 'night', 'no'); await until(() => face('document.documentElement.dataset.theme === "light"'), 'light');
});
await check('turning the phone keeps everything', async () => {
  sh('settings', 'put', 'system', 'accelerometer_rotation', '0'); sh('settings', 'put', 'system', 'user_rotation', '1'); await until(() => face('innerWidth > innerHeight'), 'on its side'); await wait(3000); picture('10-side'); sh('settings', 'put', 'system', 'user_rotation', '0'); await until(() => face('innerHeight > innerWidth'), 'upright');
});
if (process.env.NEXT_KEY) await check('an update signed with a new key goes on where the old one was, and a stranger’s is refused', async () => {
  const facts = () => { const d = sh('dumpsys', 'package', APP); return { first: /firstInstallTime=(.*)/.exec(d)[1].trim(), last: /lastUpdateTime=(.*)/.exec(d)[1].trim() }; };
  const keptNow = () => face(`(async () => { const s = await import('/phone/state.js'); return JSON.stringify({ tabs: s.tabsFile.data.tabs.map((t) => t.url), seen: s.history.recent('', 5).map((x) => x.url), own: s.own.data }); })()`);
  await start(); await wait(1500); const mine = await keptNow(); assert.ok(mine.includes('/second'), mine);
  const before = facts();
  let refused = ''; try { adb('install', '-r', process.env.OTHER_KEY); } catch (e) { refused = `${e.stdout}${e.stderr}`; }
  assert.match(refused, /UPDATE_INCOMPATIBLE|signatures do not match/);
  assert.match(adb('install', '-r', process.env.NEXT_KEY), /Success/);
  const now = facts(); assert.equal(now.first, before.first); assert.notEqual(now.last, before.last);
  await start(); assert.equal(await keptNow(), mine);
  await press('Menu'); await press('Settings'); await press('Sync'); // Its code is locked with a key only this app can use.
  await until(() => face('/Synced/.test(document.querySelector("dialog:last-of-type").textContent)'), 'sync goes on'); picture('16-new-key');
  while (await face('document.querySelectorAll("dialog[open]").length')) { back(); await wait(400); }
});
await check('its widgets can be put on the phone’s home screen, and a finger on one leads back', async () => {
  const mine = () => sh('dumpsys', 'appwidget').split(/(?=\[\d+\] id=)/).filter((x) => /^\[\d+\] id=/.test(x) && x.includes(`${APP}/`) && /views=android/.test(x)).length;
  const words = () => { sh('uiautomator', 'dump', '/sdcard/ui.xml'); return sh('cat', '/sdcard/ui.xml'); };
  const find = async (what, why) => { const [, ...b] = await until(() => new RegExp(`${what}[^>]*bounds="\\[(\\d+),(\\d+)\\]\\[(\\d+),(\\d+)\\]"`, 'i').exec(words()), why); const [l, t, r, d] = b.map(Number); return [(l + r) >> 1, (t + d) >> 1]; };
  await start(); while (await face('document.querySelectorAll("dialog[open]").length')) { back(); await wait(400); }
  if (await face('document.getElementById("home").hidden || !document.getElementById("home").checkVisibility()')) await press('Home');
  const had = mine();
  for (const [i, name] of ['Search', 'To do'].entries()) {
    await press('Widgets'); await open(1); await press(`Put ${name} on`);
    const adds = () => find('text="Add (?:automatically|to home screen)"', 'the home screen asks');
    let at = await adds(); for (;;) { await wait(500); const now = await adds(); if (`${now}` === `${at}`) break; at = now; } // Its question slides in.
    picture(`17-asks-${i}`); sh('input', 'tap', ...at.map(String));
    await until(() => mine() === had + i + 1, 'it was added').catch((err) => {
      console.log(`tapped ${at}\n${sh('dumpsys', 'appwidget').split('\n').filter((l) => /^\w|id=|provider=|views=|host/.test(l)).slice(0, 80).join('\n')}\n${adb('logcat', '-d').split('\n').filter((l) => /appwidget|AddItem|PinItem|Widget/i.test(l)).slice(-40).join('\n')}`); throw err;
    });
    await wait(800);
    await start(); back(); await open(0);
  }
  sh('input', 'keyevent', '3'); await wait(1500); picture('17-widgets');
  const at = await find('text="Search or enter address"', 'the search widget').catch(async () => { sh('input', 'swipe', '900', '1200', '100', '1200', '200'); await wait(1200); picture('17-widgets-more'); return find('text="Search or enter address"', 'the search widget on the next screen'); });
  sh('input', 'tap', ...at.map(String));
  await until(() => face('document.activeElement?.matches("form.address input")'), 'ready to type'); back(); back();
});
await check('nothing crashed or complained', () => {
  const log = adb('logcat', '-d');
  // The app being closed by anything but this test, and why.
  const ends = log.split('\n').filter((l) => /ANR in|Input dispatching timed out|Fatal signal|FATAL EXCEPTION|OutOfMemory|lowmemorykiller: Kill|has died|am_kill|Force finishing|: Killing/.test(l));
  if (results.includes(false)) console.log(ends.map((l) => l.slice(0, 260)).slice(0, 60).join('\n'), `\n${log.split('\n').filter((l) => /ANR in/.test(l)).length ? log.slice(log.search(/ANR in/), log.search(/ANR in/) + 3000) : ''}`);
  assert.deepEqual(ends.filter((l) => /ANR in|Fatal signal/.test(l) && l.includes(APP)), []);
  assert.doesNotMatch(log, new RegExp(`FATAL EXCEPTION[\\s\\S]{0,200}${APP}`));
  assert.deepEqual(log.split('\n').filter((l) => / [EW] Yggdrasil/.test(l)), []);
});

// How long it takes to be ready to type, from nothing. The middle of five.
const times = [];
for (let i = 0; i < 5; i++) { sh('am', 'force-stop', APP); await wait(600); times.push(Number(/TotalTime: (\d+)/.exec(sh('am', 'start', '-W', '-n', `${APP}/.MainActivity`))[1])); await wait(1200); }
console.log(`Links say ${seen.findLast((r) => r.url === '/second')?.headers['x-requested-with'] || 'nothing'} about the app`);
console.log(adb('logcat', '-d').split('\n').filter((l) => /Yggdrasil: (Interface|\d+ rules.*)|Fully drawn|Displayed .*yggdrasil/.test(l)).map((l) => l.slice(18, 160)).slice(0, 40).join('\n'));
console.log(`Opens in ${times.sort((a, b) => a - b)[2]} ms (${times.join(', ')})`);
console.log(sh('dumpsys', 'webviewupdate').match(/Current WebView package.*/)?.[0] ?? '');
server.close(); fs.rmSync(dir, { recursive: true, force: true });
const failed = results.filter((x) => !x).length;
console.log(`${results.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
