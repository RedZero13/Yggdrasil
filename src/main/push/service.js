// The line to the push service: one connection for all sites, open only while there is a site to hear from. Mozilla's protocol,
// the one Firefox uses. The service sees that messages come and how large they are, not what they say.
import { EventEmitter } from 'node:events';

const PING = 5 * 60_000;

/** Emits 'message' { channelID, version, data, headers }, 'lost' when every address has stopped working. */
export class Service extends EventEmitter {
  constructor({ open, memory, save }) { super(); Object.assign(this, { open, memory, save, asked: new Map(), tries: 0 }); }

  /** The line, once it's up. */
  up() {
    if (this.ready) return this.ready;
    clearTimeout(this.again);
    this.wanted = true;
    this.ready = new Promise((done, fail) => {
      let ws;
      try { ws = this.open(this.memory.server); } catch (err) { this.ready = null; fail(err); return; }
      this.ws = ws;
      const slow = setTimeout(() => ws.close(), 20_000);
      const down = () => {
        clearTimeout(slow);
        clearInterval(this.beat);
        if (this.ws !== ws) return;
        this.ws = this.ready = null;
        for (const q of this.asked.values()) q.fail(new Error('offline'));
        this.asked.clear();
        fail(new Error('offline'));
        if (this.wanted) { this.again = setTimeout(() => this.up().catch(() => {}), Math.min(30 * 60_000, 5000 * 2 ** this.tries++) * (0.8 + Math.random() * 0.4)); this.again.unref?.(); }
      };
      ws.onopen = () => ws.send(JSON.stringify({ messageType: 'hello', use_webpush: true, broadcasts: {}, ...(this.memory.uaid && { uaid: this.memory.uaid }) }));
      ws.onclose = ws.onerror = down;
      ws.onmessage = ({ data }) => {
        let m;
        try { m = JSON.parse(data); } catch { return; }
        this.heard = Date.now();
        if (m.messageType === 'hello') {
          if (m.status !== 200) { ws.close(); return; }
          clearTimeout(slow);
          this.tries = 0;
          const { uaid } = this.memory;
          if (m.uaid && m.uaid !== uaid) { this.memory.uaid = m.uaid; this.save(); if (uaid) this.emit('lost'); }
          this.beat = setInterval(() => { if (Date.now() - this.heard > PING * 2.5) ws.close(); else ws.send('{}'); }, PING);
          this.beat.unref?.();
          done(this);
        }
        if (m.messageType === 'register') { const q = this.asked.get(m.channelID); this.asked.delete(m.channelID); if (m.status === 200) q?.done(m.pushEndpoint); else q?.fail(new Error(`register ${m.status}`)); }
        if (m.messageType === 'notification') { this.say({ messageType: 'ack', updates: [{ channelID: m.channelID, version: m.version, code: 100 }] }); this.emit('message', m); }
      };
    });
    this.ready.catch(() => {});
    return this.ready;
  }
  say(m) { if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(m)); }
  async register(channelID, key) {
    await this.up();
    return new Promise((done, fail) => {
      const timer = setTimeout(() => { this.asked.delete(channelID); fail(new Error('timeout')); }, 15_000);
      this.asked.set(channelID, { done: (x) => { clearTimeout(timer); done(x); }, fail: (x) => { clearTimeout(timer); fail(x); } });
      this.say({ messageType: 'register', channelID, ...(key && { key }) });
    });
  }
  unregister(channelID) { this.say({ messageType: 'unregister', channelID, code: 200 }); }
  /** Looks at once after the computer wakes up. */
  wake() { if (this.wanted) { this.tries = 0; if (this.ws) this.ws.close(); else { clearTimeout(this.again); this.up().catch(() => {}); } } }
  down() { this.wanted = false; clearTimeout(this.again); this.ws?.close(); }
}
