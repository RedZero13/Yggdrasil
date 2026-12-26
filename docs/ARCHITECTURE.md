# Architecture

## Why Electron and not a Chromium fork

A fork gives full control, including extensions, DRM and engine-level privacy, but costs a 100 GB checkout, hours per build and patches to re-apply for every Chromium release, for as long as the browser exists. Electron gives the same rendering engine with a shell we own. We trade away the items under "Known limits" in the README.

The engine is castLabs' build of Electron, which adds Widevine. It can trail stock Electron by up to about a month, which is the price of protected video. `scripts/fixes.cjs` packages the same browser on the standard engine for people who would rather have fixes first. `resources/engines.json` names both. They stay on one major version, because a profile that has been used by a newer Chromium can't be trusted to open in an older one.

Move to a fork if Google sign-in can't be arranged any other way. These parts carry over: `src/shared`, `src/ui` (it talks to the browser only through `ygg.call` and `ygg.on`), and the rules in `shields.js`, `history.js` and `sites.js`. These would be rewritten: `window.js` and `sessions.js`.

## Processes

| Where | What | Trust |
|---|---|---|
| Main process, `src/main` | Tabs, windows, sessions, storage, blocking | Full |
| Interface view, `src/ui` | Sidebar, toolbar, Home, Settings, Library | `ygg://ui` only. Can call the methods listed in `api()` in `index.js`. Has no network access. |
| Page views | One sandboxed renderer per awake tab | None. `src/preload/page.cjs` exposes nothing to the page. |

The interface is one transparent view the size of the window. Pages sit above it, in rectangles the interface measures and reports. When a popover opens, the interface is raised above the pages and shows them through its transparent middle.

## A request's path

Electron allows one listener per `webRequest` event, so all rules share the pipeline in `sessions.js`:

1. Navigations: focus session, then HTTPS upgrade, then tracking parameters.
2. Everything else: filter engine, using the address of the tab the request belongs to.
3. Headers: third-party cookies removed both ways, GPC added, filter-list CSP applied.

Lists the user adds are files in `yggdrasil/lists`, handled by `added-lists.js`, and never part of the settings, which are sent to every window on each change.

Filter lists compile in a worker into a cached binary, so later launches skip parsing. On the very first launch, pages wait about a second for it instead of loading unprotected.

## Updates

`updates.js` wraps electron-updater. It downloads in the background, checks the file against the release's checksum, and installs on quit. It never downgrades. The two editions have a channel each in the same release, and choosing the other counts as an update.

## Passwords

`vault.js` encrypts and stores; `passwords.js` decides when to offer, fill and lock. The page preload reports sign-in forms and submitted credentials, and receives a password only after the user picks an account in Yggdrasil's own interface. Only the top-level site is offered passwords.

`managers.js` asks 1Password or Bitwarden through their own command-line tools instead. Secrets travel by input or environment, never as arguments, which other programs can see.

`forms.js` does the same for addresses and cards, from the same vault.

## Dangerous sites

`src/shared/dangers.js` keeps a list of hosts as sorted 64-bit hashes, two megabytes in all, and `src/main/dangers.js` refreshes it. `Dangers.kt` does the same on phones, from the same file.

## Translation

`translate.js` runs Mozilla's Bergamot engine in a worker, with models fetched once and checked against `resources/languages.json`. The page preload hands over text and puts the answers back.

## Sharing a screen

`share.js` answers when a page asks for a screen, window or tab. The page gets nothing but what was picked in our own interface, or in macOS's.

## Devices

`devices.js` answers when a page asks for a USB, HID, serial or Bluetooth device. Electron hands it what's connected, the person picks, and the page gets that one. What was picked is kept in memory by session and origin, and `setDevicePermissionHandler` checks it on every use. Only the page itself may ask, not a frame from elsewhere, and only while it's on screen.

## Notes

`src/shared/notes.js` has the rules, `src/main/notes.js` keeps them in a vault of its own (the same kind as passwords). What the interface lists never includes the text of a memo; it's fetched when asked for. The phone locks them with a key in its keystore.

