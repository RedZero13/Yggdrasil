// Runs in every page frame, in an isolated world. Exposes nothing to the page.
const { contextBridge, ipcRenderer, webFrame } = require('electron');

const boot = ipcRenderer.sendSync('page:boot', location.href);

/** Serialized into the page's own world, so it must be self-contained. */
function harden({ seed, gpc }) {
  const define = (proto, name, value) => {
    try { Object.defineProperty(proto, name, { get: () => value, configurable: true, enumerable: true }); } catch { /* locked */ }
  };
  if (gpc) define(Navigator.prototype, 'globalPrivacyControl', true);
  if (seed === null) return;

  define(Navigator.prototype, 'hardwareConcurrency', 8);
  if ('deviceMemory' in Navigator.prototype) define(Navigator.prototype, 'deviceMemory', 8);
  // Firefox and Safari have neither, so sites do without. Both tell visitors apart.
  delete Navigator.prototype.getBattery;
  delete Navigator.prototype.connection;

  // Flip the lowest bit of a few pixels, chosen by site. Invisible, but it breaks stable canvas hashes.
  const noise = (image) => {
    const { data } = image;
    let s = seed | 1;
    for (let i = 0; i < 24 && data.length > 64; i++) {
      s ^= s << 13; s ^= s >>> 17; s ^= s << 5;
      const p = ((s >>> 0) % (data.length >> 2)) << 2;
      if (data[p + 3] === 255) data[p + (i % 3)] ^= 1; // Skip transparent pixels: blank canvases stay blank.
    }
    return image;
  };
  const wrap = (proto, name, make) => {
    const original = proto[name];
    proto[name] = new Proxy(original, { apply: (target, self, args) => make((...a) => Reflect.apply(target, self, a), self, args) });
  };
  const LIMIT = 4_000_000;
  const getImageData = CanvasRenderingContext2D.prototype.getImageData;
  wrap(CanvasRenderingContext2D.prototype, 'getImageData', (call, _self, args) => {
    const image = call(...args);
    return image.data.length <= LIMIT * 4 && image.data instanceof Uint8ClampedArray ? noise(image) : image;
  });
  const copy = (canvas) => {
    if (!canvas.width || !canvas.height || canvas.width * canvas.height > LIMIT) return canvas;
    const out = document.createElement('canvas');
    out.width = canvas.width; out.height = canvas.height;
    const ctx = out.getContext('2d');
    ctx.drawImage(canvas, 0, 0);
    ctx.putImageData(noise(getImageData.call(ctx, 0, 0, out.width, out.height)), 0, 0);
    return out;
  };
  for (const name of ['toDataURL', 'toBlob']) {
    const original = HTMLCanvasElement.prototype[name];
    wrap(HTMLCanvasElement.prototype, name, (call, self, args) => {
      let target;
      try { target = copy(self); } catch { return call(...args); } // Tainted: let the original throw.
      return original.apply(target, args);
    });
  }
  if (globalThis.OffscreenCanvas) {
    const read = OffscreenCanvasRenderingContext2D.prototype.getImageData;
    wrap(OffscreenCanvasRenderingContext2D.prototype, 'getImageData', (call, _self, args) => {
      const image = call(...args);
      return image.data.length <= LIMIT * 4 && image.data instanceof Uint8ClampedArray ? noise(image) : image;
    });
    const save = OffscreenCanvas.prototype.convertToBlob;
    wrap(OffscreenCanvas.prototype, 'convertToBlob', (call, self, args) => {
      if (!self.width || !self.height || self.width * self.height > LIMIT) return call(...args);
      try {
        const out = new OffscreenCanvas(self.width, self.height);
        const ctx = out.getContext('2d');
        ctx.drawImage(self, 0, 0);
        ctx.putImageData(noise(read.call(ctx, 0, 0, out.width, out.height)), 0, 0);
        return save.apply(out, args);
      } catch { return call(...args); }
    });
  }
  // Sound worked out ahead rather than played, which is how sites tell sound hardware apart. Changed by under a ten-thousandth, differently for each site.
  if (globalThis.OfflineAudioContext) {
    const heard = new WeakSet();
    const channel = AudioBuffer.prototype.getChannelData;
    const blur = (buffer) => {
      if (!buffer || heard.has(buffer)) return buffer;
      heard.add(buffer);
      for (let c = 0; c < buffer.numberOfChannels; c++) {
        const data = channel.call(buffer, c);
        const by = 1 + (((seed >>> 0) % 2000) - 1000 || 1) * 1e-7;
        for (let i = 0; i < data.length; i += 7) data[i] *= by;
      }
      return buffer;
    };
    wrap(OfflineAudioContext.prototype, 'startRendering', (call, _self, args) => { const p = call(...args); return p instanceof Promise ? p.then(blur) : p; });
    const { get } = Object.getOwnPropertyDescriptor(OfflineAudioCompletionEvent.prototype, 'renderedBuffer');
    Object.defineProperty(OfflineAudioCompletionEvent.prototype, 'renderedBuffer', { get: new Proxy(get, { apply: (f, self) => blur(Reflect.apply(f, self, [])) }), configurable: true, enumerable: true });
  }
  for (const proto of [globalThis.WebGLRenderingContext?.prototype, globalThis.WebGL2RenderingContext?.prototype]) {
    if (proto) wrap(proto, 'getParameter', (call, _self, [p]) => (p === 0x9245 ? 'Google Inc.' : p === 0x9246 ? 'ANGLE (Generic Renderer)' : call(p)));
  }
}

