// Asking for messages while no page is open, for pages and their service workers. The rest is in worker.cjs and src/main/push.
const { contextBridge, ipcRenderer } = require('electron');

/** Runs in the main world of pages and service workers alike. */
function subscriptions(ask) {
  const un64 = (s) => { const t = atob(s.replaceAll('-', '+').replaceAll('_', '/')); return Uint8Array.from(t, (c) => c.charCodeAt(0)).buffer; };
  const to64 = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
  const own = (Type, fields) => Object.create(Type.prototype, Object.fromEntries(Object.entries(fields).map(([k, value]) => [k, { value, enumerable: true }])));
  const managers = new WeakMap();
  const subscription = (scope, s) => own(PushSubscription, {
    endpoint: s.endpoint, expirationTime: null, options: own(PushSubscriptionOptions, { userVisibleOnly: true, applicationServerKey: s.key ? un64(s.key) : null }),
    getKey: (name) => (name === 'p256dh' ? un64(s.public) : name === 'auth' ? un64(s.auth) : null),
    toJSON: () => ({ endpoint: s.endpoint, expirationTime: null, keys: { p256dh: s.public, auth: s.auth } }),
    unsubscribe: () => ask(scope, { do: 'unsubscribe' }),
  });
  const manager = (scope) => own(PushManager, {
    async subscribe(o = {}) {
      if (!o.userVisibleOnly) throw new DOMException('Push subscriptions that don’t show notifications aren’t supported.', 'NotAllowedError');
      const k = o.applicationServerKey;
      const s = await ask(scope, { do: 'subscribe', key: k ? (typeof k === 'string' ? k.replaceAll('=', '') : to64(ArrayBuffer.isView(k) ? k.buffer.slice(k.byteOffset, k.byteOffset + k.byteLength) : k)) : null });
      if (!s || s.error) throw new DOMException(s?.error === 'NotAllowedError' ? 'Registration failed - permission denied' : 'Registration failed', s?.error ?? 'AbortError');
      return subscription(scope, s);
    },
    async getSubscription() { const s = await ask(scope, { do: 'get' }); return s ? subscription(scope, s) : null; },
    async permissionState() { return (await ask(scope, { do: 'state' })) ?? 'denied'; },
  });
  Object.defineProperty(ServiceWorkerRegistration.prototype, 'pushManager', { configurable: true, enumerable: true, get() { let m = managers.get(this); if (!m) managers.set(this, m = manager(this.scope)); return m; } });
}

const page = typeof window !== 'undefined';
if (/^https?:/.test(globalThis.location?.protocol ?? 'https:') && (!page || (window === window.top && isSecureContext))) {
  contextBridge.executeInMainWorld({ func: subscriptions, args: [(scope, m) => (page ? ipcRenderer.invoke('page:push', scope, m) : ipcRenderer.invoke('push:do', m))] });
}
