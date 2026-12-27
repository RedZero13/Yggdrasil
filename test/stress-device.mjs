// The installed Android app under strain, on a phone or emulator: random touches, many tabs, being killed, turned and starved of memory.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import http from 'node:http';

const APP = 'world.terratalesmedia.yggdrasil';
const seed = Number(process.env.SEED) || (Date.now() % 100_000) + 1;
const adb = (...a) => execFileSync('adb', a, { encoding: 'utf8', maxBuffer: 2e8, stdio: ['ignore', 'pipe', 'pipe'] });
const sh = (...a) => adb('shell', ...a);
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
const running = () => { try { return sh('pidof', APP).trim(); } catch { return ''; } };
const memory = () => Math.round(Number(/TOTAL PSS:\s+(\d+)/.exec(sh('dumpsys', 'meminfo', APP))?.[1] ?? 0) / 1024);
const server = http.createServer((q, s) => {
  const n = q.url.slice(1);
  s.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><title>Page ${n}</title><meta name="viewport" content="width=device-width"><h1>Page ${n}</h1>${n % 5 ? '<p>The tide came in.</p>'.repeat(300) : '<canvas id=c></canvas><script>setInterval(()=>{const x=c.getContext("2d");c.width=2000;c.height=2000;x.fillRect(0,0,9,9)},50)</script>'}<a href="/${Number(n) + 1}">Next</a>`);
});
await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
const { port } = server.address(); adb('reverse', `tcp:${port}`, `tcp:${port}`);
const visit = (n) => sh('am', 'start', '-W', '-a', 'android.intent.action.VIEW', '-d', `http://localhost:${port}/${n}`, APP);
const start = () => sh('am', 'start', '-W', '-n', `${APP}/.MainActivity`);
const bad = () => { const log = adb('logcat', '-d'); const at = log.search(new RegExp(`FATAL EXCEPTION[\\s\\S]{0,200}${APP}|ANR in ${APP}|Fatal signal[^\\n]*(yggdrasil|${APP})`)); return at < 0 ? '' : log.slice(at, at + 3500); };
let failed = 0;
async function check(what, how) { const from = Date.now(); adb('logcat', '-c'); try { await how(); const b = bad(); assert.equal(b, ''); console.log(`ok   ${what} (${Math.round((Date.now() - from) / 1000)} s)`); } catch (err) { failed++; console.log(`FAIL ${what}\n${String(err.stack).slice(0, 5000)}`); } }

console.log(`Seed ${seed}`); sh('am', 'force-stop', APP); start(); await wait(3000);
await check('sixty pages one after another', async () => { for (let i = 1; i <= 60; i++) visit(i); await wait(1500); assert.ok(running()); const m = memory(); console.log(`${m} MB with sixty tabs`); assert.ok(m > 0 && m < 1500, `${m} MB`); });
await check('turned forty times', async () => { sh('settings', 'put', 'system', 'accelerometer_rotation', '0'); for (let i = 0; i < 40; i++) { sh('settings', 'put', 'system', 'user_rotation', String(i % 4)); await wait(120); } sh('settings', 'put', 'system', 'user_rotation', '0'); await wait(1500); assert.ok(running()); });
await check('killed and opened again fifteen times', async () => { for (let i = 0; i < 15; i++) { sh('am', 'force-stop', APP); start(); await wait(i % 3 * 400); } await wait(1500); assert.ok(running()); });
await check('left, then ended by the system, then opened', async () => { for (let i = 0; i < 6; i++) { sh('input', 'keyevent', 'HOME'); await wait(500); try { sh('am', 'kill', APP); } catch { /* already gone */ } start(); await wait(800); } assert.ok(running()); });
await check('told that memory is short', async () => { for (const how of ['RUNNING_LOW', 'RUNNING_CRITICAL', 'RUNNING_CRITICAL']) { try { sh('am', 'send-trim-memory', APP, how); } catch { /* not in this state */ } visit(100); await wait(600); } assert.ok(running()); });
await check('settings of the system changed under it', async () => { for (const [on, off] of [[['cmd', 'uimode', 'night', 'yes'], ['cmd', 'uimode', 'night', 'no']], [['settings', 'put', 'system', 'font_scale', '1.8'], ['settings', 'put', 'system', 'font_scale', '1.0']], [['wm', 'density', '560'], ['wm', 'density', 'reset']], [['wm', 'size', '720x1100'], ['wm', 'size', 'reset']]]) { sh(...on); await wait(900); sh(...off); await wait(900); } start(); assert.ok(running()); });
await check('6,000 random touches, keys and swipes', async () => {
  for (let i = 0; i < 6; i++) {
    let said; try { said = sh('monkey', '-p', APP, '-s', String(seed + i), '--throttle', '15', '--pct-syskeys', '0', '--pct-anyevent', '0', '--pct-appswitch', '2', '-v', '1000'); } catch (err) { said = `${err.stdout}${err.stderr}`; }
    assert.doesNotMatch(said, /\/\/ CRASH|NOT RESPONDING/, said.slice(Math.max(0, said.search(/CRASH|NOT RESPONDING/) - 200)).slice(0, 3000));
    sh('input', 'keyevent', 'HOME'); start(); await wait(700);
  }
  console.log(`${memory()} MB after`);
});
await check('still works after all of it', async () => { visit(777); for (let i = 0; i < 40; i++) { await wait(500); const pid = running(); adb('forward', 'tcp:9444', `localabstract:webview_devtools_remote_${pid}`); const open = await fetch('http://127.0.0.1:9444/json').then((r) => r.json()).catch(() => []); if (open.some((v) => v.title === 'Page 777')) return; } throw new Error('The page never opened'); });
server.closeAllConnections(); server.close(); console.log(failed ? `${failed} failed` : 'Nothing failed'); process.exit(failed ? 1 : 0);