/** On sites that may show notifications, clicking one brings its page forward, and those meant for a service worker show too. */
function noteClicks(clicked) {
  const Real = globalThis.Notification;
  if (!Real) return;
  const heard = (n) => { n.addEventListener('click', (e) => { if (e.isTrusted) clicked(); }); return n; };
  globalThis.Notification = new Proxy(Real, { construct: (target, args, as) => heard(Reflect.construct(target, args, as)) });
  const proto = globalThis.ServiceWorkerRegistration?.prototype;
  if (proto?.showNotification) proto.showNotification = new Proxy(proto.showNotification, { apply: async (_f, _self, [title, options]) => { heard(new Real(title, { ...options, actions: undefined })); } });
}

/**
 * Runs in the page's world. The engine has SpeechRecognition but nothing behind it, so sites would be told it failed.
 * This one has the browser do the listening. The page gets words, never sound.
 */
function hearSpeech(ask, onAnswer) {
  const live = new Map();
  let last = 0;
  const KEY = {}; // Keeps the workings off the object a page can look at.
  const inner = new WeakMap();
  class SpeechRecognition extends EventTarget {
    constructor() { super(); inner.set(this, { key: KEY, on: {}, id: 0 }); this.lang = ''; this.continuous = false; this.interimResults = false; this.maxAlternatives = 1; this.processLocally = true; }
    start() {
      const me = inner.get(this);
      if (me.id) throw new DOMException("Failed to execute 'start' on 'SpeechRecognition': recognition has already started.", 'InvalidStateError');
      me.id = ++last;
      me.results = [];
      live.set(me.id, this);
      ask({ do: 'start', id: me.id, lang: String(this.lang || document.documentElement.lang || ''), continuous: !!this.continuous, interim: !!this.interimResults });
    }
    stop() { const { id } = inner.get(this); if (id) ask({ do: 'stop', id }); }
    abort() { const { id } = inner.get(this); if (id) ask({ do: 'abort', id }); }
    static async available() { return 'available'; }
    static async install() { return true; }
  }
  const names = ['start', 'audiostart', 'soundstart', 'speechstart', 'speechend', 'soundend', 'audioend', 'result', 'nomatch', 'error', 'end'];
  for (const type of names) {
    Object.defineProperty(SpeechRecognition.prototype, `on${type}`, { configurable: true, enumerable: true,
      get() { return inner.get(this).on[type] ?? null; },
      set(fn) {
        const { on } = inner.get(this);
        if (on[type]) this.removeEventListener(type, on[type]);
        on[type] = typeof fn === 'function' ? fn : null;
        if (on[type]) this.addEventListener(type, on[type]);
      } });
  }
  const list = (items) => Object.assign(Object.create({ item(i) { return this[i] ?? null; }, *[Symbol.iterator]() { for (let i = 0; i < this.length; i++) yield this[i]; } }), items, { length: items.length });
  onAnswer((m) => {
    const it = live.get(m.id);
    if (!it) return;
    const me = inner.get(it);
    const fire = (type, more) => it.dispatchEvent(Object.assign(new Event(type), more));
    if (m.type === 'start') { fire('start'); fire('audiostart'); }
    if (m.type === 'result') {
      if (!me.spoke) { me.spoke = true; fire('soundstart'); fire('speechstart'); }
      if (me.results.at(-1) && !me.results.at(-1).isFinal) me.results.pop();
      const lead = me.results.length && !/^[,.!?;:।]/.test(m.text) ? ' ' : '';
      me.results.push(Object.assign(list([{ transcript: lead + m.text, confidence: 0.9 }]), { isFinal: m.final }));
      fire('result', { resultIndex: me.results.length - 1, results: list(me.results) });
    }
    if (m.type === 'error') it.dispatchEvent(globalThis.SpeechRecognitionErrorEvent ? new SpeechRecognitionErrorEvent('error', { error: m.error }) : Object.assign(new Event('error'), { error: m.error }));
    if (m.type === 'end') { live.delete(m.id); me.id = 0; if (me.spoke) { fire('speechend'); fire('soundend'); } me.spoke = false; fire('audioend'); fire('end'); }
  });
  for (const name of ['SpeechRecognition', 'webkitSpeechRecognition']) Object.defineProperty(globalThis, name, { value: SpeechRecognition, writable: true, configurable: true });
}

