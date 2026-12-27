// The single source of truth for preferences: defaults, validation and the Settings page all come from here.
import { ENGINES } from './engines.js';
import { INTERFACE } from './language.js';
import { TARGETS, languageName } from './languages.js';
import { SPOKEN } from './speech.js';

export const HOME_MODULES = ['launch', 'updates', 'tasks', 'later', 'note', 'focus', 'clocks', 'shields', 'open', 'recent', 'calendar', 'collections'];

/** What can sit on the right of the toolbar: [id, command, icon, label]. */
export const BAR_BUTTONS = [
  ['watch', 'page.watch', 'bell-ring', 'Watch this page'],
  ['reader', 'page.reader', 'book-open', 'Reading mode'],
  ['speak', 'page.speak', 'volume-1', 'Read page aloud'],
  ['captions', 'page.captions', 'captions', 'Live captions'],
  ['cast', 'page.cast', 'cast', 'Play on a TV'],
  ['dictate', 'page.dictate', 'mic', 'Dictate into a text field'],
  ['later', 'page.later', 'list-plus', 'Save page for later'],
  ['split', 'tab.split', 'columns-2', 'Split view'],
  ['capture', 'page.shot', 'camera', 'Capture the whole page'],
  ['snooze', 'tab.snooze', 'alarm-clock', 'Snooze tab'],
  ['focus', 'focus.toggle', 'leaf', 'Focus session'],
  ['updates', 'open.updates', 'bell', 'Updates'],
  ['downloads', 'open.downloads', 'download', 'Downloads'],
  ['passwords', 'open.passwords', 'key-round', 'Passwords'],
  ['notes', 'open.notes', 'notebook-pen', 'Notes'],
  ['manager', 'open.manager', 'gauge', 'Task manager'],
  ['private', 'window.private', 'hat-glasses', 'New private window'],
  ['devtools', 'page.devtools', 'code', 'Developer tools'],
];

/** Ready-made looks. Each is only a few of the settings below. */
export const PRESETS = [
  ['Spruce', { 'look.hue': 168, 'look.tint': 55, 'look.frame': 'deep' }],
  ['Fjord', { 'look.hue': 245, 'look.tint': 60, 'look.frame': 'deep' }],
  ['Heather', { 'look.hue': 318, 'look.tint': 50, 'look.frame': 'deep' }],
  ['Rowan', { 'look.hue': 24, 'look.tint': 55, 'look.frame': 'deep' }],
  ['Birch', { 'look.hue': 90, 'look.tint': 25, 'look.frame': 'light' }],
  ['Frost', { 'look.hue': 220, 'look.tint': 45, 'look.frame': 'light' }],
  ['Slate', { 'look.hue': 260, 'look.tint': 0, 'look.frame': 'deep' }],
];

const opt = (...pairs) => pairs.map(([value, label]) => ({ value, label }));