## Languages

English in the code is the source. `src/shared/lang/*.json` maps what the English says to another language, with `{0}` where something goes in. `src/ui/language.js` watches the interface and replaces words before they're painted, so no screen has to know about languages. The phone uses the same file and the same words, and what Android shows by itself is in `res/values-*`. Dates follow `locale()`. Menus go through `sayMenu`. What people and sites wrote is marked `translate="no"`. To add a language, add its file and its line in `INTERFACE`; what's missing stays in English.

## Sites that keep running

`stay.js` keeps chosen sites alive in hidden views after their tab closes, for sites that don't send push messages.

## Notifications from closed sites

Electron leaves out Chromium's web push, which goes through Google. `push/service.js` keeps one connection to Mozilla's push service (the setting can name another) and speaks the protocol Firefox does. It opens when the first site subscribes and closes when the last one is gone. `push/open.js` decrypts messages (RFC 8291). `preload/push.cjs` gives pages and service workers `pushManager`, and `preload/worker.cjs` gives service workers their events, `showNotification` and `clients.openWindow`. A message starts the site's service worker through Electron's `startWorkerForScope`, with no page. What a worker may do is decided from the scope Electron reports, not from what it says. A window opens only while a click on its notification is being handled, and once.

## Captions and dictation

`studio.js` is a hidden page of ours that receives a tab's sound or the microphone and turns it into 16 kHz samples. `speech-worker.js`, a worker thread, finds speech in them and recognises it with sherpa-onnx, as WebAssembly. Models are listed in `resources/speech.json` with their hashes, fetched after asking, and checked. Sites get a `SpeechRecognition` that returns words only.

## Playing on a TV

`cast/find.js` looks for Chromecasts (mDNS) and other televisions (SSDP) while the list is open. `cast/google.js` speaks the Cast protocol and `cast/upnp.js` UPnP's. A tab or the screen is recorded by the same hidden page and served from `cast/serve.js`, which answers only addresses with a random key, only while casting. `native/AirPlay.swift` is a small macOS player with Apple's AirPlay button, built when packing on a Mac.

## Passkeys on a phone

`passkeys/` follows FIDO's hybrid transport (caBLE 2): a QR code carries a one-time key, the phone proves it's near with a Bluetooth advert that only that key decodes, and both then talk through the relay the phone names, end to end encrypted. The page's address is taken from the frame, never from the page, and the site it asks for must match it.

## Collections

`shared/collections.js` holds what one is and how two devices' versions join. They live with bookmarks in `saved.json` and sync with them.

## Moving in

`importer.js` finds other browsers by their folders and opens private copies of their databases, since the browser that owns one may have it locked. `logins.js` holds the unlocking and works on bytes alone. Each kind of data fails by itself, with a reason. Formats without a published description, such as Arc's sidebar in `src/shared/arc.js`, leave out whatever isn't recognised.

## Profiles

`profiles.js` runs before the app is ready, because it chooses the data folder. Every profile is a separate process tree. A second launch of the same profile hands over to the first.

## Web apps

`webapps.js` reads a site's manifest and icons, and writes a shortcut that starts Yggdrasil with that app's window. An address outside the app's scope opens in a normal window.

## Sync

`src/shared/sync.js` has the code, the locking and the merging, and `src/shared/syncer.js` the kinds of data and the rounds. Computers and phones share both. `src/main/sync.js` adds what only a computer can do: folders, and being the server (`sync-server.js`, or `server/sync.mjs` on its own). Every device merges the same way whatever order it meets the others in. Settings that weaken protection are never taken from another device.

## The Android app

`android/` is Kotlin around the system's own page engine. The interface is `src/phone`, at an address that can't exist on the internet, and it reuses `src/shared`. It talks to Kotlin through one channel that only that address may use. The filter engine is written again in Kotlin, because requests have to be answered there. `test/phone.test.js` runs the interface in Chromium against a stand-in, and `test/phone-device.mjs` runs the real app on an emulator in GitHub Actions.

