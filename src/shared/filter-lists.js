const P = 'https://raw.githubusercontent.com/ghostery/adblocker/master/packages/adblocker/assets';
const u = (n) => `${P}/ublock-origin/${n}.txt`;

/** Filter lists by group. Each group maps to one switch in Settings → Shields. */
export const LISTS = {
  ads: {
    title: 'Ads and malware',
    urls: [`${P}/easylist/easylist.txt`, `${P}/peter-lowe/serverlist.txt`, u('badware'), u('filters-2020'), u('filters-2021'),
      u('filters-2022'), u('filters-2023'), u('filters-2024'), u('filters'), u('quick-fixes'), u('resource-abuse'), u('unbreak')],
  },
  trackers: { title: 'Trackers', urls: [`${P}/easylist/easyprivacy.txt`, u('privacy')] },
  annoyances: {
    title: 'Cookie banners and nags',
    urls: [`${P}/easylist/easylist-cookie.txt`, u('annoyances-others'), u('annoyances-cookies')],
  },
  ai: { title: 'AI answers', urls: ['https://raw.githubusercontent.com/uBlockOrigin/uAssetsCDN/main/thirdparties/easylist-ai.txt'] },
};
export const RESOURCES_URL = `${P}/ublock-origin/resources.json`;

/** Phishing, scams and malware: HaGeZi's Threat Intelligence Feeds, which draws on some thirty public sources. */
export const DANGERS_URL = 'https://raw.githubusercontent.com/hagezi/dns-blocklists/main/adblock/tif.medium.txt';

/** Lists people often add that a switch above already covers. */
export const BUILT_IN = { EasyList: 'ads', EasyPrivacy: 'trackers', 'Easylist Cookie List': 'annoyances' };

export const listTitle = (text) => /^[!#]\s*Title:\s*(.+)$/mi.exec(text.slice(0, 5000))?.[1].trim().slice(0, 80) ?? '';
export const ruleCount = (text) => text.split('\n').reduce((n, l) => n + (/^\s*(!|\[|#(\s|$)|$)/.test(l) ? 0 : 1), 0);
export const isWebPage = (text) => /^\s*<(!doctype|html|\?xml|head|body)/i.test(text);
/** True for a whole published list, as opposed to a few rules of one's own. */
export const isWholeList = (text) => text.length > 20_000 || /^\s*\[(adblock|ublock)/i.test(text) || !!listTitle(text);
