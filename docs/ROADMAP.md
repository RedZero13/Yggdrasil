# Roadmap

## Google sign-in and Apple login

"Sign-in support" can mean two things, and they need different work.

### 1. Signing in to websites with Google or Apple

**Google** has blocked account sign-in from embedded browser frameworks since 2021, and Electron is reported to be caught by it ([Google's announcement](https://developers.googleblog.com/en/guidance-to-developers-affected-by-our-effort-to-block-less-secure-browsers-and-applications/)). Google decides this on its own servers. Yggdrasil sends an ordinary Chrome user agent, so sign-in may work today, but it could stop at any time, and we shouldn't build on tricks to avoid detection.

1. Test real sign-ins on all three systems, for a new and an existing account.
2. If Google refuses, ask Google to recognise the browser. Having signed releases and a real product name matters here.
3. If that fails, this is the strongest reason to move from Electron to a Chromium fork.

**Apple** sign-in on websites is an ordinary web page and pop-up, which Yggdrasil supports. It needs testing with a real account. On a Mac, the convenient part is passkeys:

1. Touch ID passkeys reportedly need Electron 42 or later (we have 45) and a call to `app.configureWebAuthn()`. These stay on that Mac.
2. Passkeys from iCloud Keychain already work through a phone, by scanning a code. Using them on the Mac itself, for any site, needs Apple's approval for the `com.apple.developer.web-browser.public-key-credential` entitlement ([developer forum](https://developer.apple.com/forums/thread/829169)). Apply once there's a developer account and a signed build.

### 2. A Yggdrasil account that you enter with Google or Apple

Sync works without one: the shared file lives where a person chooses, sealed with a code only their devices have. An account would only be worth having to spare people from choosing a place. It would need a server that someone runs, and must stay optional.

## Next

In order of value:

1. Signed and notarised Mac builds, then signed Windows builds. Without them, Macs refuse automatic updates.
2. The iPad and iPhone app in TestFlight, and Apple's leave to be the default browser there. Both need a developer account.
3. More languages, and native speakers to read over the Spanish and Hindi.
4. Real televisions, phones and Macs: casting, AirPlay and phone passkeys are tested against stand-ins so far.