/**
 * Runs in the page's world. The engine can use security keys but no phone, so when a page asks for a passkey the browser first
 * asks which it should be. What the page gets back is what any browser gives it. Everything it says is checked again outside.
 */
function offerPhones(ask, cancel) {
  const proto = CredentialsContainer.prototype;
  const native = { get: proto.get, create: proto.create };
  const raw = (v) => (v instanceof ArrayBuffer ? v.slice(0) : ArrayBuffer.isView(v) ? v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength) : new TypeError('Not a BufferSource'));
  const need = (v) => { const r = raw(v); if (r instanceof Error) throw r; return r; };
  const b64 = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
  const ids = (l) => [...(l ?? [])].map((c) => ({ id: need(c.id) }));
  const shape = (type, fields) => Object.create(type.prototype, Object.fromEntries(Object.entries(fields).map(([k, value]) => [k, { value, enumerable: true }])));
  const copy = (b) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
  function credential(kind, r) {
    const id = copy(r.id);
    const common = { clientDataJSON: copy(r.client) };
    const response = kind === 'get'
      ? shape(AuthenticatorAssertionResponse, { ...common, authenticatorData: copy(r.auth), signature: copy(r.signature), userHandle: r.user && copy(r.user) })
      : shape(AuthenticatorAttestationResponse, { ...common, attestationObject: copy(r.object), getAuthenticatorData: () => copy(r.auth), getPublicKey: () => r.key && copy(r.key), getPublicKeyAlgorithm: () => r.alg, getTransports: () => ['hybrid', 'internal'] });
    const json = kind === 'get'
      ? { clientDataJSON: b64(copy(r.client)), authenticatorData: b64(copy(r.auth)), signature: b64(copy(r.signature)), ...(r.user && { userHandle: b64(copy(r.user)) }) }
      : { clientDataJSON: b64(copy(r.client)), attestationObject: b64(copy(r.object)), authenticatorData: b64(copy(r.auth)), ...(r.key && { publicKey: b64(copy(r.key)) }), publicKeyAlgorithm: r.alg, transports: ['hybrid', 'internal'] };
    return shape(PublicKeyCredential, { id: b64(id), rawId: id, type: 'public-key', authenticatorAttachment: 'cross-platform', response, getClientExtensionResults: () => ({}), toJSON: () => ({ id: b64(id), rawId: b64(id), type: 'public-key', authenticatorAttachment: 'cross-platform', clientExtensionResults: {}, response: json }) });
  }
  async function via(kind, me, options) {
    const p = options?.publicKey;
    const policy = document.featurePolicy;
    if (!p || options.mediation === 'conditional' || (policy && !policy.allowsFeature(`publickey-credentials-${kind}`)) || p.authenticatorSelection?.authenticatorAttachment === 'platform') return native[kind].call(me, options);
    const { signal } = options;
    signal?.throwIfAborted();
    const o = kind === 'get'
      ? { challenge: need(p.challenge), rpId: p.rpId, allow: ids(p.allowCredentials), verify: p.userVerification }
      : { challenge: need(p.challenge), rpId: p.rp.id, rpName: p.rp.name, user: { id: need(p.user.id), name: p.user.name, displayName: p.user.displayName }, algs: (p.pubKeyCredParams?.length ? [...p.pubKeyCredParams] : [{ alg: -7 }, { alg: -257 }]).map((x) => x.alg), exclude: ids(p.excludeCredentials), verify: p.authenticatorSelection?.userVerification, resident: p.authenticatorSelection?.residentKey ?? (p.authenticatorSelection?.requireResidentKey ? 'required' : 'preferred'), attestation: p.attestation };
    const answer = ask(kind, o);
    const said = await (signal ? Promise.race([answer, new Promise((_, fail) => { signal.addEventListener('abort', () => { cancel(); fail(signal.reason); }); })]) : answer);
    if (said.native) return native[kind].call(me, options);
    if (said.error) throw new DOMException(said.error === 'InvalidStateError' ? 'The authenticator was previously registered.' : 'The operation either timed out or was not allowed.', said.error);
    return credential(kind, said.ok);
  }
  Object.defineProperties(proto, {
    get: { value: function get(options) { return via('get', this, options); }, writable: true, configurable: true, enumerable: true },
    create: { value: function create(options) { return via('create', this, options); }, writable: true, configurable: true, enumerable: true },
  });
  const can = PublicKeyCredential.getClientCapabilities;
  if (can) PublicKeyCredential.getClientCapabilities = async function getClientCapabilities() { return { ...(await can.call(PublicKeyCredential)), hybridTransport: true, passkeyPlatformAuthenticator: true }; };
}

