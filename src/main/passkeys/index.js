import { webContents } from 'electron';
import { createHash, createPublicKey } from 'node:crypto';
import { getDomain } from 'tldts';
import { hears, near } from './bluetooth.js';
import { decode, encode } from './cbor.js';
import { code, talk } from './hybrid.js';

const b64 = (b) => Buffer.from(b).toString('base64url');
const bytes = (v, max = 1024) => { const b = Buffer.from(v ?? []); if (b.length > max) throw new RangeError('long'); return b; };
const text = (v, max = 256) => String(v ?? '').slice(0, max);
const PATIENCE = 5 * 60_000;

/** May a page at this host use passkeys made for `id`? Its own name or a parent of it, but never something like co.uk. */
export function belongs(host, id) {
  if (host === id) return true;
  return host.endsWith(`.${id}`) && !!getDomain(id, { allowPrivateDomains: true });
}
export function clientData(type, challenge, origin, top) {
  // In this very order: some sites compare it as text.
  return Buffer.from(`{"type":${JSON.stringify(type)},"challenge":${JSON.stringify(b64(challenge))},"origin":${JSON.stringify(origin)},"crossOrigin":${!!top}${top ? `,"topOrigin":${JSON.stringify(top)}` : ''}}`);
}
const list = (l) => (l?.length ? l.slice(0, 64).map((c) => ({ id: bytes(c.id), type: 'public-key' })) : undefined);

/** The question for the phone, in CTAP 2. */
export function ask(kind, o, hash, rpId) {
  if (kind === 'get') return Buffer.concat([Buffer.from([2]), encode(new Map([[1, rpId], [2, hash], [3, list(o.allow)], [5, { up: true, ...(o.verify !== 'discouraged' && { uv: true }) }]]))]);
  return Buffer.concat([Buffer.from([1]), encode(new Map([
    [1, hash], [2, { id: rpId, name: text(o.rpName) || rpId }], [3, { id: bytes(o.user.id, 64), name: text(o.user.name), displayName: text(o.user.displayName) }],
    [4, o.algs.slice(0, 32).map((alg) => ({ alg: Math.trunc(Number(alg)), type: 'public-key' }))], [5, list(o.exclude)], [7, { rk: o.resident !== 'discouraged', ...(o.verify !== 'discouraged' && { uv: true }) }],
  ]))]);
}

/** The new passkey's public key, the way pages get it. */
function publicKey(cose) {
  const [alg, x, y] = [cose.get(3), cose.get(-2), cose.get(-3)];
  try {
    const jwk = alg === -7 ? { kty: 'EC', crv: 'P-256', x: b64(x), y: b64(y) } : alg === -257 ? { kty: 'RSA', n: b64(cose.get(-1)), e: b64(x) } : alg === -8 ? { kty: 'OKP', crv: 'Ed25519', x: b64(x) } : null;
    return { alg, key: jwk && createPublicKey({ key: jwk, format: 'jwk' }).export({ type: 'spki', format: 'der' }) };
  } catch { return { alg, key: null }; }
}

/** What the phone said, checked and in the shape a page expects. */
export function read(kind, answer, { client, rpId, allow, attestation }) {
  const status = answer[0];
  if (status) throw Object.assign(new Error(`status ${status}`), { name: status === 0x19 ? 'InvalidStateError' : 'NotAllowedError', said: { 0x27: 'declined', 0x2E: 'none', 0x19: 'already' }[status] ?? 'failed' });
  const [m] = decode(answer.subarray(1));
  const auth = m.get(2);
  if (!Buffer.isBuffer(auth) || auth.length < 37 || !auth.subarray(0, 32).equals(createHash('sha256').update(rpId).digest())) throw new Error('not for this site');
  if (kind === 'get') {
    const id = m.get(1)?.get('id') ?? (allow?.length === 1 ? bytes(allow[0].id) : null);
    if (!id || !Buffer.isBuffer(m.get(3))) throw new Error('incomplete');
    return { id, client, auth, signature: m.get(3), user: m.get(4)?.get('id') ?? null };
  }
  const n = auth.readUInt16BE(53);
  const id = auth.subarray(55, 55 + n);
  const [cose] = decode(auth, 55 + n);
  const keep = attestation && attestation !== 'none';
  return { id, client, auth, object: encode({ fmt: keep ? m.get(1) : 'none', attStmt: keep ? m.get(3) : {}, authData: auth }), ...publicKey(cose) };
}

