import { h } from '/ui/dom.js';
import { sheet } from './sheet.js';

/** Looks for a sync code through the camera. Pictures are read here and never kept or sent. */
export async function scan(then) {
  const video = h('video', { muted: true, playsinline: true, 'aria-label': 'What the camera sees' });
  const said = h('p.help', { role: 'status' }, 'Point your phone at the code on your computer.');
  let stream = null; let open = true;
  const s = sheet('Scan code', (body) => body.replaceChildren(h('div.lens', video), said), { full: true, onclose() { open = false; stream?.getTracks().forEach((t) => t.stop()); } });
  if (!globalThis.jsQR) await new Promise((yes, no) => { const el = h('script', { src: '/lib/jsQR.js' }); el.onload = yes; el.onerror = no; document.head.append(el); });
  try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 } } }); } catch { said.textContent = 'The camera isn’t available. Allow it in your phone’s settings, or type the code instead.'; return; }
  if (!open) { stream.getTracks().forEach((t) => t.stop()); return; }
  video.muted = true; video.srcObject = stream;
  await video.play();
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const look = () => {
    if (!open) return;
    const { videoWidth: w, videoHeight: t } = video;
    if (w) {
      const scale = Math.min(1, 900 / Math.max(w, t));
      canvas.width = w * scale; canvas.height = t * scale;
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const hit = globalThis.jsQR(ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height);
      if (hit?.data.startsWith('yggsync:')) { navigator.vibrate?.(40); s.close(); then(hit.data); return; }
      if (hit?.data) said.textContent = 'That’s another kind of code. Look for the one in Yggdrasil’s Settings, under Sync.';
    }
    setTimeout(look, 180);
  };
  look();
}
