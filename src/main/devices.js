import { webContents } from 'electron';
import { randomUUID } from 'node:crypto';
import { hostOf } from '../shared/url.js';

const str = (v) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
/** One shape for what Chromium describes in four. The same device is known again by its maker, model and serial number. */
export const describe = (kind, d) => ({
  id: String(d.deviceId ?? d.portId ?? ''),
  name: str({ usb: [d.manufacturerName, d.productName].filter(Boolean).join(' '), hid: d.name, serial: d.displayName || d.portName, bluetooth: d.deviceName }[kind]) || 'Unnamed device',
  same: d.serialNumber && d.vendorId ? `${d.vendorId}:${d.productId}:${d.serialNumber}` : null,
});
export const isSame = (a, b) => (!!a.id && a.id === b.id) || (!!a.same && a.same === b.same);

/**
 * Sites that talk to a device: USB, Bluetooth, serial, and game or music controllers. A page never sees what is connected.
 * It gets the one that's picked here, until Yggdrasil is closed or the device is taken back.
 */
export class Devices {
  constructor(tabFor, settings) { Object.assign(this, { tabFor, settings, open: new Map(), granted: new Map() }); }

  get on() { return this.settings.get('privacy.devices'); }

  attach(ses) {
    this.granted.set(ses, []);
    ses.setDevicePermissionHandler(({ deviceType, origin, device }) => this.on && this.granted.get(ses).some((g) => g.kind === deviceType && g.origin === originOf(origin) && isSame(g, describe(deviceType, device))));
    for (const kind of ['usb', 'hid']) ses.on(`select-${kind}-device`, (e, { deviceList, frame }, reply) => { e.preventDefault(); this.ask(ses, kind, frame && webContents.fromFrame(frame), frame, deviceList, reply); });
    ses.on('select-serial-port', (e, list, wc, reply) => { e.preventDefault(); this.ask(ses, 'serial', wc, null, list, (id) => reply(id ?? '')); });
    // One plugged in while the list is open joins it, and one pulled out leaves.
    const change = (kind, add) => (_e, x) => { const d = describe(kind, x.device ?? x); for (const q of this.open.values()) if (q.ses === ses && q.kind === kind) this.show(q, add ? [...q.items.filter((i) => i.id !== d.id), d] : q.items.filter((i) => i.id !== d.id)); };
    for (const [kind, name] of [['usb', 'usb-device'], ['hid', 'hid-device'], ['serial', 'serial-port']]) { ses.on(`${name}-added`, change(kind, true)); ses.on(`${name}-removed`, change(kind, false)); }
    // A site can hand its device back.
    for (const [kind, name] of [['usb', 'usb-device'], ['hid', 'hid-device'], ['serial', 'serial-port']]) ses.on(`${name}-revoked`, (_e, x) => { const d = describe(kind, x.device ?? x.port ?? x); this.forget(ses, (g) => g.kind === kind && g.origin === originOf(x.origin ?? '') && isSame(g, d)); });
  }

  /** Bluetooth asks through the page, again and again as it finds more. */
  watch(wc, ses) {
    wc.on('select-bluetooth-device', (e, list, reply) => {
      e.preventDefault();
      const q = [...this.open.values()].find((x) => x.wc === wc && x.kind === 'bluetooth');
      if (q) { q.reply = reply; this.show(q, list.map((d) => describe('bluetooth', d))); } else this.ask(ses, 'bluetooth', wc, null, list, (id) => reply(id ?? ''));
    });
  }

  ask(ses, kind, wc, frame, list, reply) {
    const owner = wc && this.tabFor(wc);
    const origin = originOf(frame?.origin || wc?.getURL() || '');
    if (!this.on || !owner || !owner.win.visibleIds().includes(owner.tab.id) || origin !== originOf(wc.getURL())) { reply(); return; } // Only the page itself, and only while it's looked at.
    for (const q of this.open.values()) if (q.wc === wc) this.finish(q, null);
    const q = { id: randomUUID(), ses, kind, wc, origin, reply, ...owner, items: [] };
    this.open.set(q.id, q);
    this.show(q, list.map((d) => describe(kind, d)));
  }

  show(q, items) { q.items = items; q.win.send('devices', { id: q.id, kind: q.kind, host: hostOf(q.origin), items: items.map(({ id, name }) => ({ id, name })) }); }

  finish(q, choice) {
    this.open.delete(q.id);
    const item = q.items.find((x) => x.id === choice);
    if (item && q.kind !== 'bluetooth') this.granted.get(q.ses).push({ ...item, kind: q.kind, origin: q.origin });
    q.win.send('devices', { id: q.id, gone: true });
    if (!q.wc.isDestroyed()) q.reply(item?.id);
  }

  answer(win, id, choice) { const q = this.open.get(id); if (q?.win === win) this.finish(q, choice); }
  drop(tab) { for (const q of [...this.open.values()]) if (q.tab === tab) this.finish(q, null); }
  forget(ses, which) { this.granted.set(ses, (this.granted.get(ses) ?? []).filter((g) => !which(g))); }
  /** What a site may use now. */
  of(ses, url) { return (this.granted.get(ses) ?? []).filter((g) => g.origin === originOf(url)).map(({ kind, name }) => ({ kind, name })); }
}

const originOf = (url) => { try { return new URL(url).origin; } catch { return ''; } };