/** Runs in the page's world, in a web app's own window. Scripts that ask are told they're installed. Stylesheets can't be. */
function standAlone() {
  const { matchMedia } = window;
  const swap = (q) => String(q).replace(/\(\s*display-mode\s*:\s*([\w-]+)\s*\)/gi, (_, mode) => (mode.toLowerCase() === 'standalone' ? '(min-width: 0px)' : '(min-width: 99999px)'));
  window.matchMedia = new Proxy(matchMedia, { apply: (target, self, args) => Reflect.apply(target, self, args.length ? [swap(args[0]), ...args.slice(1)] : args) });
}

/** Also runs in the page's world. Only used while protected video is off, so Yggdrasil can offer to turn it on. */
function noticeDrm(tell) {
  const original = Navigator.prototype.requestMediaKeySystemAccess;
  if (!original) return; // Unencrypted pages don't have it.
  Navigator.prototype.requestMediaKeySystemAccess = new Proxy(original, { apply(target, self, args) {
    if (String(args[0]).startsWith('com.widevine')) tell();
    return Reflect.apply(target, self, args);
  } });
}

/**
 * Two fingers sideways on a Mac's trackpad go back and forward, unless the page can scroll that way or handles it itself.
 * What a finger starts begins slowly and grows. Momentum left over from the last page starts fast and only shrinks, and a mouse wheel moves in jumps.
 */
function swipes() {
  let g = null;
  let chip;
  const scrolls = (el, dx) => {
    for (let n = el; n instanceof Element; n = n.parentElement ?? n.getRootNode().host) {
      const root = n === document.documentElement || n === document.body;
      const room = dx < 0 ? n.scrollLeft : n.scrollWidth - n.clientWidth - n.scrollLeft;
      const { overflowX, overscrollBehaviorX } = getComputedStyle(n);
      if (n.scrollWidth > n.clientWidth && Math.abs(dx < 0 ? n.scrollLeft : room) > 1 && (root ? overflowX !== 'hidden' : /auto|scroll/.test(overflowX))) return true;
      if (overscrollBehaviorX !== 'auto' && (root || /auto|scroll/.test(overflowX))) return true;
    }
    return false;
  };
  const show = (part) => {
    if (!part) { chip?.remove(); chip = null; return; }
    if (!chip) {
      chip = document.createElement('div');
      const inner = chip.attachShadow({ mode: 'closed' });
      const dot = document.createElement('div');
      dot.textContent = g.sum < 0 ? '←' : '→';
      dot.style.cssText = `all: initial; position: fixed; top: 50%; ${g.sum < 0 ? 'left' : 'right'}: 14px; width: 44px; height: 44px; margin-top: -22px; border-radius: 50%; background: #1d2a26; color: #fff; font: 22px/44px system-ui; text-align: center; box-shadow: 0 2px 10px #0006; z-index: 2147483647; pointer-events: none;`;
      chip.setAttribute('aria-hidden', 'true');
      inner.append(dot);
      chip.dot = dot;
      document.documentElement.append(chip);
    }
    chip.dot.style.opacity = String(Math.min(1, part));
  };
  addEventListener('wheel', (e) => {
    if (!e.isTrusted) return;
    if (!g || e.timeStamp - g.at > 120) { show(0); g = { first: Math.abs(e.deltaX), peak: 0, sum: 0, off: e.ctrlKey || e.metaKey || e.shiftKey || Math.abs(e.deltaX) <= Math.abs(e.deltaY) || visualViewport.scale > 1.01 || scrolls(e.composedPath()[0], e.deltaX) }; }
    g.at = e.timeStamp;
    if (g.off || e.defaultPrevented) { g.off = true; show(0); return; }
    g.sum += e.deltaX;
    g.up = (g.up ?? 0) + Math.abs(e.deltaY);
    g.peak = Math.max(g.peak, Math.abs(e.deltaX));
    if (g.up > Math.abs(g.sum) + 30) { g.off = true; show(0); return; }
    if (g.first > 12 || g.peak < Math.max(8, 4 * g.first)) return;
    const part = Math.abs(g.sum) / 260;
    show(part);
    clearTimeout(g.end);
    g.end = setTimeout(() => show(0), 160);
    if (part >= 1) { g.off = true; clearTimeout(g.end); setTimeout(() => show(0), 200); ipcRenderer.send('page:swipe', g.sum < 0 ? 'back' : 'forward'); }
  }, { passive: true });
}

