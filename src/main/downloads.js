import { app, shell } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export class Downloads {
  constructor(store, settings, onChange) {
    Object.assign(this, { store, settings, onChange });
    this.live = new Map();
    for (const d of store.data) if (d.state === 'progressing') d.state = 'interrupted';
  }

  /** Private downloads are listed only while they run and are never written to disk. */
  list() { return [...[...this.live.values()].filter((l) => l.isPrivate).map((l) => l.entry), ...this.store.data]; }

  track(item, isPrivate, win) {
    if (!this.settings.get('downloads.ask') && !this.askNext) item.setSavePath(this.newPath(item.getFilename()));
    this.askNext = false; // “Save link as” asks once.
    const entry = { id: randomUUID(), name: item.getFilename(), url: item.getURL(), path: '', state: 'progressing', got: 0, size: item.getTotalBytes(), at: Date.now() };
    this.live.set(entry.id, { item, entry, isPrivate });
    if (!isPrivate) { this.store.data.unshift(entry); this.store.data.splice(500); }
    const update = (state) => {
      Object.assign(entry, { path: item.getSavePath(), got: item.getReceivedBytes(), size: item.getTotalBytes(), state });
      if (entry.path) entry.name = path.basename(entry.path);
      if (!isPrivate) this.store.save();
      this.onChange();
    };
    item.on('updated', (_e, state) => update(item.isPaused() ? 'paused' : state));
    item.once('done', (_e, state) => {
      update(state);
      this.live.delete(entry.id);
      this.onChange();
      if (state === 'completed' && process.platform === 'darwin') app.dock?.downloadFinished(entry.path);
      if (state === 'completed') win?.send('notice', { text: `Downloaded ${entry.name}`, action: { label: 'Show', download: entry.id } });
      else if (state === 'interrupted') win?.send('notice', { text: `${entry.name} didn’t finish downloading.` });
    });
    win?.send('notice', { text: `Downloading ${entry.name}` });
    update('progressing');
  }

  /** How far all of them are, for the Dock or taskbar: 0 to 1, more than 1 when a size isn't known, or -1 for nothing. */
  progress() {
    const all = [...this.live.values()].map((l) => l.entry);
    if (!all.length) return -1;
    if (all.some((e) => !e.size)) return 2;
    return all.reduce((n, e) => n + e.got, 0) / all.reduce((n, e) => n + e.size, 0);
  }

  /** A new file in the downloads folder, which never replaces an old one. */
  newPath(filename) {
    const dir = app.getPath('downloads');
    fs.mkdirSync(dir, { recursive: true });
    const { name, ext } = path.parse(path.basename(filename) || 'download');
    let file = path.join(dir, `${name}${ext}`);
    for (let i = 1; fs.existsSync(file); i++) file = path.join(dir, `${name} (${i})${ext}`);
    return file;
  }

  /** Lists a file that Yggdrasil made itself. */
  record(file, url, isPrivate) {
    const size = fs.statSync(file).size;
    const entry = { id: randomUUID(), name: path.basename(file), url, path: file, state: 'completed', got: size, size, at: Date.now() };
    if (!isPrivate) { this.store.data.unshift(entry); this.store.save(); this.onChange(); }
    return entry;
  }

  act(id, what) {
    const live = this.live.get(id)?.item;
    const entry = this.list().find((d) => d.id === id);
    if (what === 'cancel') live?.cancel();
    else if (what === 'pause') live?.pause();
    else if (what === 'resume') live?.resume();
    else if (what === 'show' && entry?.path) shell.showItemInFolder(entry.path);
    else if (what === 'open' && entry?.state === 'completed') return shell.openPath(entry.path);
    else if (what === 'forget' && !live) { this.store.data = this.store.data.filter((d) => d.id !== id); this.store.save(); this.onChange(); }
    return undefined;
  }
}
