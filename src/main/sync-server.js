// Keeps sealed sync files for a person's devices. Used by the browser, for devices on the same network, and by
// server/sync.mjs, for anyone who'd rather run it on a machine of their own. It can't open what it keeps.
import { createHash, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const MOST = 32e6;
const sha = (s) => createHash('sha256').update(s).digest('hex');

export function keeper(dir, { most = 50, only = null } = {}) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = (id) => path.join(dir, `${id}.sync`);
  const tries = new Map(); // address → wrong guesses this minute

  return async (req, res) => {
    const say = (code, body = '', headers = {}) => { res.writeHead(code, { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers }); res.end(body); };
    const from = req.socket.remoteAddress;
    if ((tries.get(from) ?? 0) > 30) return say(429);
    const wrong = (code) => { if (!tries.size) setTimeout(() => tries.clear(), 60_000).unref(); tries.set(from, (tries.get(from) ?? 0) + 1); return say(code); };

    const id = /^\/(?:sync\/)?([0-9a-f]{32})$/.exec(req.url)?.[1];
    const token = /^Bearer ([0-9a-f]{64})$/.exec(req.headers.authorization ?? '')?.[1];
    if (req.headers.origin) return say(403); // Web pages have no business here.
    if (!id || (only && only() !== id)) return wrong(404);
    if (!token) return wrong(401);
    const lock = `${file(id)}.key`;
    let known = null;
    try { known = fs.readFileSync(lock, 'utf8'); } catch { /* A new one. */ }
    if (known && !timingSafeEqual(Buffer.from(known), Buffer.from(sha(token)))) return wrong(403);
    const read = () => { try { return fs.readFileSync(file(id)); } catch { return null; } };
    const tag = (data) => data && `"${sha(data).slice(0, 32)}"`;

    if (req.method === 'GET') {
      const data = read();
      if (!data) return say(404);
      return req.headers['if-none-match'] === tag(data) ? say(304) : say(200, data, { etag: tag(data), 'content-type': 'application/octet-stream' });
    }
    if (req.method === 'DELETE') { fs.rmSync(file(id), { force: true }); fs.rmSync(lock, { force: true }); return say(204); }
    if (req.method !== 'PUT') return say(405);
    const parts = [];
    let size = 0;
    for await (const part of req) { size += part.length; if (size > MOST) return say(413, '', { connection: 'close' }); parts.push(part); }
    // Nothing is awaited from here on, so two devices can't both pass this check.
    const now = tag(read());
    if (req.headers['if-match'] ? req.headers['if-match'] !== now : now) return say(412);
    if (!known && fs.readdirSync(dir).filter((f) => f.endsWith('.sync')).length >= most) return say(507);
    const data = Buffer.concat(parts);
    if (!known) fs.writeFileSync(lock, sha(token), { mode: 0o600 });
    fs.writeFileSync(`${file(id)}.new`, data, { mode: 0o600 });
    fs.renameSync(`${file(id)}.new`, file(id));
    return say(204, '', { etag: tag(data) });
  };
}