const inject = (css) => css && webFrame.insertCSS(css, { cssOrigin: 'user' });

if (boot) {
  if (boot.drm) contextBridge.executeInMainWorld({ func: noticeDrm, args: [() => ipcRenderer.send('page:drm')] });
  if (boot.harden) contextBridge.executeInMainWorld({ func: harden, args: [boot.harden] });
  if (boot.notes) contextBridge.executeInMainWorld({ func: noteClicks, args: [() => ipcRenderer.send('page:note-clicked')] });
  if (boot.speech && isSecureContext) contextBridge.executeInMainWorld({ func: hearSpeech, args: [(m) => ipcRenderer.send('page:speech', m), (fn) => { ipcRenderer.on('page:speech', (_e, m) => fn(m)); }] });
  if (boot.phones && isSecureContext && globalThis.PublicKeyCredential) contextBridge.executeInMainWorld({ func: offerPhones, args: [(kind, o) => ipcRenderer.invoke('page:passkey', kind, o), () => ipcRenderer.send('page:passkey-stop')] });
  if (boot.standalone) contextBridge.executeInMainWorld({ func: standAlone, args: [] });
  for (const code of boot.scripts ?? []) webFrame.executeJavaScript(code).catch(() => {});
  inject(boot.styles);
  inject(boot.css);
  if (boot.procedural) webFrame.executeJavaScriptInIsolatedWorld(997, [{ code: boot.procedural }]).catch(() => {});
  if (boot.cosmetic) watch();
  if (boot.swipe) swipes();
}

/**
 * Report new classes, ids and links in batches so matching generic hiding rules can be fetched.
 * Only added elements are observed. Watching every class change made busy pages a third slower, so classes that
 * change later are picked up by one more look once the page has settled.
 */
