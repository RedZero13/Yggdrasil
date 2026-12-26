// One translation model at work, in its own thread. Mozilla's Bergamot, the engine behind Firefox's own translations.
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { parentPort, workerData } from 'node:worker_threads';

const dir = path.dirname(createRequire(import.meta.url).resolve('@browsermt/bergamot-translator/worker/translator-worker.js'));
const read = (name) => fs.readFileSync(path.join(dir, name));
const run = (0, eval); // eslint-disable-line no-eval -- // The engine's own files, shipped with the app. They're written for a web page's worker and share one global scope.
globalThis.self = { // What a web worker would have.
  addEventListener() {}, postMessage() {}, location: 'file:///worker.js',
  importScripts: (name) => run(read(name).toString()),
  fetch: async () => new Response(read('bergamot-translator-worker.wasm'), { headers: { 'content-type': 'application/wasm' } }),
};
globalThis.Module = {};

const buffer = (b) => b.buffer.slice(b.byteOffset, b.byteOffset + b.length);
async function start() {
  const engine = run(`${read('translator-worker.js')}\n;worker`);
  await engine.initialize({ cacheSize: 4096 });
  for (const { from, to, files, hash } of workerData.models) {
    const [model, shortlist, ...vocabs] = files.map((f) => gunzipSync(fs.readFileSync(f)));
    if (createHash('sha256').update(model).digest('hex') !== hash) throw new Error('damaged');
    engine.loadTranslationModel({ from, to }, { model: buffer(model), shortlist: buffer(shortlist), vocabs: vocabs.map(buffer) });
  }
  return engine;
}
const ready = start();
ready.then(() => parentPort.postMessage({ ready: true }), (err) => parentPort.postMessage({ failed: err.message }));
const models = workerData.models.map(({ from, to }) => ({ from, to }));
parentPort.on('message', async ({ id, texts }) => {
  try {
    const out = (await ready).translate({ models, texts: texts.map((text) => ({ text, html: true })) });
    parentPort.postMessage({ id, texts: out.map((r) => r.target.text) });
  } catch (err) { parentPort.postMessage({ id, failed: err.message }); }
});
