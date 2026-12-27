import { desktopCapturer, webContents } from 'electron';
import { randomUUID } from 'node:crypto';
import { hostOf } from '../shared/url.js';

const SIZE = { width: 320, height: 200 };

/** Sharing a screen, a window or a tab. Nothing is ever shared without being picked here, or in macOS's own picker. */
export class Share {
  constructor(tabFor) { this.tabFor = tabFor; this.open = new Map(); }

  attach(ses) {
    // macOS 15 has a picker that needs no permission to record the screen. Tests look at ours, which older ones use.
    ses.setDisplayMediaRequestHandler((request, reply) => {
      this.ask(request).then((picked) => { try { reply(picked ?? {}); } catch { /* It was refused, which Electron says by throwing. */ } }, (err) => { console.warn('Sharing:', err.message); try { reply({}); } catch { /* The same. */ } });
    }, { useSystemPicker: !process.env.YGG_OWN_PICKER });
  }

  async ask({ frame, userGesture, audioRequested }) {
    const wc = frame && webContents.fromFrame(frame);
    const owner = wc && this.tabFor(wc);
    if (!owner || !userGesture || !owner.win.visibleIds().includes(owner.tab.id)) return null;
    const { win, tab } = owner;
    const tabs = win.tabs.filter((t) => t.view && t.id !== tab.id && /^https?:/.test(t.url));
    const [sources, pictures] = await Promise.all([
      // While macOS asks whether screens may be recorded this gives no answer, and tabs can be shared without it.
      Promise.race([desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: SIZE }).catch(() => []), new Promise((r) => { setTimeout(r, 4000, []); })]),
      // A tab that isn't on screen may never give its picture. Then it's offered without one.
      Promise.all(tabs.map((t) => Promise.race([t.view.webContents.capturePage().then((i) => (i.isEmpty() ? null : i.resize({ width: SIZE.width }).toDataURL()), () => null), new Promise((r) => { setTimeout(r, 1500, null); })]))),
    ]);
    const id = randomUUID();
    const kind = (s) => (s.id.startsWith('screen') ? 'screen' : 'window');
    const items = [
      ...sources.map((s) => ({ id: s.id, kind: kind(s), name: s.name, picture: s.thumbnail.isEmpty() ? null : s.thumbnail.toDataURL(), sound: process.platform === 'win32' && kind(s) === 'screen' })),
      ...tabs.map((t, i) => ({ id: `tab:${t.id}`, kind: 'tab', name: t.title || hostOf(t.url), picture: pictures[i], icon: t.icon, url: t.url, sound: true })),
    ];
    const choice = await new Promise((done) => {
      this.open.set(id, { done, win, tab });
      win.send('share', { id, host: hostOf(wc.getURL()), items, sound: audioRequested });
    });
    this.open.delete(id);
    const item = items.find((x) => x.id === choice?.item);
    if (!item || wc.isDestroyed()) return null;
    const video = item.kind === 'tab' ? win.get(item.id.slice(4))?.view?.webContents.mainFrame : sources.find((s) => s.id === item.id);
    if (!video) return null;
    return { video, ...(audioRequested && choice.sound === true && item.sound && { audio: item.kind === 'tab' ? video : 'loopback' }) };
  }

  answer(win, id, choice) { const q = this.open.get(id); if (q?.win === win) q.done(choice); }
  /** The page went away, or its window did. */
  drop(tab) { for (const [, q] of this.open) if (q.tab === tab) q.done(null); }
}
