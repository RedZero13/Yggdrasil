// Televisions without a Chromecast inside (Samsung, LG, Sony and others) play an address they're given over UPnP, known as DLNA.
import { EventEmitter } from 'node:events';

const esc = (s) => String(s).replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);
const clock = (s) => new Date(Math.max(0, s) * 1000).toISOString().slice(11, 19);
const seconds = (t) => { const m = /^(\d+):(\d+):(\d+)/.exec(t ?? ''); return m ? m[1] * 3600 + m[2] * 60 + Number(m[3]) : null; };

export class Renderer extends EventEmitter {
  constructor(device, fetch) { super(); Object.assign(this, { device, fetch, state: {} }); }
  async act(name, more = {}) {
    const { control, service } = this.device;
    const args = Object.entries({ InstanceID: 0, ...more }).map(([k, v]) => `<${k}>${esc(v)}</${k}>`).join('');
    const res = await this.fetch(control, { method: 'POST', headers: { 'content-type': 'text/xml; charset="utf-8"', soapaction: `"${service}#${name}"` }, body: `<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body><u:${name} xmlns:u="${esc(service)}">${args}</u:${name}></s:Body></s:Envelope>` });
    const xml = (await res.text()).slice(0, 100_000);
    if (!res.ok) throw new Error(/<errorDescription>([^<]*)/.exec(xml)?.[1] || `HTTP ${res.status}`);
    return (tag) => new RegExp(`<${tag}>([^<]*)`).exec(xml)?.[1];
  }
  async start({ url, type, title }) {
    const about = `<DIDL-Lite xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/"><item id="0" parentID="-1" restricted="1"><dc:title>${esc(title)}</dc:title><upnp:class>object.item.videoItem</upnp:class><res protocolInfo="http-get:*:${esc(type)}:DLNA.ORG_OP=01;DLNA.ORG_FLAGS=01700000000000000000000000000000">${esc(url)}</res></item></DIDL-Lite>`;
    await this.act('SetAVTransportURI', { CurrentURI: url, CurrentURIMetaData: about });
    await this.play();
    let began = false; let failed = 0; const since = Date.now();
    const look = async () => {
      if (this.closed) return;
      try {
        const now = (await this.act('GetTransportInfo'))('CurrentTransportState');
        const at = await this.act('GetPositionInfo');
        failed = 0;
        if (now === 'PLAYING') began = true;
        if (['STOPPED', 'NO_MEDIA_PRESENT'].includes(now) && (began || Date.now() - since > 15_000)) { this.close(began ? 'FINISHED' : 'ERROR'); return; }
        this.tell({ playing: now === 'PLAYING', buffering: now === 'TRANSITIONING', time: seconds(at('RelTime')) ?? 0, at: Date.now(), duration: seconds(at('TrackDuration')) || undefined });
      } catch { if (++failed > 4) { this.close(); return; } }
      this.timer = setTimeout(look, 2000);
    };
    look();
  }
  tell(patch) { Object.assign(this.state, patch); this.emit('state', this.state); }
  play() { return this.act('Play', { Speed: 1 }); }
  pause() { return this.act('Pause').catch(() => {}); }
  seek(t) { return this.act('Seek', { Unit: 'REL_TIME', Target: clock(t) }).catch(() => {}); }
  async stop() { await this.act('Stop').catch(() => {}); this.close(); }
  close(why) { if (this.closed) return; this.closed = true; clearTimeout(this.timer); this.emit('close', why); }
}
