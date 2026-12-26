// Keeps heavy pages in check. Spreadsheets and documents that run for hours leave rubbish that Chromium is slow to
// collect. This asks for a collection when nobody would notice the pause, which never reloads or changes a page.

const MB = 1024 * 1024;
export const HEAVY = 400 * MB; // Below this a clean-up isn't worth its cost.
const GROWTH = 1.35; // Clean again once a page has grown this much since the last time.
const HUGE = 2500 * MB; // Chromium ends a page at about 4 GB of script memory.

/** Sites that save as you type, so typing in one doesn't mean something would be lost. They are still asked first. */
const SAVES_ITSELF = ['docs.google.com', 'sharepoint.com', 'officeapps.live.com', 'onedrive.live.com', 'office.com', 'cloud.microsoft', 'notion.so', 'figma.com', 'airtable.com', 'canva.com', 'quip.com', 'zoho.com', 'zoho.in'];
export const savesItself = (host) => SAVES_ITSELF.some((d) => host === d || host.endsWith(`.${d}`));

/** What to do about one page: 'clean', 'tell' or null. Pure, so it can be tested without a browser. */
export function plan({ bytes, visible, quietFor, hiddenFor, cleanedAt, told }) {
  if (bytes < HEAVY) return null;
  const grown = !cleanedAt || bytes > cleanedAt * GROWTH;
  // In front, wait for a pause long enough that nobody is typing or scrolling.
  if (grown && (visible ? quietFor > 12_000 : hiddenFor > 20_000)) return 'clean';
  if (visible && bytes > HUGE && !told) return 'tell';
  return null;
}

export class Memory {
  constructor(browser) {
    this.browser = browser;
    this.freed = 0;
  }

  start() { this.timer = setInterval(() => this.check().catch((err) => console.warn('Memory:', err.message)), 15_000); }

  async check(now = Date.now()) {
    if (!this.browser.settings.get('efficiency.trim')) return;
    const bytes = new Map(this.browser.usage().tabs.map((t) => [t.id, t.bytes]));
    for (const { tab, win } of [...this.browser.tabsByContents.values()]) {
      if (!tab.view || tab.loading || tab.audible) continue;
      const visible = win.visibleIds().includes(tab.id);
      const size = bytes.get(tab.id) ?? 0;
      const what = plan({ bytes: size, visible, quietFor: now - Math.max(tab.gestureAt ?? 0, tab.at ?? 0), hiddenFor: now - tab.at, cleanedAt: tab.cleanedAt, told: tab.toldHeavy });
      if (what === 'clean') await this.clean(tab);
      else if (what === 'tell') {
        tab.toldHeavy = true;
        win.send('notice', { text: `This page is using ${(size / 1e9).toFixed(1)} GB and may stop working. Save your work, then reload it.`, action: { label: 'Reload', command: 'page.reload' } });
      }
    }
  }

  /** Collects a page's rubbish. @returns bytes freed, or null when developer tools are using the page */
  async clean(tab) {
    const wc = tab.view?.webContents;
    if (!wc || wc.isDestroyed() || wc.isDevToolsOpened() || wc.debugger.isAttached()) return null;
    const size = () => this.browser.usage().tabs.find((t) => t.id === tab.id)?.bytes ?? 0;
    const before = size();
    try {
      wc.debugger.attach('1.3');
      await wc.debugger.sendCommand('HeapProfiler.collectGarbage');
    } catch { return null; } finally { if (!wc.isDestroyed() && wc.debugger.isAttached()) wc.debugger.detach(); }
    await new Promise((r) => { setTimeout(r, 600); }); // The system takes the pages back a moment later.
    const after = size();
    tab.cleanedAt = after || before;
    const freed = Math.max(0, before - after);
    this.freed += freed;
    return freed;
  }

  async cleanAll() {
    let freed = 0;
    for (const { tab } of [...this.browser.tabsByContents.values()]) freed += (await this.clean(tab)) ?? 0;
    return freed;
  }

  stop() { clearInterval(this.timer); }
}