export const SECTIONS = [
  { id: 'look', title: 'Appearance', items: [
    { key: 'look.language', type: 'choice', default: 'system', label: 'Language', help: 'Yggdrasil’s own menus and screens. Sites and the parts not yet translated stay as they are.', options: opt(['system', 'Match system'], ...INTERFACE) },
    { key: 'look.theme', type: 'choice', default: 'system', label: 'Theme', options: opt(['system', 'Match system'], ['light', 'Light'], ['dark', 'Dark']) },
    { key: 'look.hue', type: 'hue', default: 168, min: 0, max: 360, label: 'Colour', help: 'Tints the whole browser. A world with its own colour overrides this.' },
    { key: 'look.tint', type: 'range', default: 55, min: 0, max: 100, label: 'Tint strength' },
    { key: 'look.frame', type: 'choice', default: 'deep', label: 'Frame', help: 'The sidebar and toolbar around the page, when the theme is light.', options: opt(['deep', 'Deep'], ['light', 'Light']) },
    { key: 'look.font', type: 'choice', default: 'schibsted', label: 'Typeface', help: 'Atkinson Hyperlegible was drawn by the Braille Institute to keep similar letters apart.', options: opt(['schibsted', 'Schibsted Grotesk'], ['atkinson', 'Atkinson Hyperlegible'], ['system', 'Your system’s own'], ['serif', 'Serif']) },
    { key: 'look.scale', type: 'range', default: 100, min: 80, max: 160, step: 5, unit: '%', label: 'Interface size', help: 'Makes everything outside the page larger or smaller.' },
    { key: 'look.density', type: 'choice', default: 'regular', label: 'Density', options: opt(['compact', 'Compact'], ['regular', 'Regular'], ['roomy', 'Roomy']) },
    { key: 'look.radius', type: 'range', default: 12, min: 0, max: 20, label: 'Corner radius', help: 'At zero, pages run edge to edge.' },
    { key: 'look.contrast', type: 'toggle', default: false, label: 'Higher contrast', help: 'Darker text and visible borders. Turns on by itself if your system asks for it.' },
    { key: 'look.still', type: 'toggle', default: false, label: 'No animation', help: 'Turns on by itself if your system asks for reduced motion.' },
    { key: 'bar.items', type: 'buttons', default: ['watch', 'split', 'capture'], label: 'Toolbar buttons', help: 'Everything is also in the main menu and the command bar.' },
    { key: 'look.css', type: 'text', default: '', label: 'Interface CSS', help: 'Restyles the browser itself. Applies as you type.', placeholder: '.tab { font-weight: 600 }' },
  ] },
  { id: 'tabs', title: 'Tabs and layout', items: [
    { key: 'tabs.position', type: 'choice', default: 'left', label: 'Tab strip', options: opt(['left', 'Left'], ['right', 'Right'], ['top', 'Top']) },
    { key: 'tabs.width', type: 'range', default: 264, min: 200, max: 440, label: 'Sidebar width' },
    { key: 'tabs.rail', type: 'toggle', default: false, label: 'Collapse the sidebar to icons' },
    { key: 'tabs.marks', type: 'toggle', default: false, label: 'Bookmarks bar', help: 'Your bookmarks and their folders in a row under the address.' },
    { key: 'tabs.swipe', type: 'toggle', default: true, label: 'Swipe between pages', help: 'On a Mac, two fingers sideways on the trackpad go back and forward.' },
    { key: 'tabs.restore', type: 'toggle', default: true, label: 'Reopen tabs at launch', help: 'Restored tabs stay asleep until you open them.' },
    { key: 'tabs.nextTo', type: 'toggle', default: true, label: 'Open new tabs next to the current one' },
  ] },
  { id: 'home', title: 'Home', items: [
    { key: 'home.clock', type: 'choice', default: '24', label: 'Clock', options: opt(['24', '24-hour'], ['12', '12-hour'], ['off', 'Hidden']) },
    { key: 'home.name', type: 'line', default: '', label: 'Your name', help: 'Only for the greeting. It stays on this computer.', placeholder: 'What should Home call you?' },
    { key: 'home.scene', type: 'choice', default: 'tree', label: 'Background', help: 'Each world grows its own tree. Open pages hang in its branches, and the sites you keep are its roots.', options: opt(['tree', 'World tree'], ['plain', 'Plain'], ['picture', 'Your picture']) },
    { key: 'home.settled', type: 'toggle', default: false, label: 'Has seen how to import', hidden: true },
    { key: 'home.clocks', type: 'zones', default: ['Asia/Kolkata', 'Europe/London', 'America/New_York'], label: 'World clocks', hidden: true },
    { key: 'home.modules', type: 'modules', default: [
      { id: 'launch', wide: true },
      { id: 'updates', wide: true }, { id: 'tasks', wide: true },
      { id: 'later', wide: true },
      { id: 'note', wide: true }, { id: 'focus', wide: false }, { id: 'clocks', wide: false },
      { id: 'open', wide: true }, { id: 'shields', wide: false }, { id: 'recent', wide: false },
    ], label: 'Panels', hidden: true },
    { key: 'home.widgets', type: 'names', default: [], label: 'Widgets on the phone’s Home', hidden: true },
  ] },
  { id: 'notify', title: 'Notifications', items: [
    { key: 'notify.system', type: 'toggle', default: true, label: 'Show system notifications', help: 'For watched pages, sites you follow, reminders and snoozed tabs. Held back during a focus session. Everything is kept in Updates either way.' },
    { key: 'notify.sound', type: 'toggle', default: false, label: 'Play a sound' },
    { key: 'push.on', type: 'toggle', default: true, label: 'Let sites send notifications while they’re closed', help: 'While Yggdrasil is running, once you’ve allowed a site. Messages come through Mozilla’s push service, as in Firefox. They’re encrypted, so it can’t read them. Nothing connects to it until a site asks.' },
    { key: 'push.stay', type: 'toggle', default: false, label: 'Keep listening after the last window closes', help: 'Yggdrasil then stays in the tray until you quit it. On a Mac it always stays in the Dock.', when: ['push.on', true] },
    { key: 'push.server', type: 'line', default: '', label: 'Push service', placeholder: 'wss://push.services.mozilla.com/', help: 'Or one of your own that speaks the same protocol, like autopush.', when: ['push.on', true] },
    { key: 'stay.login', type: 'toggle', default: false, label: 'Start with the computer', help: 'Without a window, so the sites below can tell you about messages. For sites that send notifications, turn on “Keep listening” too.' },
  ] },
  { id: 'search', title: 'Search', items: [
    { key: 'search.engine', type: 'engine', default: 'duckduckgo', label: 'Default search engine' },
    { key: 'search.hints', type: 'toggle', default: false, label: 'Suggest searches as I type', help: 'Sends what you type in the command bar to your search engine, letter by letter, without cookies. Never in private windows.' },
    { key: 'search.custom', type: 'text', default: '', label: 'Custom engines', help: 'One per line: shortcut, name, address with %s for the query. Use with !shortcut.', placeholder: 'so StackOverflow https://stackoverflow.com/search?q=%s' },
  ] },
  { id: 'shields', title: 'Shields', items: [
    { key: 'shields.enabled', type: 'toggle', default: true, label: 'Shields', help: 'Master switch. You can also turn shields off for one site from the address bar.' },
    { key: 'shields.ads', type: 'toggle', default: true, label: 'Block ads and malware domains' },
    { key: 'shields.trackers', type: 'toggle', default: true, label: 'Block trackers' },
    { key: 'shields.annoyances', type: 'toggle', default: true, label: 'Hide cookie banners and nags' },
    { key: 'shields.cookies', type: 'toggle', default: true, label: 'Block third-party cookies' },
    { key: 'shields.fingerprint', type: 'toggle', default: true, label: 'Resist fingerprinting', help: 'Adds noise to what canvases and sound give away, reports generic hardware, and hides battery and connection details.' },
    { key: 'shields.danger', type: 'toggle', default: true, label: 'Warn about dangerous sites', help: 'Phishing, scams and malware. The list is refreshed every six hours and kept on this computer, so nobody learns which sites you open.' },
    { key: 'shields.https', type: 'toggle', default: true, label: 'Upgrade to HTTPS', help: 'Asks before falling back to an unencrypted page.' },
    { key: 'shields.params', type: 'toggle', default: true, label: 'Remove tracking parameters from links' },
    { key: 'shields.popups', type: 'toggle', default: true, label: 'Block pop-ups you didn’t click for' },
    { key: 'shields.update', type: 'toggle', default: true, label: 'Refresh filter lists weekly', help: 'Downloads from GitHub. A bundled copy is used otherwise.' },
    { key: 'shields.custom', type: 'text', default: '', label: 'My filters', help: 'Rules of your own, one per line, in uBlock Origin or Adblock Plus syntax. A whole list pasted here is added below.', placeholder: '||annoying.example^\nnews.example##.newsletter' },
  ] },
  { id: 'ai', title: 'AI and translation', items: [
    { key: 'ai.show', type: 'toggle', default: false, label: 'AI features and AI answers', help: 'Off hides AI answers and chat buttons on search engines and other sites, and switches off the engine’s own AI functions, which sites could otherwise use. On leaves all of it in place. Yggdrasil never sends your pages to an AI either way.' },
    { key: 'translate.on', type: 'toggle', default: true, label: 'Translate pages on this computer', help: 'Offers a button in the address bar when a page is in a language you don’t use. The page stays here. Each language is downloaded once, when you first ask for it.' },
    { key: 'translate.to', type: 'choice', default: 'auto', label: 'Translate into', when: ['translate.on', true], options: opt(['auto', 'My computer’s language'], ...TARGETS.map((c) => [c, languageName(c)]).sort((x, y) => x[1].localeCompare(y[1]))) },
  ] },
  { id: 'privacy', title: 'Privacy', items: [
    { key: 'privacy.history', type: 'toggle', default: true, label: 'Remember history', help: 'Stored only on this computer.' },
    { key: 'privacy.clear', type: 'toggle', default: false, label: 'Clear browsing data when I quit', help: 'Cookies, cache, site storage, history and open tabs.' },
    { key: 'privacy.gpc', type: 'toggle', default: true, label: 'Tell sites not to sell or share my data', help: 'Sends Global Privacy Control.' },
    { key: 'privacy.webrtc', type: 'toggle', default: true, label: 'Hide local IP addresses in calls' },
    { key: 'media.drm', type: 'toggle', default: false, label: 'Play protected video', help: 'Netflix, Spotify and similar services need Widevine, a closed-source module. Turning this on downloads it from Google, keeps it updated, and needs a restart.' },
    { key: 'privacy.devices', type: 'toggle', default: true, label: 'Let sites ask for USB, Bluetooth and serial devices', help: 'A site only learns about the one you pick, and loses it when you quit.' },
    { key: 'privacy.dns', type: 'choice', default: 'automatic', label: 'Encrypted DNS', options: opt(['off', 'Off'], ['automatic', 'When available'], ['quad9', 'Quad9'], ['mullvad', 'Mullvad'], ['cloudflare', 'Cloudflare'], ['custom', 'Custom']) },
    { key: 'privacy.dnsUrl', type: 'line', default: '', label: 'Custom DNS server', placeholder: 'https://dns.example/dns-query', when: ['privacy.dns', 'custom'] },
  ] },
  { id: 'passwords', title: 'Passwords and forms', items: [
    { key: 'passwords.where', type: 'choice', default: 'here', label: 'Keep passwords in', help: 'With another manager, Yggdrasil fills and saves there and keeps no copy.', options: opt(['here', 'Yggdrasil'], ['1password', '1Password'], ['bitwarden', 'Bitwarden'], ['other', 'Another manager’s extension']) },
    { key: 'passwords.save', type: 'toggle', default: true, label: 'Offer to save passwords', help: 'Never offered in private windows.' },
    { key: 'passwords.phone', type: 'toggle', default: true, label: 'Use passkeys kept on a phone', help: 'When a site asks for a passkey you can use one from iCloud, Google or another app on your phone: scan a code, with Bluetooth on. For Macs. Windows has its own window for this. Reload open pages after changing this.' },
    { key: 'forms.fill', type: 'toggle', default: true, label: 'Fill in addresses and cards', help: 'Kept in Yggdrasil’s own encrypted store. A page gets nothing until you pick one.' },
    { key: 'forms.save', type: 'toggle', default: true, label: 'Offer to save addresses and cards', help: 'Never in private windows. The security code on a card is never saved.' },
    { key: 'forms.spelling', type: 'toggle', default: true, label: 'Check spelling as I type', help: 'Done on this computer. Right-click a marked word for suggestions.' },
    { key: 'forms.languages', type: 'line', default: '', label: 'Languages to check', placeholder: 'en-GB, hi, fr', help: 'On a Mac, macOS decides. Elsewhere English is built in, and other dictionaries are downloaded once from Google’s servers.', when: ['forms.spelling', true] },
    { key: 'passwords.lock', type: 'choice', default: 15, label: 'Lock after inactivity', help: 'With a master password or another manager. Passwords also lock when the screen does.', options: opt([5, '5 minutes'], [15, '15 minutes'], [60, '1 hour'], [0, 'When I quit']) },
  ] },
  { id: 'notes', title: 'Notes', items: [
    { key: 'notes.lock', type: 'choice', default: 15, label: 'Lock notes after inactivity', help: 'Once notes have a password of their own, which you set in Notes. They also lock when the screen does.', options: opt([1, '1 minute'], [5, '5 minutes'], [15, '15 minutes'], [60, '1 hour'], [0, 'When I quit']) },
  ] },
  { id: 'sync', title: 'Sync', items: [
    { key: 'sync.bookmarks', type: 'toggle', default: true, label: 'Bookmarks, collections and saved for later' },
    { key: 'sync.tasks', type: 'toggle', default: true, label: 'Tasks and the note' },
    { key: 'sync.tabs', type: 'toggle', default: true, label: 'Open tabs', help: 'So you can pick them up on another device. Never from private windows.' },
    { key: 'sync.settings', type: 'toggle', default: true, label: 'Look, Home and reading settings', help: 'Privacy and security settings always stay with each device.' },
    { key: 'sync.apps', type: 'toggle', default: true, label: 'Reading places and lists from apps' },
    { key: 'sync.history', type: 'toggle', default: false, label: 'History', help: 'The last 60 days. Clearing it here clears it on your other devices too.' },
    { key: 'sync.notes', type: 'toggle', default: false, label: 'Notes, memos and journal', help: 'Only while they’re unlocked. The password for them belongs to this computer. Other computers use their own, and phones their screen lock.' },
    { key: 'sync.passwords', type: 'toggle', default: false, label: 'Passwords, addresses and cards', help: 'Only between computers with a system keychain, and only while Yggdrasil keeps them.' },
  ] },
  { id: 'import', title: 'Import', items: [] },
  { id: 'profiles', title: 'Profiles', items: [] },
  { id: 'extensions', title: 'Extensions', items: [
    { key: 'extensions.update', type: 'toggle', default: true, label: 'Update extensions automatically', help: 'Asks the Chrome Web Store about the extensions you have. Updates that want more access wait for you.' },
  ] },
  { id: 'efficiency', title: 'Efficiency', items: [
    { key: 'efficiency.sleep', type: 'choice', default: 30, label: 'Put unused tabs to sleep', help: 'Frees their memory. Pinned tabs, tabs playing sound and tabs with unsaved typing stay awake.', options: opt([0, 'Never'], [5, 'After 5 minutes'], [15, 'After 15 minutes'], [30, 'After 30 minutes'], [120, 'After 2 hours']) },
    { key: 'efficiency.limit', type: 'choice', default: 0, label: 'Memory limit', help: 'Above this, the tabs you used longest ago go to sleep first.', options: opt([0, 'No limit'], [1, '1 GB'], [2, '2 GB'], [4, '4 GB'], [8, '8 GB']) },
    { key: 'efficiency.trim', type: 'toggle', default: true, label: 'Rein in heavy pages', help: 'Clears out memory that big documents and spreadsheets leave behind, when you aren’t using them. Pages aren’t reloaded.' },
    { key: 'efficiency.battery', type: 'toggle', default: true, label: 'Save power on battery', help: 'Tabs sleep twice as soon, and pages are watched half as often.' },
    { key: 'efficiency.awake', type: 'text', default: '', label: 'Never sleep these sites', placeholder: 'mail.example.com' },
    { key: 'efficiency.gpu', type: 'toggle', default: true, label: 'Hardware acceleration', help: 'Takes effect after a restart.' },
  ] },
  { id: 'focus', title: 'Focus', items: [
    { key: 'focus.minutes', type: 'range', default: 25, min: 5, max: 120, step: 5, label: 'Session length', unit: 'min' },
    { key: 'focus.sites', type: 'text', default: 'facebook.com\ninstagram.com\nreddit.com\ntiktok.com\nx.com\nyoutube.com', label: 'Sites to hold back during a session' },
  ] },
  { id: 'reader', title: 'Reading mode', items: [
    { key: 'reader.size', type: 'range', default: 19, min: 12, max: 48, unit: 'px', label: 'Text size' },
    { key: 'reader.font', type: 'choice', default: 'serif', label: 'Typeface', options: opt(['serif', 'Serif'], ['sans', 'Sans serif'], ['clear', 'Atkinson Hyperlegible'], ['mono', 'Monospaced']) },
    { key: 'reader.width', type: 'choice', default: 'medium', label: 'Column width', options: opt(['narrow', 'Narrow'], ['medium', 'Medium'], ['wide', 'Wide'], ['full', 'Full width']) },
    { key: 'reader.lines', type: 'choice', default: 'normal', label: 'Line spacing', options: opt(['tight', 'Tight'], ['normal', 'Normal'], ['loose', 'Loose']) },
    { key: 'reader.letters', type: 'choice', default: 'normal', label: 'Letter spacing', options: opt(['normal', 'Normal'], ['wide', 'Wide'], ['wider', 'Wider']) },
    { key: 'reader.theme', type: 'choice', default: 'auto', label: 'Page colour', options: opt(['auto', 'Match Yggdrasil'], ['light', 'Paper'], ['sepia', 'Sepia'], ['dark', 'Dark'], ['black', 'Black']) },
    { key: 'reader.line', type: 'toggle', default: false, label: 'Line focus', help: 'Dims everything but a few lines, to help keep your place.' },
    { key: 'reader.pictures', type: 'toggle', default: true, label: 'Show pictures' },
    { key: 'reader.links', type: 'toggle', default: true, label: 'Show links' },
    { key: 'reader.beside', type: 'toggle', default: false, label: 'Open beside the page', help: 'Keeps the original page in view next to the text.' },
  ] },
  { id: 'speak', title: 'Read aloud', items: [
    { key: 'speak.rate', type: 'range', default: 100, min: 50, max: 250, step: 10, unit: '%', label: 'Speed' },
    { key: 'speak.voice', type: 'voice', default: '', label: 'Voice', help: 'Only voices that work without the internet are offered.' },
  ] },
  { id: 'speech', title: 'Captions and dictation', items: [
    { key: 'speech.language', type: 'choice', default: 'auto', label: 'Language spoken', help: 'Speech is understood on this computer. Each language is downloaded once, when it’s first needed: 105 to 155 MB for English, German, Spanish, French and Portuguese. The others share one model of 290 MB, which is slower and doesn’t add punctuation.', options: opt(['auto', 'My computer’s language'], ...SPOKEN.map((c) => [c, languageName(c)]).sort((x, y) => x[1].localeCompare(y[1]))) },
    { key: 'speech.size', type: 'choice', default: 'medium', label: 'Size of captions', options: opt(['small', 'Small'], ['medium', 'Medium'], ['large', 'Large'], ['huge', 'Very large']) },
    { key: 'speech.place', type: 'choice', default: 'bottom', label: 'Captions appear at the', options: opt(['bottom', 'Bottom of the page'], ['top', 'Top of the page']) },
    { key: 'speech.sites', type: 'toggle', default: true, label: 'Let sites offer dictation', help: 'For microphone buttons on sites. Each site asks first and gets the words, not the sound.' },
  ] },
  { id: 'cast', title: 'TV', items: [
    { key: 'cast.on', type: 'toggle', default: true, label: 'Play on a TV', help: 'Chromecast and Google TV, most televisions that play videos from the network, and AirPlay on a Mac. Yggdrasil only looks for them while the list is open.' },
  ] },
  { id: 'downloads', title: 'Downloads', items: [
    { key: 'downloads.ask', type: 'toggle', default: false, label: 'Ask where to save each file' },
  ] },
  { id: 'updates', title: 'Updates', items: [
    { key: 'updates.auto', type: 'toggle', default: true, label: 'Update automatically', help: 'Downloads new versions from GitHub and installs them when you quit. Security fixes arrive this way, so leave it on.' },
    { key: 'updates.channel', type: 'choice', default: 'video', label: 'When protected video and security fixes compete', options: opt(['video', 'Keep protected video'], ['fixes', 'Newest fixes first']), help: 'Streaming services only play on a special build of the engine, which gets Chromium’s fixes later. Newest fixes first uses the standard engine: fixes come sooner, but Netflix, Spotify and similar services won’t play. Switching downloads the other build, keeps everything you have, and can be undone.' },
  ] },
  { id: 'keys', title: 'Shortcuts', items: [
    { key: 'keys.map', type: 'keymap', default: {}, label: 'Shortcuts', hidden: true },
  ] },
  { id: 'about', title: 'About', items: [] },
];

