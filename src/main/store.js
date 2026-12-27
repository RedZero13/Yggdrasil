import fs from 'node:fs';
import path from 'node:path';
import { kind, mend } from '../shared/mend.js';

/** A JSON document on disk: read once, written atomically and lazily, readable only by the user. */
export class Store {
  constructor(file, fallback) {
    this.file = file;
    this.data = structuredClone(fallback);
    this.lost = true; // Until it's read. Sync has to know that things are missing because the file is, not because someone deleted them.
    try {
      const read = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (kind(read) !== kind(fallback)) throw new Error('Not what was written');
      this.data = mend(read, fallback);
      this.lost = false;
    } catch (err) {
      // Keep a damaged file for recovery rather than silently overwriting it.
      if (err.code !== 'ENOENT') { try { fs.renameSync(file, `${file}.damaged`); } catch { /* nothing to keep */ } }
    }
  }

  save(soon = 500) {
    this.timer ??= setTimeout(() => this.flush(), soon);
  }

  flush() {
    if (!this.timer) return;
    clearTimeout(this.timer);
    this.timer = null;
    const tmp = `${this.file}.tmp`;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const f = fs.openSync(tmp, 'w', 0o600);
      try { fs.writeFileSync(f, JSON.stringify(this.data)); fs.fsyncSync(f); } finally { fs.closeSync(f); } // On the disk before it takes the old one's place: a power cut leaves one or the other.
      fs.renameSync(tmp, this.file);
    } catch (err) { // A full disk, say. What's there stays, and this is tried again until it fits.
      if (!this.failed) console.error(`Couldn’t save ${path.basename(this.file)}: ${err.message}`);
      this.failed = true;
      this.save(5000);
      return;
    }
    this.failed = false;
  }
}