/** Passkeys kept on a phone: iCloud Keychain, Google Password Manager and any other the phone uses. */
export class Passkeys {
  static belongs = belongs;
  constructor(browser) { Object.assign(this, { browser, now: null, hears, near, open: (url) => new WebSocket(url, { protocols: ['fido.cable'], headers: { origin: `wss://${new URL(url).host}` } }) }); }
  get on() { return this.hears && this.browser.settings.get('passwords.phone'); }

  /** A page asked for a passkey. @returns { native } to let the engine do it, { error } or the answer */
  async start({ tab, win }, frame, kind, o) {
    const url = new URL(frame.url);
    const top = frame.top.origin;
    const rpId = text(o.rpId || url.hostname).toLowerCase();
    if (!this.on || !['get', 'create'].includes(kind) || !win.visibleIds().includes(tab.id) || !(url.protocol === 'https:' || url.hostname === 'localhost') || !belongs(url.hostname, rpId)) return { native: true };
    const challenge = bytes(o.challenge);
    const client = clientData(`webauthn.${kind}`, challenge, frame.origin, top === frame.origin ? null : top);
    const hash = createHash('sha256').update(client).digest();
    const request = ask(kind, o, hash, rpId);
    this.stop();
    const stop = new AbortController();
    const mine = { win, tab, kind, host: url.hostname, stop, phase: 'choose' };
    this.now = mine;
    const gone = () => stop.abort();
    const wc = tab.view.webContents;
    const left = (e) => { if (e.isMainFrame && !e.isSameDocument) gone(); };
    wc.on('did-start-navigation', left);
    wc.once('destroyed', gone);
    const timer = setTimeout(gone, PATIENCE);
    try {
      this.show();
      const how = await new Promise((done) => { mine.choose = done; stop.signal.addEventListener('abort', () => done('cancel')); });
      if (how === 'native') { this.end(mine); return { native: true }; }
      if (how !== 'phone') throw new Error('cancelled');
      for (;;) {
        const fresh = code(kind);
        mine.phase = 'scan';
        mine.code = fresh.link;
        this.show();
        try {
          const answer = await talk(fresh, request, { open: this.open, near: this.near, signal: stop.signal, step: (phase) => { mine.phase = phase; mine.code = null; this.show(); } });
          const out = read(kind, answer, { client, rpId, allow: o.allow, attestation: o.attestation });
          this.end(mine);
          return { ok: out };
        } catch (err) {
          if (stop.signal.aborted) throw err;
          console.warn('Passkey:', err.message);
          mine.phase = 'failed';
          mine.why = err.said ?? (err.message === 'bluetooth' ? 'bluetooth' : 'failed');
          this.show();
          const next = await new Promise((done) => { mine.choose = done; stop.signal.addEventListener('abort', () => done('cancel')); });
          if (next !== 'phone') throw err;
        }
      }
    } catch (err) {
      this.end(mine);
      return { error: err.name === 'InvalidStateError' ? 'InvalidStateError' : 'NotAllowedError' };
    } finally { clearTimeout(timer); if (!wc.isDestroyed()) wc.off('did-start-navigation', left); }
  }
  show() { const { win, kind, host, phase, code: picture, why } = this.now; win.send('passkey', { kind, host, phase, code: picture ?? null, why: why ?? null }); }
  end(mine) { if (this.now !== mine) return; this.now = null; if (!mine.win.win.isDestroyed()) mine.win.send('passkey', null); }
  choose(win, how) { if (this.now?.win !== win) return; if (how === 'cancel') this.now.stop.abort(); else this.now.choose?.(how); }
  stop() { this.now?.stop.abort(); }
  /** Several passkeys on a security key, and the person picks one. Without this the engine gives up. */
  attach(ses) {
    ses.on('select-webauthn-account', (e, details, reply) => {
      e.preventDefault();
      const wc = details.frame && webContents.fromFrame(details.frame);
      const owner = wc && this.browser.tabsByContents.get(wc.id);
      if (!owner) { reply(null); return; }
      this.pick = { win: owner.win, reply };
      owner.win.send('passkeyAccounts', { host: details.relyingPartyId, items: details.accounts.map((a) => ({ id: a.credentialId, name: a.name || a.displayName || a.userHandle || '' })) });
    });
  }
  picked(win, id) { if (this.pick?.win !== win) return; const { reply } = this.pick; this.pick = null; reply(typeof id === 'string' ? id : null); }
}
