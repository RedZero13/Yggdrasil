// Compiles filter lists off the main thread; parsing ~150k rules would otherwise freeze the window.
import { parentPort, workerData } from 'node:worker_threads';
import { gunzipSync } from 'node:zlib';
import fs from 'node:fs';
import { FiltersEngine } from '@ghostery/adblocker';

const { files, added, resources, custom, out } = workerData;
const read = (f) => (f.endsWith('.gz') ? gunzipSync(fs.readFileSync(f)) : fs.readFileSync(f)).toString('utf8');

const base = files.map(read);
// An added list often repeats a built-in one. Dropping the repeats keeps the engine from doubling in size.
const seen = new Set(added.length ? base.flatMap((t) => t.split('\n')) : []);
const fresh = added.map((f) => read(f).split(/\r?\n/).filter((l) => l.startsWith('!') || !seen.has(l)).join('\n'));

const engine = FiltersEngine.parse([...base, ...fresh, custom].join('\n'), { enableCompression: true, loadExtendedSelectors: true });
engine.updateResources(read(resources), 'snapshot');
const bytes = engine.serialize();
fs.writeFileSync(`${out}.tmp`, bytes);
fs.renameSync(`${out}.tmp`, out);
parentPort.postMessage(bytes);
