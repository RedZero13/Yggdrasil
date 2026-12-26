// Google Cast, as a sender: messages in protocol buffers over TLS, to the player every Chromecast has built in.
import { EventEmitter } from 'node:events';
import tls from 'node:tls';

const PLAYER = 'CC1AD845'; // Default Media Receiver
const NS = 'urn:x-cast:com.google.cast.';
const ME = 'yggdrasil-0';

const varint = (n) => { const out = []; do { out.push((n & 127) | (n > 127 ? 128 : 0)); n = Math.floor(n / 128); } while (n); return Buffer.from(out); };
export function pack({ from, to, ns, data }) {
  const field = (i, s) => { const b = Buffer.from(s); return Buffer.concat([Buffer.from([(i << 3) | 2]), varint(b.length), b]); };
  const body = Buffer.concat([Buffer.from([8, 0]), field(2, from), field(3, to), field(4, ns), Buffer.from([40, 0]), field(6, data)]);
  const size = Buffer.alloc(4);
  size.writeUInt32BE(body.length);
  return Buffer.concat([size, body]);
}
export function unpack(b) {
  const out = {};
  let at = 0;
  const number = () => { let n = 0; let m = 1; for (;;) { if (at >= b.length) throw new RangeError('short'); const x = b[at++]; n += (x & 127) * m; if (x < 128) return n; m *= 128; } };
  while (at < b.length) {
    const key = number();
    const v = (key & 7) === 0 ? number() : null;
    if (v !== null) continue;
    if ((key & 7) !== 2) throw new RangeError('unknown');
    const n = number();
    const name = { 2: 'from', 3: 'to', 4: 'ns', 6: 'data' }[key >> 3];
    if (name) out[name] = b.toString('utf8', at, at + n);
    at += n;
  }
  return out;
}

/** Emits 'state' { playing, buffering, ended, time, duration, volume, muted } and 'close'. */
export class Chromecast extends EventEmitter {
  constructor(device) { super(); this.device = device; this.asked = new Map(); this.last = 0; this.state = {}; }

  async start({ url, type, title, live, time = 0 }) {
    // A Chromecast signs its own certificate, so this proves nothing about who it is. The address is the one that answered on this network.
    this.socket = tls.connect({ host: this.device.address, port: this.device.port, rejectUnauthorized: false, timeout: 8000 });
    let held = Buffer.alloc(0);
    this.socket.on('data', (d) => {
      held = Buffer.concat([held, d]);
      while (held.length >= 4) {
        const n = held.readUInt32BE(0);
        if (n > 1e6) { this.close(); return; }
        if (held.length < 4 + n) return;
        try { this.hear(unpack(held.subarray(4, 4 + n))); } catch { /* Not something we know. */ }
        held = held.subarray(4 + n);
      }
    });
    this.socket.on('close', () => this.close());
    await new Promise((done, fail) => { this.socket.once('secureConnect', done); this.socket.once('error', fail); this.socket.once('timeout', () => fail(new Error('timeout'))); });
    this.socket.on('error', () => this.close());
    this.socket.setTimeout(20_000, () => this.close()); // It answers a ping every five seconds, or it's gone.
    this.say('receiver-0', 'tp.connection', { type: 'CONNECT' });
    this.beat = setInterval(() => this.say('receiver-0', 'tp.heartbeat', { type: 'PING' }), 5000);
    let status = (await this.ask('receiver-0', 'receiver', { type: 'LAUNCH', appId: PLAYER })).status;
    for (let i = 0; i < 20 && !this.app(status); i++) { await new Promise((r) => { setTimeout(r, 300); }); status = (await this.ask('receiver-0', 'receiver', { type: 'GET_STATUS' })).status; }
    const app = this.app(status);
    if (!app) throw new Error('no player');
    Object.assign(this, { room: app.transportId, session: app.sessionId });
    this.say(this.room, 'tp.connection', { type: 'CONNECT' });
    const said = await this.ask(this.room, 'media', { type: 'LOAD', autoplay: true, currentTime: live ? 0 : time, media: { contentId: url, contentUrl: url, contentType: type, streamType: live ? 'LIVE' : 'BUFFERED', metadata: { metadataType: 0, title } } }, 30_000);
    if (said.type !== 'MEDIA_STATUS') throw new Error('unplayable');
  }
  app(status) { return status?.applications?.find((a) => a.appId === PLAYER); }
  say(to, ns, data) { if (this.socket?.writable) this.socket.write(pack({ from: ME, to, ns: NS + ns, data: JSON.stringify(data) })); }
  ask(to, ns, data, ms = 10_000) {
    const requestId = ++this.last;
    return new Promise((done, fail) => {
      const timer = setTimeout(() => { this.asked.delete(requestId); fail(new Error('timeout')); }, ms);
      this.asked.set(requestId, { done: (m) => { clearTimeout(timer); done(m); }, fail: (e) => { clearTimeout(timer); fail(e); } });
      this.say(to, ns, { ...data, requestId });
    });
  }
  hear({ ns, data, from }) {
    const m = JSON.parse(data);
    if (m.type === 'PING') { this.say(from, 'tp.heartbeat', { type: 'PONG' }); return; }
    if (m.type === 'CLOSE' && from === this.room) { this.close(); return; }
    if (m.type === 'RECEIVER_STATUS') {
      const { volume } = m.status ?? {};
      if (volume) this.tell({ volume: volume.level, muted: !!volume.muted });
      if (this.session && !m.status?.applications?.some((a) => a.sessionId === this.session)) { this.close(); return; } // Someone else took over the television.
    }
    if (m.type === 'MEDIA_STATUS' && ns === `${NS}media`) {
      const s = m.status?.[0];
      if (s) {
        this.media = s.mediaSessionId;
        this.tell({ playing: s.playerState === 'PLAYING', buffering: s.playerState === 'BUFFERING' || s.playerState === 'LOADING', time: s.currentTime ?? 0, at: Date.now(), ...(Number.isFinite(s.media?.duration) && { duration: s.media.duration }) });
        if (s.playerState === 'IDLE' && s.idleReason) { this.why = s.idleReason; this.close(); }
      }
    }
    const q = this.asked.get(m.requestId);
    if (q) { this.asked.delete(m.requestId); q.done(m); }
  }
  tell(patch) { Object.assign(this.state, patch); this.emit('state', this.state); }
  do(type, more = {}) { return this.ask(this.room, 'media', { type, mediaSessionId: this.media, ...more }).catch(() => {}); }
  play() { return this.do('PLAY'); }
  pause() { return this.do('PAUSE'); }
  seek(currentTime) { return this.do('SEEK', { currentTime }); }
  volume(level) { return this.ask('receiver-0', 'receiver', { type: 'SET_VOLUME', volume: { level } }).catch(() => {}); }
  async stop() { if (this.session) await this.ask('receiver-0', 'receiver', { type: 'STOP', sessionId: this.session }, 1500).catch(() => {}); this.close(); }
  close() {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.beat);
    this.socket?.destroy();
    for (const q of this.asked.values()) q.fail(new Error('closed'));
    this.asked.clear();
    this.emit('close', this.why);
  }
}
