// Runs in every site's service worker. The engine can start one but has nothing that brings it messages, shows its notifications
// or tells it about a click, so those parts come from the browser. See src/main/push.
/* global Clients, ExtendableEvent, PushEvent, WindowClient */
const { contextBridge, ipcRenderer } = require('electron');

function workerPush(ask, tell, onEvent) {
  const registration = globalThis.registration;
  if (!registration || typeof PushEvent === 'undefined') return;
  const note = (n) => Object.create(Notification.prototype, Object.fromEntries(Object.entries({
    title: n.title, body: n.options.body ?? '', tag: n.options.tag ?? '', icon: n.options.icon ?? '', data: n.options.data ?? null, silent: !!n.options.silent, actions: n.options.actions ?? [],
    badge: '', dir: 'auto', lang: '', renotify: false, requireInteraction: false, timestamp: Date.now(), close: () => tell('push:close', n.id),
  }).map(([k, value]) => [k, { value, enumerable: true }])));
  /** An event made here can't hold the worker open by itself, so it keeps its own list of what to wait for. */
  const fire = async (event) => {
    const waits = [];
    let open = true;
    Object.defineProperty(event, 'waitUntil', { value: (p) => { if (!open && !waits.length) throw new DOMException('The event handler is already finished.', 'InvalidStateError'); waits.push(Promise.resolve(p).catch((err) => console.error(err))); } });
    globalThis.dispatchEvent(event);
    open = false;
    for (let i = 0; i < waits.length; i++) await waits[i];
  };
  const make = (Type, name, fields) => { const e = new ExtendableEvent(name); if (Type) Object.setPrototypeOf(e, Type.prototype); for (const [k, value] of Object.entries(fields)) Object.defineProperty(e, k, { value, enumerable: true }); return e; };
  onEvent(async (m) => {
    try {
      if (m.type === 'push') await fire(m.data ? new PushEvent('push', { data: m.data }) : new PushEvent('push'));
      else await fire(make(globalThis.NotificationEvent, m.type, { notification: note(m.note), action: m.action ?? '', reply: null }));
    } finally { tell('push:done', m.id); }
  });

  const clean = (o = {}) => { let data; try { data = structuredClone(o.data ?? null); } catch { throw new DOMException('The data could not be cloned.', 'DataCloneError'); } return { body: String(o.body ?? ''), tag: String(o.tag ?? ''), icon: o.icon ? String(new URL(o.icon, location.href)) : '', silent: !!o.silent, data, actions: [...(o.actions ?? [])].map((a) => ({ action: String(a.action), title: String(a.title) })) }; };
  Object.defineProperties(ServiceWorkerRegistration.prototype, {
    showNotification: { value: async function showNotification(title, options) { if (!(await ask('push:show', String(title), clean(options)))) throw new TypeError('No notification permission has been granted for this origin.'); }, writable: true, configurable: true },
    getNotifications: { value: async function getNotifications(filter) { return (await ask('push:notes', filter?.tag ? String(filter.tag) : '')).map(note); }, writable: true, configurable: true },
  });
  Object.defineProperty(Clients.prototype, 'openWindow', { value: async function openWindow(url) { const to = String(new URL(url, location.href)); if (!(await ask('push:open', to))) throw new DOMException('Not allowed to open a window.', 'InvalidAccessError'); for (let i = 0; i < 20; i++) { const c = (await globalThis.clients.matchAll({ type: 'window', includeUncontrolled: true })).find((x) => x.url === to); if (c) return c; await new Promise((r) => { setTimeout(r, 200); }); } return null; }, writable: true, configurable: true });
  Object.defineProperty(WindowClient.prototype, 'focus', { value: async function focus() { if (!(await ask('push:focus', this.url))) throw new DOMException('Not allowed to focus a window.', 'InvalidAccessError'); return this; }, writable: true, configurable: true });
}

if (/^https?:/.test(globalThis.location?.protocol ?? 'https:')) {
  contextBridge.executeInMainWorld({ func: workerPush, args: [(...a) => ipcRenderer.invoke(...a), (...a) => ipcRenderer.send(...a), (fn) => { ipcRenderer.on('push:event', (_e, m) => fn(m)); }] });
}
