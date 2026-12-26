/** What the browser process last told us. Read-only here; changes go through call(). */
export const app = { state: null, settings: null, saved: null, downloads: [], commands: [], engines: [], dark: false, section: {}, updates: {}, drm: {}, watch: { unread: 0, items: [], pages: [], feeds: [] }, suite: null, picture: 0, webapps: [] };
export const call = (method, ...args) => window.ygg.call(method, ...args);
