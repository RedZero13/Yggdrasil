# Security

What we defend against, how, and which test or file shows it. Yggdrasil has not been audited by an outside party, and holds no certification.

## Who might attack

| Attacker | Wants | What stands in the way |
|---|---|---|
| A hostile website | To run code outside its tab, or read other sites | Chromium's sandbox and site isolation. Pages get no added APIs. |
| A hostile website | To drive the interface | The interface is a separate view that loads only `ygg://ui`, has no network access, and ignores messages from any other frame. |
| A hostile website | To pester you, or run unseen, through push messages | Only after you allow its notifications. A site that receives messages without showing them is named. Taking the permission back ends the subscription. |
| A tracker | To recognise you across sites | Shields, third-party cookie removal, a separate session for each isolated world. |
| A phishing or malware site | Your sign-ins, or to install something | A list of some 270,000 known sites, kept on the computer. The page isn't loaded, and downloads from there are refused. New sites take hours to be listed. |
| Someone on the network | To read or change traffic | HTTPS first, encrypted DNS, downloads of updates checked against the release. |
| A malicious extension | Your data | Signature check, permissions shown before any code runs, updates that ask for more wait for you, never in private windows. |
| Someone with your files | Your passwords, addresses and cards | Encrypted with a key held by the system keychain, or by a master password through scrypt. |
| A poisoned dependency | Everyone's computer | Few runtime dependencies, a lockfile, audits on every push, build steps pinned by commit. |

Not defended against: malware already running as you, someone using your unlocked computer, and flaws in Chromium that have no fix yet.

## Electron's checklist

From [Electron's security guide](https://www.electronjs.org/docs/latest/tutorial/security).

| Advice | Here |
|---|---|
| Only load secure content | Pages are upgraded to HTTPS. Our own pages come from custom protocols on disk. |
| No Node.js in pages, context isolation, sandbox | On for every view. |
| Handle permission requests | Asked per site and per permission. Everything not listed is refused. |
| Limit devices | A page never sees what is connected. It gets the one that's picked, for that site, until Yggdrasil quits. Settings, Privacy turns it off. |
| Keep `webSecurity`, no insecure content or experimental features | Defaults kept. |
| Content Security Policy | On the interface and reader view, which also forbid inline scripts. |
| Limit navigation and new windows | Our own pages can't be navigated to by websites. New windows become tabs. |
| `shell.openExternal` only with trusted input | Only for schemes the user is asked about. |
| Validate the sender of messages | Checked against the interface's own frame, or the tab it belongs to. |
| Avoid `file://` | Not used for our own pages. |
| Fuses | Run-as-Node, `NODE_OPTIONS` and the inspector are off. Cookies are encrypted. Only the packed app loads. |
| Current version | `engine.yml` checks daily. The video edition waits for castLabs, which has taken from about a week to about a month after Electron. About shows the engine's date, and a notice appears once it's 60 days old. |

## Sync

Everything leaves a device as one file, sealed with AES-256-GCM under a key made from a 150-bit code that only a person's devices have. Whoever stores the file learns its size and when it changes. Tested in `test/sync.test.js` and `test/e2e-sync.test.js`.

- A device that has been removed still knows the code. To shut one out, turn sync off everywhere and start again with a new code.
- Between devices on one network the file travels over plain HTTP. It stays sealed, but someone listening there could copy the token that allows replacing it, and so erase it. They still couldn't read or forge anything.
- Passwords sync only if you turn that on, only while they're unlocked, and never with 1Password or Bitwarden in charge. Addresses and cards aren't synced.

## Notes, memos and the journal

Encrypted at rest with the system's keychain, or with a password of their own, stretched with scrypt. They lock after a while without use, and with the screen. Someone using your unlocked computer can read them unless you set that password. Private windows can't save to them. They sync only if you turn that on, and only while unlocked. The phone hides them from screenshots and the list of recent apps.

## Import and password managers

Other browsers' files are copied and read, never changed. 1Password and Bitwarden are asked through their own command-line programs, which hold the vault and do their own unlocking.

## The phone and tablet apps

| Concern | Here |
|---|---|
| Pages reaching the interface | It's a separate view under an address no website can have, and the only one that can talk to the app. |
| Pages opening bundled apps | Refused for links, frames and submitted forms. |
| Bad certificates | Never passed, and there's no button to do so. |
| Links into other apps | Asked about each time. A link can't pick one of our screens or an app's private parts. |
| A sync code sent as a link | Asked about, with the address it would share through. |
| Secrets at rest | Under a key that stays in Android's keystore, or in the keychain of that one iPhone or iPad. Android's cloud backup is off. |
| Private tabs | A separate profile, deleted when the last one closes. Kept out of screenshots on Android, and out of the app switcher on both. |

On iPhones and iPads WebKit is updated with the system. On Android the app relies on the system's own page engine, which Google updates through the Play Store. Where that engine is too old, the app says so and doesn't open pages. Android tells sites which app follows a link, and engines without a switch for that still do.

## The supply chain

- `npm audit` fails the build if anything that ships has a known vulnerability. Tools used only for building are reviewed by hand.
- GitHub Actions are pinned to commits, run with read-only tokens where they can, and are updated by Dependabot.
- Each release carries a CycloneDX list of its parts and SHA-256 sums of its files.
- Lint rules forbid `eval` and its relatives in our code.

## Standards we work towards

[OWASP ASVS 5.0](https://owasp.org/www-project-application-security-verification-standard/) for storage, sessions and input. [SLSA](https://slsa.dev/) for builds. [WCAG 2.2 AA](https://www.w3.org/TR/WCAG22/) for accessibility, tested automatically, which finds only part of what a person using a screen reader would. None of these has been formally assessed.
