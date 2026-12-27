// Puts together what the iPhone and iPad app carries, in ios/site: the interface it shares with Android, the block lists
// as WebKit's own rules, and a suite's apps if there are any. Run before building in Xcode: node scripts/ios.mjs
// YGG_SUITE is the folder of a suite's apps, or "off". YGG_NAME and YGG_ID give a second build a name and data of its own.
import fs from 'node:fs';
import path from 'node:path';
import { deflateRawSync, gunzipSync } from 'node:zlib';
import { contentRules } from '../src/shared/content-rules.js';

const root = path.join(import.meta.dirname, '..');
const out = path.join(root, 'ios/site');
const from = (...p) => path.join(root, ...p);
const put = (name, data) => { const f = path.join(out, name); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, data); };
const pack = (name, data) => put(`filters/${name}.z`, deflateRawSync(data, { level: 9 }));
fs.rmSync(out, { recursive: true, force: true });

for (const d of ['phone', 'shared', 'ui/fonts']) fs.cpSync(from('src', d), path.join(out, 'web', d), { recursive: true });
for (const f of ['dom.js', 'icons.js', 'language.js', 'tree.js', 'calendar.js', 'tokens.css', 'mark.svg']) put(`web/ui/${f}`, fs.readFileSync(from('src/ui', f)));
put('web/shared/url.js', fs.readFileSync(from('src/shared/url.js'), 'utf8').replace("'tldts'", "'/lib/tldts.js'"));
for (const [name, at] of [['tldts.js', 'tldts/dist/index.esm.min.js'], ['jsQR.js', 'jsqr/dist/jsQR.js'], ['Readability.js', '@mozilla/readability/Readability.js']]) put(`web/lib/${name}`, fs.readFileSync(from('node_modules', at)));
const suite = process.env.YGG_SUITE === 'off' ? '' : process.env.YGG_SUITE || from('suite/phone');
if (suite && fs.existsSync(suite)) fs.cpSync(suite, path.join(out, 'web/suite'), { recursive: true });

const list = (name) => gunzipSync(fs.readFileSync(from('resources/filters', name)));
const { rules, scripts } = contentRules(Object.fromEntries(['ads', 'trackers', 'annoyances', 'ai'].map((g) => [g, list(`${g}.txt.gz`).toString()])));
for (const [name, all] of Object.entries(rules)) pack(name, JSON.stringify(all));
pack('scripts', JSON.stringify(scripts));
pack('resources', list('resources.json.gz'));
pack('dangers', list('dangers.bin.gz'));
pack('suffixes', list('suffixes.txt.gz'));
put('filters/lists.json', JSON.stringify({ version: String(Math.floor(Date.now() / 1000)), lists: Object.keys(rules) }));

const { version } = JSON.parse(fs.readFileSync(from('package.json'), 'utf8'));
const [a, b, c] = version.split('.').map(Number);
fs.writeFileSync(from('ios/Build.xcconfig'), `// Written by scripts/ios.mjs\nMARKETING_VERSION = ${version}\nCURRENT_PROJECT_VERSION = ${a * 10_000 + b * 100 + c}\nYGG_NAME = ${process.env.YGG_NAME || 'Yggdrasil'}\nPRODUCT_BUNDLE_IDENTIFIER = ${process.env.YGG_ID || 'world.terratalesmedia.yggdrasil'}\n#include? "Team.xcconfig"\n`);
const size = fs.readdirSync(out, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).reduce((n, e) => n + fs.statSync(path.join(e.parentPath, e.name)).size, 0);
console.log(`ios/site: ${(size / 1e6).toFixed(1)} MB, ${Object.values(rules).reduce((n, r) => n + r.length, 0).toLocaleString('en')} rules${suite && fs.existsSync(suite) ? ', with a suite' : ''}`);
