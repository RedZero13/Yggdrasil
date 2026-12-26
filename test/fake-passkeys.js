// A phone with passkeys, and the relay between it and the browser.
import { createHash, createSign, ECDH, generateKeyPairSync, randomBytes, createCipheriv, createHmac } from 'node:crypto';
import http from 'node:http';
import { decode, encode } from '../src/main/passkeys/cbor.js';
import { derive, Noise, undigits } from '../src/main/passkeys/hybrid.js';

const sha = (b) => createHash('sha256').update(b).digest();
/** One WebSocket, as the relay holds it. Frames under 64 KB, which is all a passkey needs. */
function socket(req, stream, onMessage) {
  stream.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n${req.headers['sec-websocket-protocol'] ? `Sec-WebSocket-Protocol: ${req.headers['sec-websocket-protocol']}\r\n` : ''}Sec-WebSocket-Accept: ${createHash('sha1').update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64')}\r\n\r\n`);
  let held = Buffer.alloc(0);
  stream.on('error', () => {});
  stream.on('data', (d) => {
    held = Buffer.concat([held, d]);
    for (;;) {
      if (held.length < 2) return;
      let n = held[1] & 127; let at = 2;
      if (n === 126) { n = held.readUInt16BE(2); at = 4; }
      if (held.length < at + 4 + n) return;
      const mask = held.subarray(at, at + 4);
      const body = Buffer.from(held.subarray(at + 4, at + 4 + n)).map((x, i) => x ^ mask[i % 4]);
      const op = held[0] & 15;
      held = held.subarray(at + 4 + n);
      if (op === 8) { stream.end(); return; }
      if (op < 3) onMessage(body, op);
    }
  });
  return { send(b, op = 2) { stream.write(Buffer.concat([Buffer.from([0x80 | op]), b.length < 126 ? Buffer.from([b.length]) : Buffer.from([126, b.length >> 8, b.length & 255]), b])); }, close: () => stream.destroy() };
}
export async function sockets(onOpen) {
  const server = http.createServer((_q, res) => { res.writeHead(404); res.end(); });
  const open = new Set();
  server.on('upgrade', (req, stream) => { open.add(stream); stream.on('close', () => open.delete(stream)); const on = {}; const s = socket(req, stream, (b, op) => on.message(b, op)); on.message = onOpen(s, req); });
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  return { port: server.address().port, close() { for (const s of open) s.destroy(); server.close(); } };
}

export async function phone() {
  const passkeys = [];
  const me = { passkeys, asked: [], refuse: 0, path: null };
  let scanned;
  const relay = await sockets((s, req) => {
    me.path = req.url;
    const { identity, psk } = scanned;
    let way;
    return (b) => {
      if (!way) {
        way = new Noise(psk, identity).reply(b, identity);
        s.send(way.answer);
        s.send(way.write.seal(encode(new Map([[1, encode(new Map([[1, ['FIDO_2_0']], [3, Buffer.alloc(16)]]))]]))));
        return;
      }
      const m = way.read.open(b);
      if (m[0] === 1) s.send(way.write.seal(Buffer.concat([Buffer.from([1]), me.refuse ? Buffer.from([me.refuse]) : answer(m[1], decode(m.subarray(2))[0])])));
    };
  });
  function answer(command, q) {
    me.asked.push({ command, q });
    if (command === 1) {
      const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
      const jwk = publicKey.export({ format: 'jwk' });
      const id = randomBytes(16);
      const rp = q.get(2).get('id');
      passkeys.push({ id, rp, privateKey, publicKey, user: q.get(3).get('id') });
      const cose = encode(new Map([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x, 'base64url')], [-3, Buffer.from(jwk.y, 'base64url')]]));
      const auth = Buffer.concat([sha(rp), Buffer.from([0x5D, 0, 0, 0, 0]), Buffer.alloc(16, 9), Buffer.from([0, 16]), id, cose]);
      return Buffer.concat([Buffer.from([0]), encode(new Map([[1, 'none'], [2, auth], [3, {}]]))]);
    }
    const p = passkeys.find((x) => x.rp === q.get(1));
    if (!p) return Buffer.from([0x2E]);
    const auth = Buffer.concat([sha(p.rp), Buffer.from([0x1D, 0, 0, 0, 0])]);
    const sig = createSign('sha256').update(auth).update(q.get(2)).sign(p.privateKey);
    return Buffer.concat([Buffer.from([0]), encode(new Map([[1, { id: p.id, type: 'public-key' }], [2, auth], [3, sig], [4, { id: p.user }]]))]);
  }
  /** Reads the code, and returns what it calls out over Bluetooth. */
  me.scan = (link) => {
    const m = decode(undigits(link.slice(6)))[0];
    const secret = m.get(1);
    const eid = Buffer.concat([Buffer.from([0]), randomBytes(10), Buffer.from([1, 2, 3, 0, 0])]);
    scanned = { identity: uncompressed(m.get(0)), psk: derive.psk(secret, eid), kind: m.get(5) };
    me.kind = m.get(5);
    const key = derive.eid(secret);
    const c = createCipheriv('aes-256-cbc', key.subarray(0, 32), Buffer.alloc(16)).setAutoPadding(false);
    const body = Buffer.concat([c.update(eid), c.final()]);
    return Buffer.concat([body, createHmac('sha256', key.subarray(32)).update(body).digest().subarray(0, 4)]);
  };
  me.port = relay.port;
  me.close = relay.close;
  return me;
}
const uncompressed = (b) => ECDH.convertKey(b, 'prime256v1', undefined, undefined, 'uncompressed');