A suite can add apps to the phone too, as files bundled at build time with their own rules for what they may load.

## The iPhone and iPad app

`ios/` is Swift around WebKit, with the same interface (`src/phone`) and the same messages as on Android. `node scripts/ios.mjs` puts what the app carries into `ios/site`, then `ios/Yggdrasil.xcodeproj` builds in Xcode 16 or later. WebKit won't let an app answer for `https`, so our own pages go by `ygg:` inside it, and `Address` in `Files.swift` translates.

WebKit doesn't ask an app about each request. It takes rules beforehand, so `src/shared/content-rules.js` turns the lists into those, when the app is built and once a week after that. `test/content-rules.test.js` checks that they decide as the desktop's engine does. Scripts for sites are chosen in Swift before a page loads.

Where the window is wide and the screen isn't a phone's, `data-wide` puts the bar and the tabs along the top. That works on Android tablets too. `.github/workflows/ios.yml` builds the app and uses it on a simulated iPad and iPhone.

## Watching pages

`watch.js` reads each page in a hidden window with the session of the world it was added from, one page at a time. It loads no pictures, fonts or media, and can't download. A page is read twice when first added, and anything that already differs is remembered as noise. `src/shared/changes.js` compares the readings line by line and writes the summary. Feeds are fetched from a session that never holds a cookie.

## Suite

A folder named `suite/` beside `src/`, or one named in `YGG_SUITE`, adds apps. Without it the browser is complete, and `YGG_SUITE=off` ignores it. The tests here run without one.

`suite/main.js` exports a class. `src/main/suite.js` holds `NoSuite`, which answers for everything the browser asks of it, so read that first: a session partition and what may be reached from it, which addresses are apps, commands, menu entries, right-click entries, bar suggestions, which files it opens, what a world can be for, shortcuts for searching, methods for the interface, and starting and stopping.

`suite/ui/index.js` exports `join()`, which gets the interface's pages, Home panels, main menu, icons and clearing buttons to add to. Files under `suite/ui` and `suite/shared` are served at `ygg://ui/suite/`. Apps themselves run in ordinary sandboxed tabs at `ygg-desk://` addresses, which websites can't load.

Keep the direction one way: the browser never imports a suite by name, and a suite adds to the lists it's handed.

## Extensions

`crx.js` verifies and unpacks packages, `extensions.js` installs, loads and updates them, and `electron-chrome-extensions` supplies the `chrome.*` APIs Electron lacks. Its version is pinned because the toolbar buttons use its internals. Until an extension is installed, none of this is loaded.

`ext-api.js` adds the `chrome.*` calls that library lacks, and `ext-net.js` applies the request rules extensions declare, through the same pipeline as ours.

An update that asks for more access waits in Settings until the user agrees.

## Protected video

Chromium's component updater contacts Google at every launch and can only be disabled at startup, so `drm.js` leaves it off until the setting is on, and turning the setting on takes a restart.

## Rules worth keeping

- `src/shared/settings.js` defines every preference once. Defaults, validation and the Settings page are generated from it.
- `src/main/commands.js` lists every action once. Shortcuts, menus, the Mac menu bar and the command bar read from it. On a Mac, never give a command a bare Option key: it types letters.
- Nothing may float over a page except popovers the user opened. Messages use the address line, and questions push the page down.
- Going back or forward while a sleeping tab is still being restored kills its renderer. `tab.waking` guards this.
- Spellcheck is turned off when a session is created, and on again by `spelling.js` once the English dictionary that comes with the browser is in place. Otherwise Chromium asks Google for one.
- Loading an extension that watches requests replaces Chromium's request pipeline, and requests under way are never answered. Start page loads through `Window.begin`, which waits for extensions.
- An extension's background worker gets the added APIs only when Chromium's sandbox is on. Tests of that are skipped for root.
