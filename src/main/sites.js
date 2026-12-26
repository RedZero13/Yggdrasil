import { siteOf } from '../shared/url.js';

const EMPTY = Object.freeze({});

/** Per-site choices: shields, zoom, custom CSS, permissions. Keyed by registrable domain. */
export class Sites {
  constructor(store) { this.store = store; }

  get(url) {
    const site = siteOf(url);
    return (site && Object.hasOwn(this.store.data, site) && this.store.data[site]) || EMPTY;
  }

  /** Merge `patch`; undefined values are removed. */
  set(url, patch) {
    const site = siteOf(url);
    if (!site) return;
    const next = { ...this.get(url), ...patch };
    for (const k of Object.keys(next)) if (next[k] === undefined) delete next[k];
    if (Object.keys(next).length) this.store.data[site] = next;
    else delete this.store.data[site];
    this.store.save();
  }
}
