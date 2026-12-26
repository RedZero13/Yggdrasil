// Speech to text, in its own thread. Next-generation Kaldi (sherpa-onnx) with models kept on this computer; no sound leaves it.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { parentPort, workerData } from 'node:worker_threads';

const RATE = 16000;
const post = (m) => parentPort.postMessage(m);

/** Takes the files that are wanted out of a .tar.bz2. Names inside are only ever compared, never used as paths. */
async function unpack({ archive, dir, files }) {
  const { default: bunzip } = await import('unbzip2-stream');
  let held = Buffer.alloc(0);
  let left = 0; // of the file being read
  let skip = 0; // padding after it
  let out = null;
  const done = new Set();
  const eat = (chunk) => {
    let b = held.length ? Buffer.concat([held, chunk]) : chunk;
    for (;;) {
      if (left) {
        const part = b.subarray(0, left);
        if (out) fs.writeSync(out, part);
        left -= part.length;
        b = b.subarray(part.length);
        if (left) break;
        if (out) { fs.closeSync(out); out = null; }
      }
      if (skip) { const n = Math.min(skip, b.length); skip -= n; b = b.subarray(n); if (skip) break; }
      if (b.length < 512) break;
      const name = path.posix.basename(b.subarray(0, 100).toString('latin1').replace(/\0.*$/s, ''));
      const type = b[156];
      const size = parseInt(b.subarray(124, 136).toString('latin1').replace(/\0.*$/s, '').trim() || '0', 8);
      if (!Number.isSafeInteger(size) || size < 0) throw new Error('damaged');
      b = b.subarray(512);
      left = size;
      skip = (512 - (size % 512)) % 512;
      if ((type === 48 || type === 0) && size && files.includes(name) && !done.has(name)) { out = fs.openSync(path.join(dir, name), 'w'); done.add(name); }
    }
    held = Buffer.from(b);
  };
  const plain = fs.createReadStream(archive).pipe(bunzip());
  await new Promise((resolve, reject) => { plain.on('data', (d) => { try { eat(d); } catch (err) { reject(err); } }); plain.on('end', resolve); plain.on('error', reject); });
  if (done.size !== files.length || left) throw new Error('damaged');
}

function listen({ kind, dir, lang, vad }) {
  const sherpa = createRequire(import.meta.url)('sherpa-onnx');
  const at = (f) => path.join(dir, f);
  const model = kind === 'canary' ? { encoder: at('encoder.int8.onnx'), decoder: at('decoder.int8.onnx'), srcLang: lang, tgtLang: lang, usePnc: 1 } : { model: at('model.int8.onnx') };
  const reader = sherpa.createOfflineRecognizer({ featConfig: { sampleRate: RATE, featureDim: 80 }, modelConfig: { [kind]: model, tokens: at('tokens.txt'), numThreads: 1, provider: 'cpu', debug: 0 } });
  const read = (samples) => {
    const s = reader.createStream();
    s.acceptWaveform(RATE, samples);
    reader.decode(s);
    const { text } = reader.getResult(s);
    s.free();
    return text.trim();
  };
  const heard = new Map(); // id → what one listener has said so far
  const open = (id) => heard.set(id, {
    vad: sherpa.createVad({ sileroVad: { model: vad, threshold: 0.45, minSilenceDuration: 0.45, minSpeechDuration: 0.2, maxSpeechDuration: 12, windowSize: 512 }, sampleRate: RATE, numThreads: 1, provider: 'cpu', debug: 0, bufferSizeInSeconds: 40 }),
    rest: new Float32Array(0), now: [], count: 0, next: 0, last: '',
  });
  const finals = (id, h) => {
    while (!h.vad.isEmpty()) {
      const { samples } = h.vad.front();
      h.vad.pop();
      const text = read(samples);
      if (text) post({ id, text, final: true }); else if (h.last) post({ id, text: '', final: false });
      h.now = []; h.count = 0; h.next = 0; h.last = '';
    }
  };
  const take = (id, h, data, late) => {
    const all = new Float32Array(h.rest.length + data.length);
    all.set(h.rest); all.set(data, h.rest.length);
    let i = 0;
    for (; i + 512 <= all.length; i += 512) {
      const part = all.slice(i, i + 512);
      h.vad.acceptWaveform(part);
      h.now.push(part);
      h.count += 512;
      if (!h.vad.isDetected()) while (h.count > RATE * 0.4) h.count -= h.now.shift().length; // A little from before the first word
    }
    h.rest = all.slice(i);
    finals(id, h);
    // What's being said right now, read again as it grows. Slower computers do this less often, and not at all when they fall behind.
    if (!h.vad.isDetected() || late || h.count < RATE * 0.6 || Date.now() < h.next) return;
    const began = Date.now();
    const joined = new Float32Array(h.count);
    let n = 0;
    for (const p of h.now) { joined.set(p, n); n += p.length; }
    const text = read(joined);
    h.next = Date.now() + Math.max(350, (Date.now() - began) * 2.5);
    if (text && text !== h.last) { h.last = text; post({ id, text, final: false }); }
  };
  parentPort.on('message', (m) => {
    try {
      if (m.open) open(m.open);
      const h = heard.get(m.id);
      if (m.data && h) take(m.id, h, m.data, Date.now() - m.at > 900);
      if (m.close && heard.has(m.close)) { const x = heard.get(m.close); x.vad.flush(); finals(m.close, x); x.vad.free(); heard.delete(m.close); post({ id: m.close, ended: true }); }
    } catch (err) { post({ failed: err.message }); }
  });
  post({ ready: true });
}

if (workerData.unpack) unpack(workerData.unpack).then(() => post({ done: true }), (err) => post({ failed: err.message }));
else try { listen(workerData); } catch (err) { post({ failed: err.message }); }
