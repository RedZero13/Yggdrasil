// Moves to the newest engines, if there are newer ones, and prints `version=…` for the workflow. castLabs' build plays
// protected video. The standard one gets Chromium's fixes sooner, and stays on the same major version, because
// Chromium can't be trusted to open a profile that a newer major version has used.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const FILE = new URL('../resources/engines.json', import.meta.url);
const parts = (v) => v.replace(/^v|\+.*$/g, '').split('.').map(Number);
const compare = (a, b) => { const [x, y] = [parts(a), parts(b)]; return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]; };
const run = (cmd, ...args) => execFileSync(cmd, args, { encoding: 'utf8', maxBuffer: 1e8 });

const now = JSON.parse(readFileSync(FILE, 'utf8'));
const dates = JSON.parse(run('npm', 'view', 'electron', 'time', '--json'));
const video = run('git', 'ls-remote', '--tags', '--refs', 'https://github.com/castlabs/electron-releases.git').match(/v\d+\.\d+\.\d+\+wvcus$/gm).sort(compare).at(-1);
const at = (tag) => { const version = parts(tag).join('.'); return { version, date: dates[version].slice(0, 10) }; };
const next = { video: at(video), fixes: at(Object.keys(dates).filter((v) => /^\d+\.\d+\.\d+$/.test(v) && parts(v)[0] === parts(video)[0]).sort(compare).at(-1)) };

const newer = Object.keys(next).filter((k) => compare(next[k].version, now[k].version) > 0);
if (newer.includes('video')) execFileSync('npm', ['install', '--save-dev', `electron@github:castlabs/electron-releases#${video}`], { stdio: ['ignore', 'ignore', 'inherit'] });
if (newer.length) {
  writeFileSync(FILE, `${JSON.stringify(next, null, 2)}\n`);
  console.log(`version=${newer.map((k) => `${k}-${next[k].version}`).join('_')}`);
} else console.error(`Already on the newest engines (${now.video.version}, ${now.fixes.version}).`);
