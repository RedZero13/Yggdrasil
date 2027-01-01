// The stress test: every part of the browser under more than it should ever meet. Run after every version change.
// npm run stress [-- name …]   for some parts only, such as: npm run stress -- sync phone
// SEED=n makes the random parts take another way; the one used is printed, so that a failure can be repeated.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.join(import.meta.dirname, '..');
const { version } = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const seed = Number(process.env.SEED) || (Date.now() % 100_000) + 1;
const only = process.argv.slice(2);
const beside = process.env.YGG_SUITE || path.join(ROOT, 'suite');
const all = [path.join(ROOT, 'test'), path.join(beside, 'test')].filter((d) => fs.existsSync(d)).flatMap((d) => fs.readdirSync(d).filter((f) => /^stress-.*\.test\.js$/.test(f)).map((f) => path.join(d, f)));
const queue = all.filter((f) => !only.length || only.some((o) => path.basename(f).includes(o)));
if (!queue.length) { console.error(`No such part. There are: ${all.map((f) => /stress-(.*)\.test/.exec(f)[1]).join(', ')}`); process.exit(2); }
console.log(`Stress test of ${version}: ${queue.length} parts, seed ${seed}`);

const screen = process.platform === 'linux' && !process.env.DISPLAY; // The windows need somewhere to be.
const lanes = Math.max(1, Math.min(3, Math.floor(os.availableParallelism() / 2)));
const failed = []; const started = Date.now(); let passed = 0;
const one = (file) => new Promise((done) => {
  const name = path.basename(file, '.test.js').slice(7); const from = Date.now(); let out = '';
  const test = [process.execPath, '--test', '--test-reporter=spec', '--test-timeout=600000', file];
  const child = screen ? spawn('xvfb-run', ['-a', ...test], { cwd: ROOT, env: { ...process.env, SEED: String(seed) } }) : spawn(test[0], test.slice(1), { cwd: ROOT, env: { ...process.env, SEED: String(seed) } });
  child.stdout.on('data', (d) => { out += d; }); child.stderr.on('data', (d) => { out += d; });
  child.on('error', (err) => { out += err.message; });
  child.on('close', (code) => {
    passed += Number(/^ℹ pass (\d+)/m.exec(out)?.[1] ?? 0);
    console.log(`${code ? '✖' : '✔'} ${name} (${Math.round((Date.now() - from) / 1000)} s)`);
    if (code) { failed.push(name); const at = out.indexOf('failing tests:'); const where = out.indexOf('Call graph:'); if (where >= 0) console.log(out.slice(where, where + 9000)); console.log((at < 0 ? out.slice(-6000) : out.slice(at, at + 12_000)).replace(/^/gm, '  ')); }
    done();
  });
});
await Promise.all(Array.from({ length: lanes }, async () => { for (let f = queue.shift(); f; f = queue.shift()) await one(f); }));
console.log(`${version}: ${passed} passed, ${failed.length ? `failed in ${failed.join(', ')} (repeat with SEED=${seed} npm run stress -- ${failed.join(' ')})` : 'nothing failed'}, ${Math.round((Date.now() - started) / 60_000)} min`);
process.exit(failed.length ? 1 : 0);