function watch() {
  const seen = { classes: new Set(), ids: new Set(), hrefs: new Set() };
  const lists = new Set(); // Whole class attributes already split up. Most elements repeat one.
  let fresh = { classes: [], ids: [], hrefs: [] };
  let waiting = [];
  let timer = null;
  let pause = 60;
  // Apps that run all day make up names without end. Past this many, a list starts again rather than grow for ever.
  const remember = (set, v) => { if (set.size > 20_000) set.clear(); set.add(v); };
  const add = (kind, v) => { if (v && !seen[kind].has(v)) { remember(seen[kind], v); fresh[kind].push(v); } };
  const look = (el) => {
    const list = el.getAttribute('class');
    if (list && !lists.has(list)) { remember(lists, list); for (const c of el.classList) add('classes', c); }
    if (el.id) add('ids', el.id);
    if (el.localName === 'a') add('hrefs', el.getAttribute('href')?.slice(0, 2000));
  };
  const scan = (root) => {
    look(root);
    for (const el of root.querySelectorAll('[class],[id],a[href]')) look(el);
  };
  const flush = async () => {
    const began = performance.now();
    const roots = waiting;
    waiting = [];
    // Many separate additions: one pass over the page beats a pass over each.
    if (roots.length > 200) scan(document.documentElement);
    else for (const root of roots) if (root.isConnected) scan(root);
    // Never spend more than about a twentieth of the page's time looking.
    pause = Math.min(2000, Math.max(60, (performance.now() - began) * 20));
    timer = null;
    if (!fresh.classes.length && !fresh.ids.length && !fresh.hrefs.length) return;
    const batch = fresh;
    fresh = { classes: [], ids: [], hrefs: [] };
    inject(await ipcRenderer.invoke('page:features', location.href, batch));
  };
  const schedule = () => { timer ??= setTimeout(flush, pause); };
  const start = () => {
    waiting.push(document.documentElement);
    flush();
    new MutationObserver((records) => {
      for (const r of records) for (const n of r.addedNodes) if (n.nodeType === 1 && waiting.length <= 200) waiting.push(n);
      if (waiting.length) schedule();
    }).observe(document, { childList: true, subtree: true });
    const again = () => requestIdleCallback(() => { waiting.push(document.documentElement); schedule(); }, { timeout: 3000 });
    const settled = () => { setTimeout(again, 1000); setTimeout(again, 6000); };
    if (document.readyState === 'complete') settled(); else addEventListener('load', settled, { once: true });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
}

if (boot && window === window.top) webFrame.setVisualZoomLevelLimits(1, 5); // Pinching a trackpad or touch screen looks closer.

// Tabs with half-written text are never put to sleep.
let typed = false;
addEventListener('input', (e) => { if (e.isTrusted && !typed) { typed = true; ipcRenderer.send('page:dirty'); } }, true);
// Back and forward can revive this same document, text included, after the browser has forgotten about it.
addEventListener('pageshow', (e) => { if (e.persisted && typed) ipcRenderer.send('page:dirty'); });

// Sites that can be installed say so with a manifest. It's only fetched if the user asks to install.
if (boot && window === window.top) {
  const look = () => { const { href } = document.querySelector('link[rel~="manifest" i]') ?? {}; if (href) ipcRenderer.send('page:manifest', href); return !!href; };
  addEventListener('DOMContentLoaded', () => { if (!look()) addEventListener('load', () => { setTimeout(look, 1500); }, { once: true }); }, { once: true });
}

// ── Sign-in forms ─────────────────────────────────────────────────────────
// Nothing is filled until the user picks an account, so a page can't harvest passwords with a hidden form.

const usable = (el) => !el.disabled && !el.readOnly && el.getClientRects().length > 0;
const inputs = (selector, root = document) => [...root.querySelectorAll(selector)].filter(usable);
const hint = (el) => (el.autocomplete || '').toLowerCase();
const USER = 'input[autocomplete~="username" i], input[type="email"], input[type="text"], input[type="tel"], input:not([type])';

/** The sign-in fields on the page right now, or null. */
function findForm() {
  const passwords = inputs('input[type="password"]').filter((el) => !/one-time-code|cc-/.test(hint(el)));
  if (!passwords.length) {
    const user = inputs('input[autocomplete~="username" i]')[0]; // Sites that ask for the name first.
    return user ? { user, passwords: [], fresh: false } : null;
  }
  const root = passwords[0].form ?? document;
  const before = inputs(USER, root).filter((el) => el.compareDocumentPosition(passwords[0]) & Node.DOCUMENT_POSITION_FOLLOWING);
  const user = before.find((el) => hint(el).includes('username')) ?? before.findLast((el) => el.type === 'email') ?? before.at(-1) ?? null;
  return { user, passwords, fresh: passwords.some((el) => hint(el).includes('new-password')) || passwords.length > 1 };
}

let reported = '';
let used = false; // Only offer to save what a person typed or chose.
let lastUser = '';
function report() {
  const form = findForm();
  const now = form ? JSON.stringify({ password: form.passwords.length > 0, fresh: form.fresh }) : '';
  if (now === reported) return;
  reported = now;
  ipcRenderer.send('page:form', form && JSON.parse(now));
}

function submitted() {
  const form = findForm();
  if (form?.user?.value) lastUser = form.user.value;
  if (!used || !form?.passwords.length) return;
  const filled = form.passwords.filter((el) => el.value);
  if (!filled.length) return;
  // Changing a password: the new one is marked as such, or typed twice.
  const pass = (filled.find((el) => hint(el).includes('new-password')) ?? (filled.length > 1 ? filled.at(-1) : filled[0])).value;
  ipcRenderer.send('page:login', { user: form.user?.value || lastUser, pass });
}

if (/^https?:$/.test(location.protocol)) {
  let timer = null;
  const soon = () => { timer ??= setTimeout(() => { timer = null; report(); }, 250); };
  addEventListener('DOMContentLoaded', () => {
    report();
    // A form that was there but hidden is noticed when a click or a focus change reveals it: see below.
    const fields = document.getElementsByTagName('input');
    new MutationObserver(() => { if (fields.length || reported) soon(); }).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['type'] });
  }, { once: true });
  for (const type of ['focusin', 'click']) addEventListener(type, soon, true);
  addEventListener('pageshow', (e) => { if (e.persisted) { reported = ''; report(); } });
  addEventListener('input', (e) => { if (e.isTrusted && e.target.type === 'password') used = true; }, true);
  addEventListener('submit', submitted, true);
  addEventListener('keydown', (e) => { if (e.isTrusted && e.key === 'Enter') submitted(); }, true);
  addEventListener('click', (e) => { if (e.isTrusted && e.target.closest?.('button, input[type="submit"], [role="button"]')) submitted(); }, true);
}

