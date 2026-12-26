// Hands a television what it was told to play. Open only while something plays, to that one device, at an address nobody can guess.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';

export const TYPES = { '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/mp4', '.webm': 'video/webm', '.mkv': 'video/x-matroska', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.flac': 'audio/flac', '.m3u8': 'application/x-mpegURL', '.mpd': 'application/dash+xml' };
export const typeOf = (url) => { try { return TYPES[path.extname(new URL(url).pathname).toLowerCase()] ?? null; } catch { return null; } };
const plain = (a) => String(a ?? '').replace(/^::ffff:/, '');
const LAN = /^(?:127\.|10\.|192\.168\.|169\.254\.|172\.(?:1[6-9]|2\d|3[01])\.|f[cd]|fe80)/i;

/** This computer's address as the television sees it. */
export const facing = (address, port) => new Promise((done, fail) => {
  const s = net.connect({ host: address, port, timeout: 5000 }, () => { const { localAddress } = s; s.destroy(); done(plain(localAddress)); });
  s.on('timeout', () => s.destroy(new Error('timeout')));
  s.on('error', fail);
});

/**
 * @param what { file } a file here, { url, fetch } something fetched the way the page would, or { film(send) → stop } a live picture.
 * @param to the one address that may ask, or null for any on this network.
 */
export async function serve(what, to) {
  const key = randomBytes(24).toString('hex');
  const live = new Set();
  const server = http.createServer(async (req, res) => {
    const from = plain(req.socket.remoteAddress);
    if (!req.url.startsWith(`/${key}`) || (to ? from !== to : !LAN.test(from)) || !['GET', 'HEAD'].includes(req.method)) { res.writeHead(404); res.end(); return; }
    const common = { 'access-control-allow-origin': '*', 'cache-control': 'no-store', 'transferMode.dlna.org': 'Streaming' };
    try {
      if (what.film) {
        res.writeHead(200, { ...common, 'content-type': 'video/webm' });
        if (req.method === 'HEAD') { res.end(); return; }
        for (const end of live) end(); // One picture at a time: a television that asks again starts afresh.
        const stop = await what.film((part) => { if (res.writableLength > 24e6) res.destroy(); else res.write(part); });
        const end = () => { live.delete(end); stop(); res.end(); };
        if (res.destroyed) stop(); else { live.add(end); res.on('close', end); }
      } else if (what.file) {
        const { size } = await fs.promises.stat(what.file);
        const [, a, b] = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '') ?? [];
        const ranged = a !== undefined && (a || b);
        const start = ranged ? (a ? Number(a) : Math.max(0, size - Number(b))) : 0;
        const end = ranged && a && b ? Math.min(Number(b), size - 1) : size - 1;
        if (start > end) { res.writeHead(416, { 'content-range': `bytes */${size}` }); res.end(); return; }
        res.writeHead(ranged ? 206 : 200, { ...common, 'content-type': what.type, 'accept-ranges': 'bytes', 'content-length': end - start + 1, ...(ranged && { 'content-range': `bytes ${start}-${end}/${size}` }) });
        if (req.method === 'HEAD') res.end(); else fs.createReadStream(what.file, { start, end }).on('error', () => res.destroy()).pipe(res);
      } else {
        const stop = new AbortController();
        res.on('close', () => stop.abort());
        const got = await what.fetch(what.url, { headers: req.headers.range ? { range: req.headers.range } : {}, signal: stop.signal });
        const keep = Object.fromEntries(['content-length', 'content-range', 'accept-ranges'].map((h) => [h, got.headers.get(h)]).filter(([, v]) => v));
        res.writeHead(got.status, { ...common, 'content-type': what.type, ...keep });
        if (req.method === 'HEAD' || !got.body) { stop.abort(); res.end(); } else Readable.fromWeb(got.body).on('error', () => res.destroy()).pipe(res);
      }
    } catch (err) { console.warn('Casting:', err.message); if (!res.headersSent) res.writeHead(502); res.end(); }
  });
  await new Promise((done, fail) => { server.on('error', fail); server.listen(0, '0.0.0.0', done); });
  return { at: (host) => `http://${host}:${server.address().port}/${key}${what.ext ?? ''}`, close() { for (const end of live) end(); server.closeAllConnections(); server.close(); } };
}

/** A video by its address: the file itself, or a relay with the page's own cookies. Playlists have to be fetched by the television. */
export function source(url, fetch) {
  const type = typeOf(url);
  if (url.startsWith('file:')) return { file: fileURLToPath(url), type: type ?? 'video/mp4', ext: path.extname(new URL(url).pathname) };
  if (type === TYPES['.m3u8'] || type === TYPES['.mpd']) return { direct: url, type };
  return { url, fetch, type: type ?? 'video/mp4', ext: type ? path.extname(new URL(url).pathname) : '' };
}
