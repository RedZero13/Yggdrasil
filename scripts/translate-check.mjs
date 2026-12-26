// Runs the real engine with Mozilla's real models. Not part of the tests, because it downloads them: node scripts/translate-check.mjs [folder]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Translate } from '../src/main/translate.js';

const dir = process.argv[2] ?? fs.mkdtempSync(path.join(os.tmpdir(), 'ygg-lang-'));
const settings = { get: () => true };
const t = new Translate({ settings }, { store: {}, dir, list: new URL('../resources/languages.json', import.meta.url), languages: ['en'], download: (u) => fetch(u) });
const TEXT = { fr: 'Le <b id="1">chat noir</b> dort &amp; rêve<br id="2">sur la table.', de: 'Die Regierung kündigte am Donnerstag <b id="1">neue Maßnahmen</b> an.', ja: '政府は木曜日、<b id="1">新しい措置</b>を発表した。', hi: 'सरकार ने गुरुवार को नए उपायों की घोषणा की।' };
for (const [from, to] of [['fr', 'en'], ['de', 'en'], ['ja', 'en'], ['hi', 'en'], ['fr', 'de']]) {
  const route = t.route(from, to);
  let at = Date.now();
  await t.fetch(route);
  const got = Date.now() - at;
  at = Date.now();
  const [out] = await t.translate(route, [TEXT[from]]);
  const first = Date.now() - at;
  at = Date.now();
  await t.translate(route, Array.from({ length: 24 }, (_, i) => `${i + 1}. ${TEXT[from]}`));
  console.log(`${from}>${to}  fetched in ${got} ms, first ${first} ms, 24 more ${Date.now() - at} ms, ${Math.round(process.memoryUsage().rss / 1e6)} MB\n  ${out}`);
}
const [file] = t.route('fr', 'en')[0].files;
t.close();
fs.truncateSync(t.at(file), 5000);
await t.translate(t.route('fr', 'en'), ['Bonjour']).then(() => { throw new Error('a damaged model was used'); }, (e) => console.log('damaged file refused:', e.message, 'removed:', !fs.existsSync(t.at(file))));
t.close();