ipcRenderer.on('page:fill', (_e, { origin, user, pass, fresh }) => {
  const form = findForm();
  if (location.origin !== origin || !form) return;
  const put = (el, value) => {
    el.focus();
    el.value = value;
    for (const type of ['input', 'change']) el.dispatchEvent(new Event(type, { bubbles: true }));
  };
  if (user && form.user) { put(form.user, user); lastUser = user; }
  const targets = fresh ? form.passwords.filter((el, _i, all) => hint(el).includes('new-password') || (!all.some((x) => hint(x).includes('new-password')) && !hint(el).includes('current-password')))
    : [form.passwords.find((el) => hint(el).includes('current-password')) ?? form.passwords[0]];
  if (pass) for (const el of targets) if (el) put(el, pass);
  used = true;
});

// ── Addresses and cards ───────────────────────────────────────────────────
// Looked for only when someone enters a field, so pages without such forms cost nothing. As with passwords, nothing is
// filled until an entry is picked, and then only fields that can be seen.

const TOKENS = {
  name: 'name', 'given-name': 'given', 'family-name': 'family', organization: 'organization', 'street-address': 'street', 'address-line1': 'line1', 'address-line2': 'line2', 'address-level2': 'city', 'address-level1': 'region',
  'postal-code': 'postcode', country: 'country', 'country-name': 'country', email: 'email', tel: 'tel', 'tel-national': 'tel', 'cc-name': 'holder', 'cc-number': 'number', 'cc-exp': 'exp', 'cc-exp-month': 'month', 'cc-exp-year': 'year',
};
const NOT_THESE = /one-time-code|username|password|cc-csc|cc-type|search|bday|sex|url|photo|transaction/;
// For forms that don't say. The first that fits wins, so the order matters.
const GUESSES = [
  [null, /cvc|cvv|\bcsc\b|security.?code|coupon|promo|voucher|gift|search|captcha|user.?name|login/],
  ['number', /card.?(number|num|no)\b|\bcc.?(number|num|no)\b|kartennummer|num[eé]ro.{0,7}carte|n[uú]mero.{0,7}tarjeta/],
  ['holder', /name.{0,4}on.{0,4}card|card.?holder|\bcc.?name/],
  ['month', /(exp|card|cc).{0,12}(month|\bmm\b|mon\b)/], ['year', /(exp|card|cc).{0,12}(year|\byy(yy)?\b)/],
  ['exp', /\bexp(iry|iration|ires|date|\b)|valid.?(thru|until|to)|mm ?\/ ?yy/],
  ['email', /e-?mail/], ['tel', /phone|mobile|\btel\b|telefon|t[eé]l[eé]phone/],
  ['postcode', /post(al)?.?code|\bzip|\bplz\b|postleitzahl|pin.?code|code.?postal/],
  ['country', /country|\bland\b|\bpays\b|\bpa[ií]s\b/], ['region', /\bstate\b|province|\bregion\b|\bcounty\b|bundesland/],
  ['city', /\bcity\b|\btown\b|locality|\bort\b|\bstadt\b|\bville\b|ciudad/],
  ['line2', /address.{0,6}2\b|address2|apartment|\bapt\b|\bsuite\b|\bflat\b|landmark/],
  ['line1', /street|stra(ss|ß)e|address.{0,6}1\b|address1|\baddress\b|adresse|direcci[oó]n/],
  ['organization', /company|organi[sz]ation|\bfirma\b/],
  ['given', /first.?name|given.?name|vorname|pr[eé]nom/], ['family', /last.?name|surname|family.?name|nachname/], ['name', /full.?name|your.?name|\bname\b/],
];
const CARD_FIELDS = new Set(['holder', 'number', 'exp', 'month', 'year']);

