import { gunzipSync, gzipSync } from 'node:zlib';
import fs from 'node:fs';
import path from 'node:path';
import { DANGERS_URL } from '../shared/filter-lists.js';
import { hostsIn, listed, pack } from '../shared/dangers.js';
import { hostOf } from '../shared/url.js';

const FRESH = 6 * 3_600_000; // Phishing sites live for hours, so a weekly list would miss most of them.

/**
 * Sites known for phishing, scams and malware. The whole list is on this computer, so nobody is asked, or told,
 * about the addresses someone opens.
 */
export class Dangers {
  constructor({ settings, bundled, cache }) {
    Object.assign(this, { settings, bundled, file: path.join(cache, 'dangers.bin') });
    this.trusted = new Set(); // What a person chose to open anyway, until quit.
    this.known = new Map();
    this.load();
  }

  load() {
    for (const file of [this.file, path.join(this.bundled, 'dangers.bin.gz')]) {
      try {
        const bytes = gunzipSync(fs.readFileSync(file));
        this.packed = new Uint32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
        this.known.clear();
        return;
      } catch { /* The next one, then. */ }
    }
    this.packed = new Uint32Array();
  }

  get updated() { try { return fs.statSync(this.file).mtimeMs; } catch { return 0; } }

  /** The listed domain this address belongs to, or null. */
  check(url) {
    if (!this.settings.get('shields.danger')) return null;
    const host = hostOf(url);
    let hit = this.known.get(host);
    if (hit === undefined) {
      if (this.known.size > 5000) this.known.clear();
      this.known.set(host, hit = listed(this.packed, host));
    }
    return hit && !this.trusted.has(hit) ? hit : null;
  }

  async refresh(fetch, { force = false } = {}) {
    if (!this.settings.get('shields.danger') || (!force && (!this.settings.get('shields.update') || Date.now() - this.updated < FRESH))) return;
    const res = await fetch(DANGERS_URL);
    if (!res.ok) throw new Error(`HTTP ${res.status} for the list of dangerous sites`);
    const hosts = hostsIn(await res.text());
    if (hosts.length < 50_000) throw new Error('The list of dangerous sites was unexpectedly short');
    fs.writeFileSync(`${this.file}.tmp`, gzipSync(pack(hosts), { level: 1 }));
    fs.renameSync(`${this.file}.tmp`, this.file);
    this.load();
  }
}
