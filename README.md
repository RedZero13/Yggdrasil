# Yggdrasil

**Connecting to the worlds.** A private, efficient Chromium browser with a command centre for a home screen and very little chrome anywhere else.

![The Home screen: a tree with the open pages hanging in it, growing from the command field, with kept sites at its roots](docs/home.png)

Made by [Terratales Media Entertainment Private Limited](https://terratalesmedia.world/). Why it looks and works the way it does is in [docs/DESIGN.md](docs/DESIGN.md).

## Run it

```sh
npm install
npm start          # run from source
npm run lint
npm test           # unit and end-to-end tests (on a headless Linux box: xvfb-run -a npm test)
npm run dist       # installers for the system you're on
```

Needs Node 22 or later. Set `YGG_PROFILE=/some/folder` to use a separate profile.

## What it does

**Command centre.** Home grows from one command field. The pages you have open hang in the tree above it and the sites you keep are at its roots. Below are panels for updates, tasks, saved pages and snoozed tabs, a note, a focus timer, world clocks, memory and shields. Under the greeting is what needs you today: unread updates, tasks due, tabs coming back. Choose Arrange to move, resize or hide panels, and Settings, Home for a plain background or your own picture. The command field searches, opens addresses, does sums, adds tasks with a time (`+call Sam tomorrow 3pm`), searches open tabs (`@`), runs commands (`>`) and uses search shortcuts (`!w`). `Ctrl/Cmd+K` opens the same field over any page.

**Updates.** Watch any page, or one part of it (right-click, Watch this part), and Yggdrasil tells you when it changes and what changed: any change, a price going down, or some words appearing or going. It uses your own sign-in, so members' pages work. Follow a site and its new posts arrive in the same inbox. Summaries follow fixed rules on this computer. No AI service sees the pages. Checks run while Yggdrasil is open.

**AI only if you ask for it.** Nothing in Yggdrasil uses AI until you turn it on. One switch covers AI features and the AI answers and chat buttons that search engines and other sites add, and it starts off.

**Private.** No telemetry and no accounts. Ads, trackers and cookie banners are blocked using EasyList and uBlock Origin lists. Third-party cookies are blocked, HTTPS comes first, tracking parameters are removed, fingerprinting is resisted, and Global Privacy Control is sent. Known phishing and malware sites are stopped with a list kept on your computer, so nobody learns which sites you open. Encrypted DNS, private windows and clearing on quit are built in. Every site has its own controls behind the shield.

**Efficient.** Home, Settings and Library live inside the interface, so a new tab starts no extra process. Unused tabs go to sleep and come back with their history, sooner on battery or above a memory limit you set. The task manager shows what every tab uses. There is no UI framework and no build step.

**Productive.** Worlds keep parts of your life apart, each with its own colour and tree, and optionally its own sign-ins. Pages opened from a page branch off it in the sidebar. Tab groups, by hand or by site. Snooze a tab until a time you choose. Split view, vertical tabs, reader view, read aloud, whole-page capture, save as PDF and focus sessions, which also hold back notifications.

**Familiar.** A bookmarks bar with folders, if you want one. Tabs drag out to windows of their own and back while their pages keep running, and a closed window comes back like a closed tab. On a Mac, two fingers sideways go back and forward and a pinch looks closer. Hold Back to see where a tab has been. Videos float over other windows. The keys people know from Chrome, Firefox and Safari work next to Yggdrasil's own.

**Customisable.** Seven ready-made looks, or your own colour, tint, frame, typeface, size, density and corners. Toolbar buttons, Home panels, tab position, every shortcut, search engines, filters, CSS for any site and CSS for the browser itself.

**Accessible.** Every screen is checked against WCAG 2.2 AA by an automated test, in light, dark, light-frame and high-contrast looks. Everything works from the keyboard, with F6 to move between parts of the window. Interface size goes from 80% to 160%, Atkinson Hyperlegible is one of the typefaces, and your system's contrast and motion settings are respected.

**Passwords.** Yggdrasil offers to save sign-ins and fills them only when you pick an account. They are encrypted with a key held by your system's keychain, or by a master password. It suggests strong passwords and imports and exports CSV. Or leave them where they already are: Yggdrasil can fill from 1Password or Bitwarden instead of keeping its own. Apple and Google don't let other browsers read their password managers directly, so those come in through a file they export.

**Notes, memos and a journal.** Notes for anything longer, memos for short things you look up (a door code, a member number) that stay covered until you ask, and a journal with a calendar. They're encrypted with your system's keychain, and can have a password of their own. What you delete can be brought back for 30 days. Memos copied to the clipboard are cleared from it after a minute. On Android they open with the phone's screen lock.

**Forms.** Addresses and cards are kept in the same encrypted store and filled in only when you pick one. Yggdrasil can check whether your passwords have turned up in a leak without sending them anywhere. Spelling is checked on this computer.

**Translation.** Pages are translated on your computer. The text never leaves it.

**Captions and dictation.** Live captions for whatever a tab plays, and dictation into any text field, both understood on this computer. Microphone buttons on websites work too: the site gets the words, not the sound.

**On your TV.** Play a page's video, a tab or the whole screen on a Chromecast or Google TV, and videos on most other televisions. On a Mac, videos also go to AirPlay, and the screen through macOS's own mirroring.

**Collections.** Gather pages under a name, add notes, and open them all later as a tab group. They sync with bookmarks and copy out as Markdown. Select several tabs with Shift or Ctrl (Cmd on a Mac) to group, move, save or close them together.

**Everyday.** Sites can notify you while none of their pages is open. On a Mac, sign in with a passkey kept in iCloud or Google on your phone by scanning a code. Let a site use a USB, Bluetooth or serial device, one you pick. Share a screen, a window or one tab in a call, and see exactly what you're picking. Sites can keep running for their messages with every window closed. A page with unsaved words asks before it closes.

**Moving in.** Brings bookmarks, history, passwords and extensions from Chrome, Firefox, Brave, Opera, Safari, Edge, Vivaldi, Arc (with its spaces and folders), Zen and LibreWolf, or from the files they export. It asks before opening anything.

**Profiles and web apps.** Each profile has its own folder and runs as its own copy, so nothing is shared between them. Any site can become an app with its own window and icon.

**Sync.** Off until you choose where the shared file lives: a folder your devices share, a WebDAV service such as Nextcloud, or this computer itself. It is encrypted before it leaves the device, with a code only your devices have. Terratales runs no server for it.

**On Android.** The same worlds, blocking, reading view and sync in an app of its own, in `android/`.

**On iPad and iPhone.** The same again in `ios/`, with tabs along the top where there's room and shortcuts for a keyboard. Apple has every browser there use its own page engine, WebKit, so that one isn't Chromium.

**Extensions.** Add them from the Chrome Web Store: open an extension's page and choose Add to Yggdrasil in the address bar. Yggdrasil checks the package's signature and tells you what the extension can do before any of it runs. Extensions never run in private windows.

**Protected video.** Off by default, because it needs Widevine, a closed-source module from Google. Yggdrasil offers to turn it on when a site asks for it. Yggdrasil comes in two editions with the same code and the same profile: one plays protected video, the other gets Chromium's security fixes sooner. Settings, Updates switches between them.

## When it uses the network without being asked

| What | Who is contacted | When | Turn it off |
|---|---|---|---|
| Filter lists | GitHub, and the address of any list you add | When they're over a week old | Settings, Shields |
| List of dangerous sites | GitHub | Every six hours | Settings, Shields |
| Yggdrasil updates | GitHub | A minute after launch, then every four hours, in installed builds | Settings, Updates |
| Extension updates | Chrome Web Store (Google) | Every six hours, only if you have extensions | Settings, Extensions |
| Pages you watch | Those sites | As often as you chose, from every 15 minutes to once a day | Updates, Watched pages |
| Sites you follow | Those sites, without cookies | Every hour | Updates, Sites you follow |
| Notifications from sites | Mozilla's push service, as in Firefox. It sees that messages come, not what they say | All the time, only once you've allowed a site's notifications | Settings, Notifications |
| Sync | The place you chose | Every five minutes and after changes, only if sync is on | Settings, Sync |
| Widevine | Google | At launch, only if protected video is on | Settings, Privacy |

Only when you ask, or turn it on:

- Translating a language for the first time downloads its files from Mozilla's storage at Google. The page itself stays here. “Translate with Google” is a separate command, and Google sees that page's address.
- Captions and dictation download a language from GitHub the first time, after asking. The sound stays here.
- The TV list looks for devices on your own network while it's open.
- A passkey on a phone goes through Google's or Apple's relay, encrypted between the phone and this computer.
- Checking passwords for leaks sends the first five characters of each password's scrambled form to Have I Been Pwned, among hundreds of others.
- Search suggestions send what you type to your search engine. Off by default.
- Spelling in languages other than English fetches a dictionary once from Google, except on a Mac, which has its own.

`test/e2e-quiet.test.js` checks that an idle launch with default settings contacts nobody.

## Before giving Yggdrasil to other people

- **Somewhere to update from.** A copy you build yourself has none, so it doesn't look for updates. Add a [`publish` entry](https://www.electron.build/publish) to `build` in `package.json` that points at your own public releases.
- **Widevine signing.** Streaming services refuse builds without it. Create a free [castLabs EVS](https://github.com/castlabs/electron-releases/wiki/EVS) account and set the `EVS_ACCOUNT_NAME` and `EVS_PASSWD` secrets.
- **Code signing.** Automatic updates on macOS need an Apple Developer certificate, and Windows warns about unsigned installers.

`.github/workflows/mac.yml` builds Mac installers without a certificate, for trying it out. They appear under the run's artifacts in GitHub Actions. macOS blocks them at first: open the app once, then choose System Settings, Privacy & Security, Open Anyway.

`node scripts/standard.mjs && npx electron-builder --config scripts/fixes.cjs` packages the edition that gets fixes first.

`engine.yml` checks daily for newer engines, tests both editions and opens a pull request. Merge those quickly, since they carry Chromium's security fixes.

## Known limits

- **Extensions:** most Chrome extensions work, with side panels, request rules, sign-in, bookmarks, history, tab groups and shortcuts. Running user scripts, debugging pages and the old way of blocking requests (`webRequestBlocking`) don't. Yggdrasil lists what won't work before you add one. Chrome's sync storage stays on this computer.
- **Protected video:** on Linux, castLabs' Widevine support is partial, and services may refuse or lower the quality.
- **Google sign-in** may refuse browsers built this way. See [the roadmap](docs/ROADMAP.md).
- **Fingerprinting** protection covers canvas, sound, WebGL names, hardware, battery and connection details in pages. It doesn't cover workers or installed fonts, and isn't comparable to Tor Browser.
- **Casting:** protected video can't be cast, from a tab or as a screen. A cast tab runs a few seconds behind. AirPlay is for Macs only, and services that only allow it in Safari open there.
- **Passkeys:** on a Mac, those kept in iCloud or Google are used through your phone. Using iCloud's directly on the Mac, or Touch ID, needs Apple's approval for a signed build. Windows has its own window for passkeys. On Linux only security keys work.
- **Speech:** English, German, Spanish, French and Portuguese work best. Other languages share one slower model that adds no punctuation. Captions use some 400 MB of memory while they're on.
- **Collections on a phone** can be read and opened there, but are made on a computer.
- **Watching pages:** pages that refuse automated visits, or show a puzzle first, can't be watched.
- **Importing passwords on Windows:** Chromium browsers there don't let other apps read them, so use their CSV export.
- **Notifications** arrive while Yggdrasil is running. On Windows and Linux, turn on “Keep listening after the last window closes” to keep it in the tray. Sites that don't use push messages can be kept running instead, which uses some memory. A network that only lets traffic out through a proxy blocks them.
- **On Android** there are no extensions and no translation on the phone itself, and rules that go by what an element says (`:has-text`) are ignored. The scripts that take ads out of video players run there too.
- **On iPad and iPhone** WebKit does the blocking, from the same lists. It doesn't say how much it blocked, and rules that go by what an element says are ignored. There are no extensions and no translation there. Being the default browser, passkeys on sites and sites that work offline need Apple's leave for browsers, which needs a developer account. An app installed without one runs for seven days, until it's installed again.
- **Sharing in calls:** sound can be shared from a tab, and on Windows from a whole screen. On Macs with macOS 15 or later the system's own picker is used, which doesn't offer single tabs.
- **Devices:** a site can use the USB, Bluetooth, serial or HID device you pick, until you quit. A Bluetooth device that needs a code has to be paired in your system's settings first. Not on phones and tablets.
- **Languages:** the interface is in English, Spanish and Hindi, on every device. The Spanish and Hindi haven't been read over by a native speaker yet. Any apps added by a suite are in English. Times such as “friday 4pm” are typed in English.
- **Filters:** HTML filtering rules (`##^`) are ignored.

How accessible it is, and what is still missing, is in [docs/ACCESSIBILITY.md](docs/ACCESSIBILITY.md). How it is kept safe, and how to report a problem, is in [docs/SECURITY.md](docs/SECURITY.md) and [SECURITY.md](SECURITY.md).

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for how it fits together.

This repository is the whole browser. Terratales' own apps, which come with the version it hands out, are a separate product under their own licence. They plug into the browser through one documented door (Suite, in the architecture notes) and none of their code is here.

## Licences

Code: MPL-2.0. The filter snapshot in `resources/filters` is third-party data under its own terms: EasyList (GPL-3.0 or CC BY-SA 3.0), uBlock Origin (GPL-3.0) and Peter Lowe's list (see its header), and HaGeZi's Threat Intelligence Feeds (GPL-3.0) as hashes. English spelling dictionaries: Hunspell's, by way of Chromium (their notice is in `resources/spelling`). Speech: sherpa-onnx (Apache-2.0), with models by NVIDIA (parakeet-tdt_ctc-110m, canary-180m-flash and stt fastconformer for German, Spanish and Portuguese, CC BY 4.0, converted to ONNX), Meta (Omnilingual ASR, Apache-2.0) and Silero (VAD, MIT) that are downloaded when needed. Bluetooth: noble (MIT). Translation engine: Bergamot (MPL-2.0), with models by Mozilla (MPL-2.0) that are downloaded when needed. Icons: Lucide (ISC). Fonts: Schibsted Grotesk and Atkinson Hyperlegible Next (OFL). Extension APIs: electron-chrome-extensions (MIT). Engine: castLabs' Electron (MIT). Widevine is Google's, isn't included, and is downloaded under Google's terms.
