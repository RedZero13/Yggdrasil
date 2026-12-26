import fs from 'node:fs';
import path from 'node:path';

/** A JSON document on disk: read once, written atomically and lazily, readable only by the user. */
export class Store {
  constructor(file, fallback) {
    this.file = file;
    this.data = structuredClone(fallback);
    try {
      this.data = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (err) {
      // Keep a damaged file for recovery rather than silently overwriting it.
      if (err.code !== 'ENOENT') { try { fs.renameSync(file, `${file}.damaged`); } catch { /* nothing to keep */ } }
    }
  }

  save() {
    this.timer ??= setTimeout(() => this.flush(), 500);
  }

  flush() {
    if (!this.timer) return;
    clearTimeout(this.timer);
    this.timer = null;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }
}