function fieldOf(el) {
  if (!/^(input|select|textarea)$/.test(el.localName) || (el.localName === 'input' && !/^(text|tel|email|number|month|)$/.test(el.getAttribute('type')?.toLowerCase() ?? ''))) return null;
  const tokens = hint(el).split(/\s+/);
  if (tokens.some((t) => NOT_THESE.test(t))) return null;
  const known = tokens.map((t) => TOKENS[t]).find(Boolean);
  if (known) return known;
  const words = [el.name, el.id, el.placeholder, el.getAttribute('aria-label'), el.labels?.[0]?.textContent].filter(Boolean).join(' ').slice(0, 300).replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ').toLowerCase();
  return GUESSES.find(([, re]) => re.test(words))?.[0] ?? null;
}
const partOf = (el) => /\b(shipping|billing)\b/.exec(hint(el))?.[0] ?? '';

/** The fields that belong with this one: same form, same kind, and same half of a checkout. */
function formAround(el, kind) {
  const root = el?.isConnected ? el.form ?? document : document;
  const part = el ? partOf(el) : null;
  const seen = (x) => usable(x) && x.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  return [...root.querySelectorAll('input, select, textarea')].slice(0, 400).filter(seen).map((x) => [x, fieldOf(x)])
    .filter(([x, f]) => f && CARD_FIELDS.has(f) === (kind === 'card') && (part === null || partOf(x) === part));
}

let entered = null; // The field someone was last in, and what kind of form it belongs to.
let told = '';
const typedIn = new Set();
if (/^https?:$/.test(location.protocol)) {
  addEventListener('focusin', ({ target }) => {
    const field = target.localName && fieldOf(target);
    if (!field) return;
    const kind = CARD_FIELDS.has(field) ? 'card' : 'person';
    const fields = formAround(target, kind).map(([, f]) => f);
    // A sign-in or a newsletter also asks for a name or an email. An address has a place in it.
    if (kind === 'card' ? !fields.includes('number') && window === window.top : fields.length < 3 || !fields.some((f) => ['line1', 'street', 'postcode', 'city'].includes(f))) return;
    entered = { el: target, kind };
    const now = kind + fields.join();
    if (now !== told) { told = now; ipcRenderer.send('page:fields', { kind, fields }); }
  }, true);
  addEventListener('input', (e) => { if (e.isTrusted && entered?.el === e.target) typedIn.add(entered.kind); }, true);
  const send = () => {
    for (const kind of typedIn) {
      const values = Object.fromEntries(formAround(entered.kind === kind ? entered.el : null, kind).map(([x, f]) => [f, x.localName === 'select' && f !== 'month' ? x.selectedOptions[0]?.textContent.trim() : x.value]));
      if (kind === 'card' ? values.number : values.line1 || values.street) ipcRenderer.send('page:fields-sent', { kind, values });
    }
  };
  addEventListener('submit', send, true);
  addEventListener('click', (e) => { if (e.isTrusted && typedIn.size && e.target.closest?.('button, input[type="submit"], [role="button"]')) send(); }, true);
}

const fold = (s) => String(s).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
function choose(select, wanted) {
  const all = wanted.filter(Boolean).map(fold);
  const options = [...select.options];
  const hit = all.map((w) => options.find((o) => fold(o.value) === w || fold(o.textContent) === w)).find(Boolean);
  return hit ? hit.value : null;
}
ipcRenderer.on('page:fields-fill', (_e, { origin, kind, values }) => {
  if (location.origin !== origin) return;
  const short = values.year?.slice(2);
  for (const [el, f] of formAround(entered?.kind === kind ? entered.el : null, kind)) {
    let v = values[f];
    if (f === 'exp') v = el.type === 'month' ? `${values.year}-${values.month}` : `${values.month}/${el.maxLength >= 7 || /y{4}/i.test(el.placeholder) ? values.year : short}`;
    if (f === 'year' && (el.maxLength === 2 || /^yy$/i.test(el.placeholder))) v = short;
    if (el.localName === 'select') v = choose(el, f === 'country' ? [v, values.countryName] : f === 'month' ? [v, String(Number(v)), new Date(2000, Number(v) - 1).toLocaleString('en', { month: 'long' })] : f === 'year' ? [v, short] : [v]);
    else if (f === 'country') v = values.countryName;
    if (!v) continue;
    el.value = v;
    for (const type of ['input', 'change']) el.dispatchEvent(new Event(type, { bubbles: true }));
  }
});
