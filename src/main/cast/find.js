// Finds televisions on this network: Chromecasts by multicast DNS, and others by UPnP. It only looks while the list is open.
import dgram from 'node:dgram';
import os from 'node:os';

export const CAST = '_googlecast._tcp.local';
const clean = (s) => String(s ?? '').replace(/[\p{Cc}\p{Cf}]/gu, '').trim().slice(0, 80);
const mine = () => Object.values(os.networkInterfaces()).flat().filter((a) => a.family === 'IPv4' && !a.internal).map((a) => a.address);

export function question(name) {
  const labels = name.split('.').map((l) => Buffer.concat([Buffer.from([l.length]), Buffer.from(l)]));
  return Buffer.concat([Buffer.from([0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0]), ...labels, Buffer.from([0, 0, 12, 0x80, 1])]); // PTR, and answer to me alone.
}

/** Reads a DNS answer. Everything in it came from the network, so nothing is trusted to be where it says. */
export function answers(b) {
  const nameAt = (at) => {
    const parts = [];
    let end = null;
    for (let jumps = 0; ;) {
      const n = b[at];
      if (n === undefined) throw new RangeError('short');
      if (!n) { end ??= at + 1; break; }
      if ((n & 0xC0) === 0xC0) { end ??= at + 2; at = ((n & 0x3F) << 8) | b[at + 1]; if (++jumps > 20) throw new RangeError('loop'); } else {
        if (at + 1 + n > b.length || parts.length > 40) throw new RangeError('long');
        parts.push(b.toString('utf8', at + 1, at + 1 + n));
        at += 1 + n;
      }
    }
    return { name: parts.join('.'), end };
  };
  let at = 12;
  for (let i = b.readUInt16BE(4); i > 0; i--) at = nameAt(at).end + 4;
  const out = [];
  for (let i = b.readUInt16BE(6) + b.readUInt16BE(8) + b.readUInt16BE(10); i > 0; i--) {
    const { name, end } = nameAt(at);
    const type = b.readUInt16BE(end);
    const size = b.readUInt16BE(end + 8);
    const from = end + 10;
    at = from + size;
    if (at > b.length) throw new RangeError('short');
    if (type === 12) out.push({ type: 'PTR', name, to: nameAt(from).name });
    if (type === 33) out.push({ type: 'SRV', name, port: b.readUInt16BE(from + 4), to: nameAt(from + 6).name });
    if (type === 16) {
      const text = {};
      for (let p = from; p < at;) { const n = b[p]; const [, k, v] = /^([^=]*)=?(.*)$/s.exec(b.toString('utf8', p + 1, Math.min(at, p + 1 + n))); text[k] = v; p += 1 + n; }
      out.push({ type: 'TXT', name, text });
    }
  }
  return out;
}

/** The Chromecast an answer describes. Its address is where the answer came from, not what it says. */
export function chromecast(message, address) {
  const list = answers(message);
  const srv = list.find((x) => x.type === 'SRV' && x.name.endsWith(CAST));
  if (!srv) return null;
  const text = list.find((x) => x.type === 'TXT' && x.name === srv.name)?.text ?? {};
  if (text.ca && !(Number(text.ca) & 1)) return null; // Only speakers.
  return { id: `cast:${clean(text.id) || address}`, kind: 'cast', name: clean(text.fn) || 'Chromecast', about: clean(text.md), address, port: srv.port };
}

const tag = (xml, name) => new RegExp(`<(?:\\w+:)?${name}>([^<]*)</`, 'i').exec(xml)?.[1]?.replace(/&(amp|lt|gt|quot|apos);/g, (_, x) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" })[x]).trim();
/** The renderer a UPnP description is about, if it can be told what to play. */
export function renderer(xml, location) {
  const part = xml.split(/<(?:\w+:)?service>/i).slice(1).find((s) => /AVTransport:\d/.test(tag(s, 'serviceType') ?? ''));
  if (!part) return null;
  const control = new URL(tag(part, 'controlURL') ?? '', tag(xml, 'URLBase') || location);
  if (control.hostname !== new URL(location).hostname || control.protocol !== 'http:') return null; // It speaks only for itself.
  return { id: `dlna:${clean(tag(xml, 'UDN')) || location}`, kind: 'dlna', name: clean(tag(xml, 'friendlyName')) || 'TV', about: clean(tag(xml, 'modelName')), address: control.hostname, control: control.href, service: tag(part, 'serviceType') };
}

/** Calls `found(device)` for each one, until the returned function is called. */
export function look(found, { fetch, mdns = { address: '224.0.0.251', port: 5353 }, ssdp = { address: '239.255.255.250', port: 1900 } }) {
  const seen = new Set();
  const sockets = [];
  let over = false;
  const listen = (address, handle, send) => {
    const s = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    sockets.push(s);
    s.on('error', () => { try { s.close(); } catch {} });
    s.on('message', (m, from) => { try { handle(m, from); } catch { /* Not for us, or nonsense. */ } });
    s.bind(0, address, () => { const again = () => { if (!over) try { send(s); } catch {} }; again(); s.timer = setInterval(again, 2500); });
  };
  const ask = question(CAST);
  const search = Buffer.from('M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: "ssdp:discover"\r\nMX: 1\r\nST: urn:schemas-upnp-org:service:AVTransport:1\r\n\r\n');
  for (const address of mine().length ? mine() : ['127.0.0.1']) {
    listen(address, (m, from) => { const d = chromecast(m, from.address); if (d && !over) found(d); }, (s) => s.send(ask, mdns.port, mdns.address));
    listen(address, async (m, from) => {
      const location = /^location:\s*(\S+)/im.exec(m.toString('latin1'))?.[1];
      if (!location || seen.has(location) || seen.size > 60) return;
      const url = new URL(location);
      if (url.protocol !== 'http:' || url.hostname !== from.address) return;
      seen.add(location);
      const res = await fetch(location).catch(() => null);
      const xml = res?.ok ? (await res.text()).slice(0, 200_000) : '';
      const d = xml && renderer(xml, location);
      if (d && !over) found(d);
    }, (s) => s.send(search, ssdp.port, ssdp.address));
  }
  return () => { over = true; for (const s of sockets) { clearInterval(s.timer); try { s.close(); } catch {} } };
}