export const SCHEMA = Object.fromEntries(SECTIONS.flatMap((s) => s.items).map((i) => [i.key, i]));
export const DEFAULTS = Object.fromEntries(Object.values(SCHEMA).map((i) => [i.key, i.default]));

/** Lets a suite add panels to Home and buttons to the toolbar's choices: [id, the panel it follows, whether it's wide]. One that follows nothing is only offered. */
export function addModules({ home = [], buttons = [] }) {
  for (const [id, after, wide] of home) {
    if (HOME_MODULES.includes(id)) continue;
    if (!after) { HOME_MODULES.push(id); continue; }
    HOME_MODULES.splice(HOME_MODULES.indexOf(after) + 1, 0, id);
    const list = DEFAULTS['home.modules'];
    list.splice(list.findIndex((m) => m.id === after) + 1, 0, { id, wide });
  }
  for (const b of buttons) if (!BAR_BUTTONS.some(([id]) => id === b[0])) BAR_BUTTONS.push(b);
}

const isZone = (timeZone) => { try { return !!new Intl.DateTimeFormat('en', { timeZone }); } catch { return false; } };

/** Returns true if `value` is acceptable for `key`. Guards IPC, imports and hand-edited files alike. */
export function isValid(key, value) {
  const s = SCHEMA[key];
  if (!s) return false;
  switch (s.type) {
    case 'toggle': return typeof value === 'boolean';
    case 'choice': return s.options.some((o) => o.value === value);
    case 'range': case 'hue': return Number.isFinite(value) && value >= s.min && value <= s.max;
    case 'text': return typeof value === 'string' && value.length < 200_000;
    case 'line': case 'voice': return typeof value === 'string' && value.length < 2000;
    case 'buttons': return Array.isArray(value) && value.every((id) => BAR_BUTTONS.some((b) => b[0] === id)) && new Set(value).size === value.length;
    case 'zones': return Array.isArray(value) && value.length <= 12 && value.every((z) => typeof z === 'string' && isZone(z));
    case 'engine': return typeof value === 'string' && (value.startsWith('custom:') || ENGINES.some((e) => e.id === value));
    case 'modules': return Array.isArray(value) && value.every((m) => HOME_MODULES.includes(m?.id) && typeof m.wide === 'boolean')
      && new Set(value.map((m) => m.id)).size === value.length;
    case 'names': return Array.isArray(value) && value.length <= 40 && value.every((v) => /^[a-z-]{1,24}$/.test(v)) && new Set(value).size === value.length;
    case 'keymap': return !!value && typeof value === 'object' && !Array.isArray(value) && Object.values(value).every((v) => typeof v === 'string');
    default: return false;
  }
}
