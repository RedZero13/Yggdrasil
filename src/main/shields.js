import { EventEmitter } from 'node:events';
import { Worker } from 'node:worker_threads';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { FiltersEngine, Request } from '@ghostery/adblocker';
import { procedural } from './procedural.js';
import { LISTS, RESOURCES_URL } from '../shared/filter-lists.js';
import { hostOf, siteOf } from '../shared/url.js';

const WEEK = 7 * 86_400_000;
const GROUPS = Object.keys(LISTS);

/** Decides what to block. Knows nothing about windows or sessions, so another engine host could reuse it. */
export class Shields extends EventEmitter {
  constructor({ settings, sites, added, bundled, cache }) {
    super();
    Object.assign(this, { settings, sites, added, bundled, cache });
    this.engine = null;
    this.seed = randomBytes(32); // New every launch, so canvas noise can't become an identifier itself.
    fs.mkdirSync(cache, { recursive: true });
    this.ready = this.rebuild();
  }

  file(name) {
    const fresh = path.join(this.cache, name);
    return fs.existsSync(fresh) ? fresh : path.join(this.bundled, `${name}.gz`);
  }

  /** Date of the filter lists in use. */
  get updated() {
    try { return fs.statSync(path.join(this.cache, 'ads.txt')).mtimeMs; } catch { /* bundled */ }
    return Date.parse(JSON.parse(fs.readFileSync(path.join(this.bundled, 'snapshot.json'), 'utf8')).date);
  }

  /** Done when the newest rebuild is: one that was overtaken waits for the one that overtook it. */
  rebuild() { return (this.latest = this.compile()); }

  async compile() {
    const run = (this.run = Symbol('run'));
    const groups = GROUPS.filter((g) => (g === 'ai' ? !this.settings.get('ai.show') : this.settings.get(`shields.${g}`)));
    const custom = this.settings.get('shields.custom');
    const added = this.added.active();
    const key = createHash('sha256').update(JSON.stringify([groups, custom, added.map((l) => [l.id, l.at]), this.updated, process.versions.electron, 2])).digest('hex').slice(0, 24);
    const out = path.join(this.cache, `engine-${key}.bin`);
    let bytes;
    try {
      bytes = fs.readFileSync(out);
      this.engine = FiltersEngine.deserialize(new Uint8Array(bytes));
      return;
    } catch { /* not compiled yet, or written by another library version */ }
    try {
      bytes = await new Promise((resolve, reject) => {
        const w = new Worker(new URL('./filter-worker.js', import.meta.url), {
          workerData: { files: groups.map((g) => this.file(`${g}.txt`)), added: added.map((l) => this.added.file(l.id)), resources: this.file('resources.json'), custom, out },
        });
        w.once('message', resolve);
        w.once('error', reject);
        w.once('exit', (code) => reject(new Error(`filter worker exited (${code})`)));
      });
    } catch (err) {
      console.error('Could not compile filters:', err);
      this.emit('failed', err);
      return;
    }
    if (run !== this.run) return this.latest; // A newer rebuild superseded this one.
    this.engine = FiltersEngine.deserialize(bytes);
    for (const f of fs.readdirSync(this.cache)) {
      if (f.startsWith('engine-') && f !== path.basename(out)) fs.rmSync(path.join(this.cache, f), { force: true });
    }
    this.emit('updated');
  }

  async refresh(fetch, { force = false } = {}) {
    if (!force && (!this.settings.get('shields.update') || Date.now() - this.updated < WEEK)) return false;
    const get = async (url) => {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
      return res.text();
    };
    // Download everything before writing anything, so a dropped connection can't leave half a set.
    const texts = await Promise.all(GROUPS.map(async (g) => (await Promise.all(LISTS[g].urls.map(get))).join('\n')));
    const resources = await get(RESOURCES_URL);
    JSON.parse(resources);
    if (texts.some((t) => t.length < 10_000)) throw new Error('Filter list was unexpectedly short');
    GROUPS.forEach((g, i) => fs.writeFileSync(path.join(this.cache, `${g}.txt`), texts[i]));
    fs.writeFileSync(path.join(this.cache, 'resources.json'), resources);
    const all = await this.added.refresh(fetch);
    await this.rebuild();
    return all;
  }

  activeFor(topUrl) {
    return this.settings.get('shields.enabled') && this.sites.get(topUrl).shields !== false;
  }

  request(d, topUrl) {
    return Request.fromRawDetails({
      requestId: String(d.id), tabId: d.webContentsId ?? -1, type: d.resourceType ?? 'other', url: d.url, sourceUrl: topUrl,
    });
  }

  /** @returns {null | {cancel: true} | {redirectURL: string}} */
  check(details, topUrl) {
    if (!this.engine) return null;
    const { match, redirect } = this.engine.match(this.request(details, topUrl));
    if (redirect) return { redirectURL: redirect.dataUrl };
    return match ? { cancel: true } : null;
  }

  csp(details, topUrl) {
    return this.engine?.getCSPDirectives(this.request(details, topUrl));
  }

  /** Hiding rules and scriptlets for a frame. `dom` carries classes, ids and links seen since the last call. */
  cosmetics(url, dom) {
    if (!this.engine || !/^https?:/.test(url)) return null;
    const first = !dom;
    const { styles, scripts, extended } = this.engine.getCosmeticsFilters({
      url, hostname: hostOf(url), domain: siteOf(url), ...dom,
      getBaseRules: first, getInjectionRules: first, getRulesFromHostname: first, getRulesFromDOM: !first, getExtendedRules: first,
    });
    return { styles, scripts, procedural: procedural(extended) };
  }

  noiseSeed(topUrl) {
    return createHmac('sha256', this.seed).update(siteOf(topUrl) || 'none').digest().readUInt32LE(0);
  }
}
