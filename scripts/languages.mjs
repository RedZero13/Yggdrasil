// Refreshes the list of translation models. The models themselves are fetched when someone first translates from a language.
import { writeFile } from 'node:fs/promises';

const ROOT = 'https://storage.googleapis.com/moz-fx-translations-data--303e-prod-translations-data/db/models.json';
const { baseUrl, models } = await (await fetch(ROOT)).json();
const ORDER = ['Release Desktop', 'Release'];
const code = (c) => ({ zh_hant: 'zh-Hant', no: 'nb' })[c] ?? c;
const pairs = {};
await Promise.all(Object.entries(models).map(async ([name, list]) => {
  const best = ORDER.map((s) => list.find((m) => m.releaseStatus === s)).find(Boolean);
  if (!best) return;
  const [from, to] = name.split('-').map(code);
  const { model, lexicalShortlist: lex, vocab, srcVocab, trgVocab } = best.files;
  const files = [model, lex, ...(vocab ? [vocab] : [srcVocab, trgVocab])].map((f) => f.path);
  const sizes = await Promise.all(files.map(async (f) => Number((await fetch(`${baseUrl}/${f}`, { method: 'HEAD' })).headers.get('content-length'))));
  if (sizes.some((s) => !s)) throw new Error(`${name} is incomplete`);
  pairs[`${from}>${to}`] = { files, hash: model.uncompressedHash, bytes: sizes.reduce((a, b) => a + b, 0) };
}));
await writeFile(new URL('../resources/languages.json', import.meta.url), `${JSON.stringify({ base: baseUrl, pairs: Object.fromEntries(Object.entries(pairs).sort()) }, null, 1)}\n`);
console.log(`${Object.keys(pairs).length} pairs`);
