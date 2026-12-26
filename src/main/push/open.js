// Opens a push message. Only this browser and the site hold the keys, so the service that carries it can't read it.
import { createDecipheriv, createECDH, hkdfSync } from 'node:crypto';

const hkdf = (key, salt, info, n) => Buffer.from(hkdfSync('sha256', key, salt, info, n));
const text = (s) => Buffer.from(s, 'latin1');
const un64 = (s) => Buffer.from(String(s ?? ''), 'base64url');

/** RFC 8291 in RFC 8188's wrapping, and the draft before it that some sites still send. @returns Buffer, or null for an empty message */
export function open(data, headers, { secret, auth }) {
  if (!data) return null;
  const me = createECDH('prime256v1');
  me.setPrivateKey(un64(secret));
  const mine = me.getPublicKey();
  let body = un64(data);
  let salt; let theirs; let size; let key; let nonce; let modern = true;
  if ((headers?.encoding ?? 'aes128gcm') === 'aes128gcm') {
    salt = body.subarray(0, 16);
    size = body.readUInt32BE(16);
    const n = body[20];
    theirs = body.subarray(21, 21 + n);
    body = body.subarray(21 + n);
    const ikm = hkdf(me.computeSecret(theirs), un64(auth), Buffer.concat([text('WebPush: info\0'), mine, theirs]), 32);
    key = hkdf(ikm, salt, text('Content-Encoding: aes128gcm\0'), 16);
    nonce = hkdf(ikm, salt, text('Content-Encoding: nonce\0'), 12);
  } else if (headers.encoding === 'aesgcm') {
    modern = false;
    const part = (h, k) => new RegExp(`(?:^|[;,])\\s*${k}="?([^;,"]+)`).exec(h ?? '')?.[1];
    salt = un64(part(headers.encryption, 'salt'));
    theirs = un64(part(headers.crypto_key, 'dh'));
    size = (Number(part(headers.encryption, 'rs')) || 4096) + 16;
    const ikm = hkdf(me.computeSecret(theirs), un64(auth), text('Content-Encoding: auth\0'), 32);
    const long = (b) => Buffer.concat([Buffer.from([b.length >> 8, b.length & 255]), b]);
    const context = Buffer.concat([text('P-256\0'), long(mine), long(theirs)]);
    key = hkdf(ikm, salt, Buffer.concat([text('Content-Encoding: aesgcm\0'), context]), 16);
    nonce = hkdf(ikm, salt, Buffer.concat([text('Content-Encoding: nonce\0'), context]), 12);
  } else throw new Error('unknown encoding');
  if (size < 18) throw new RangeError('record size');
  const out = [];
  for (let i = 0, at = 0; at < body.length; i++, at += size) {
    const part = body.subarray(at, at + size);
    if (part.length < 17) throw new RangeError('short');
    const iv = Buffer.from(nonce);
    for (let j = 0, n = i; n; j++, n = Math.floor(n / 256)) iv[11 - j] ^= n & 255;
    const d = createDecipheriv('aes-128-gcm', key, iv, { authTagLength: 16 });
    d.setAuthTag(part.subarray(-16));
    const plain = Buffer.concat([d.update(part.subarray(0, -16)), d.final()]);
    if (modern) {
      let end = plain.length - 1;
      while (end >= 0 && !plain[end]) end--;
      if (end < 0 || plain[end] !== (at + size >= body.length ? 2 : 1)) throw new Error('padding');
      out.push(plain.subarray(0, end));
    } else out.push(plain.subarray(2 + plain.readUInt16BE(0)));
  }
  return Buffer.concat(out);
}
