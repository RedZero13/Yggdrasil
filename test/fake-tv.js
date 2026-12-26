// Two televisions: a Chromecast, which answers multicast DNS and speaks Google Cast, and one that speaks UPnP.
import { execFileSync } from 'node:child_process';
import dgram from 'node:dgram';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';
import { pack, unpack } from '../src/main/cast/google.js';

const label = (s) => Buffer.concat([...s.split('.').map((l) => Buffer.concat([Buffer.from([l.length]), Buffer.from(l)])), Buffer.from([0])]);
const record = (name, type, data) => { const h = Buffer.alloc(10); h.writeUInt16BE(type, 0); h.writeUInt16BE(1, 2); h.writeUInt32BE(120, 4); h.writeUInt16BE(data.length, 8); return Buffer.concat([label(name), h, data]); };
export function announce({ port, id = 'abc', name = 'Living Room', ca = '4101' }) {
  const type = '_googlecast._tcp.local';
  const me = `Chromecast-${id}.${type}`;
  const srv = Buffer.alloc(6); srv.writeUInt16BE(port, 4);
  const text = Buffer.concat([`id=${id}`, `fn=${name}`, 'md=Chromecast Ultra', `ca=${ca}`].map((t) => Buffer.concat([Buffer.from([Buffer.byteLength(t)]), Buffer.from(t)])));
  const head = Buffer.from([0, 1, 0x84, 0, 0, 0, 0, 1, 0, 0, 0, 2]);
  return Buffer.concat([head, record(type, 12, Buffer.concat([Buffer.from([17 + id.length - 6]), Buffer.from(`Chromecast-${id}`), Buffer.from([0xC0, 12])])), record(me, 33, Buffer.concat([srv, label('tv.local')])), record(me, 16, text)]);
}
const get = (url, ms) => new Promise((done) => { // What a television does with an address: fetches it, for a while.
  const parts = [];
  const req = http.get(url, (res) => { res.on('data', (d) => parts.push(d)); const end = () => done({ status: res.statusCode, type: res.headers['content-type'], body: Buffer.concat(parts) }); res.on('close', end); setTimeout(() => req.destroy(), ms); });
  req.on('error', () => done({ status: 0, body: Buffer.concat(parts) }));
});

export async function tvs() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', `${dir}/k`, '-out', `${dir}/c`, '-days', '2', '-subj', '/CN=tv'], { stdio: 'ignore' });
  const cast = { said: [], played: [], load: null };
  const upnp = { said: [], played: [], state: 'STOPPED' };
  const sockets = new Set();
  const server = tls.createServer({ key: fs.readFileSync(`${dir}/k`), cert: fs.readFileSync(`${dir}/c`) }, (s) => {
    sockets.add(s); s.on('close', () => sockets.delete(s)); s.on('error', () => {});
    let held = Buffer.alloc(0);
    let running = false;
    const media = { mediaSessionId: 7, playerState: 'PLAYING', currentTime: 0, media: { duration: 90 } };
    const status = () => ({ type: 'RECEIVER_STATUS', status: { volume: { level: cast.volume ?? 0.5, muted: false }, applications: running ? [{ appId: 'CC1AD845', sessionId: 's1', transportId: 't1' }] : [] } });
    const reply = (ns, from, data) => s.write(pack({ from, to: 'yggdrasil-0', ns: `urn:x-cast:com.google.cast.${ns}`, data: JSON.stringify(data) }));
    s.on('data', (d) => {
      held = Buffer.concat([held, d]);
      while (held.length >= 4 && held.length >= 4 + held.readUInt32BE(0)) {
        const n = held.readUInt32BE(0);
        const { data } = unpack(held.subarray(4, 4 + n));
        held = held.subarray(4 + n);
        const m = JSON.parse(data);
        cast.said.push(m.type);
        const { requestId } = m;
        if (m.type === 'PING') reply('tp.heartbeat', 'receiver-0', { type: 'PONG' });
        if (m.type === 'LAUNCH') { running = true; reply('receiver', 'receiver-0', { requestId, ...status() }); }
        if (m.type === 'GET_STATUS') reply('receiver', 'receiver-0', { requestId, ...status() });
        if (m.type === 'SET_VOLUME') { cast.volume = m.volume.level; reply('receiver', 'receiver-0', { requestId, ...status() }); }
        if (m.type === 'STOP') { running = false; reply('receiver', 'receiver-0', { requestId, ...status() }); }
        if (m.type === 'LOAD') { cast.load = m; get(m.media.contentId, 2500).then((r) => cast.played.push(r)); }
        if (['LOAD', 'PLAY', 'PAUSE', 'SEEK'].includes(m.type)) {
          if (m.type === 'PAUSE') media.playerState = 'PAUSED'; else media.playerState = 'PLAYING';
          if (m.currentTime !== undefined) media.currentTime = m.currentTime;
          reply('media', 't1', { type: 'MEDIA_STATUS', requestId, status: [media] });
        }
      }
    });
  });
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  const web = http.createServer(async (req, res) => {
    if (req.method === 'GET') { res.end('<root><device><friendlyName>Bedroom &amp; bath</friendlyName><modelName>TV9</modelName><UDN>uuid:9</UDN><serviceList><service><serviceType>urn:schemas-upnp-org:service:RenderingControl:1</serviceType><controlURL>/no</controlURL></service><service><serviceType>urn:schemas-upnp-org:service:AVTransport:1</serviceType><controlURL>/control</controlURL></service></serviceList></device></root>'); return; }
    let body = ''; for await (const d of req) body += d;
    const act = /#(\w+)/.exec(req.headers.soapaction)[1];
    upnp.said.push(act);
    if (act === 'SetAVTransportURI') { upnp.uri = /<CurrentURI>([^<]*)/.exec(body)[1].replaceAll('&#38;', '&'); get(upnp.uri, 800).then((r) => upnp.played.push(r)); }
    if (act === 'Play') upnp.state = 'PLAYING';
    if (act === 'Pause') upnp.state = 'PAUSED_PLAYBACK';
    if (act === 'Stop') upnp.state = 'STOPPED';
    res.end(`<s:Body><CurrentTransportState>${upnp.state}</CurrentTransportState><RelTime>0:00:12</RelTime><TrackDuration>0:01:30</TrackDuration></s:Body>`);
  });
  await new Promise((r) => { web.listen(0, '127.0.0.1', r); });
  const answer = async (message) => { const s = dgram.createSocket('udp4'); s.on('message', (_m, from) => { for (const m of [message()].flat()) s.send(m, from.port, from.address); }); await new Promise((r) => { s.bind(0, '127.0.0.1', r); }); return s; };
  const mdns = await answer(() => [Buffer.from('nonsense'), announce({ port: 1, id: 'spk', name: 'Only sound', ca: '4' }), announce({ port: server.address().port })]);
  const ssdp = await answer(() => [Buffer.from(`HTTP/1.1 200 OK\r\nLOCATION: http://10.1.1.1/elsewhere.xml\r\n\r\n`), Buffer.from(`HTTP/1.1 200 OK\r\nLOCATION: http://127.0.0.1:${web.address().port}/d.xml\r\n\r\n`)]);
  return { cast, upnp, where: { mdns: { address: '127.0.0.1', port: mdns.address().port }, ssdp: { address: '127.0.0.1', port: ssdp.address().port } }, close() { mdns.close(); ssdp.close(); for (const s of sockets) s.destroy(); server.close(); web.closeAllConnections(); web.close(); fs.rmSync(dir, { recursive: true }); } };
}
