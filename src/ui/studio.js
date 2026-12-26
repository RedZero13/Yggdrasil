// Out of sight. Listens to a tab or the microphone for captions and dictation, and films a tab for a television.
const { helper } = window;
const running = new Map(); // id → stop
const waiting = new Map(); // id → start

const quiet = (stream) => () => { for (const t of stream.getTracks()) t.stop(); };

async function listen(id, source) {
  const stream = source === 'mic'
    ? await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
    : await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 1, width: 64, height: 64 }, audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, suppressLocalAudioPlayback: false } });
  const [sound] = stream.getAudioTracks();
  if (!sound) { quiet(stream)(); throw new Error('silent'); }
  const ctx = new AudioContext({ sampleRate: 16000 });
  await ctx.audioWorklet.addModule('listener.js');
  const node = new AudioWorkletNode(ctx, 'listener', { numberOfInputs: 1, numberOfOutputs: 0, channelCount: 1, channelCountMode: 'explicit' });
  node.port.onmessage = ({ data }) => helper.send('sound', { id, data });
  ctx.createMediaStreamSource(new MediaStream([sound])).connect(node);
  sound.onended = () => { stop(id); helper.send('over', { id }); };
  running.set(id, () => { quiet(stream)(); ctx.close(); });
}

/** macOS asks whether the computer's sound may be taken, and gives nothing until that's answered. */
const PATIENCE = 15_000;
async function picture(what) {
  const asked = navigator.mediaDevices.getDisplayMedia(what);
  let timer;
  const late = new Promise((_, no) => { timer = setTimeout(() => { asked.then((s) => quiet(s)(), () => {}); no(new Error('slow')); }, PATIENCE); });
  try { return await Promise.race([asked, late]); } finally { clearTimeout(timer); }
}

async function film(id, { width, height, rate, bits, wait }) {
  const from = await picture({ video: { frameRate: { max: rate }, width: { max: width }, height: { max: height } }, audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
  // A television gives up on a film without a sound track, and the recorder waits for ever for a track that sends nothing,
  // as a computer's does while it's quiet. So whatever sound there is goes over a steady silence.
  const ctx = new AudioContext();
  const out = ctx.createMediaStreamDestination();
  const hush = new ConstantSourceNode(ctx, { offset: 0 });
  hush.connect(out);
  hush.start();
  if (from.getAudioTracks().length) ctx.createMediaStreamSource(new MediaStream(from.getAudioTracks())).connect(out);
  const stream = new MediaStream([...from.getVideoTracks(), ...out.stream.getAudioTracks()]);
  const recorder = new MediaRecorder(stream, { mimeType: 'video/webm;codecs=vp8,opus', videoBitsPerSecond: bits, audioBitsPerSecond: 160_000, videoKeyFrameIntervalDuration: 2000 });
  let turn = Promise.resolve(); // Chunks stay in order.
  recorder.ondataavailable = (e) => { if (e.data.size) turn = turn.then(async () => helper.send('film', { id, data: await e.data.arrayBuffer() })); };
  const end = () => { stop(id); helper.send('over', { id }); };
  recorder.onerror = end;
  from.getVideoTracks()[0].onended = end;
  running.set(id, () => { if (recorder.state !== 'inactive') recorder.stop(); quiet(from)(); ctx.close(); });
  if (wait) waiting.set(id, () => recorder.start(250)); else recorder.start(250);
}

function stop(id) { const end = running.get(id); running.delete(id); waiting.delete(id); end?.(); }

window.studio = {
  listen: (id, source) => listen(id, source).then(() => true, (err) => { stop(id); return err.name === 'NotAllowedError' ? 'refused' : err.name === 'NotFoundError' ? 'none' : String(err.message); }),
  film: (id, look) => film(id, look).then(() => true, (err) => { stop(id); return String(err.message); }),
};
helper.on((m) => { if (m.stop) stop(m.stop); if (m.begin) { waiting.get(m.begin)?.(); waiting.delete(m.begin); } });
helper.send('ready');
