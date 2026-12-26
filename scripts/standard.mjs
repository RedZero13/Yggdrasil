// Fetches the standard engine that the "Newest fixes first" edition is built on, and prints where it is.
// ELECTRON_OVERRIDE_DIST_PATH="$(node scripts/standard.mjs)" npm test    runs the tests on it.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const { fixes } = JSON.parse(readFileSync(new URL('../resources/engines.json', import.meta.url), 'utf8'));
const dir = fileURLToPath(new URL('../.standard/', import.meta.url));
mkdirSync(dir, { recursive: true });
writeFileSync(`${dir}package.json`, '{ "private": true }\n');
const options = { cwd: dir, stdio: ['ignore', 'ignore', 'inherit'], shell: process.platform === 'win32' };
execFileSync('npm', ['install', '--no-save', `electron@${fixes.version}`], options);
execFileSync('npx', ['install-electron'], options);
console.log(`${dir}node_modules/electron/dist`);
