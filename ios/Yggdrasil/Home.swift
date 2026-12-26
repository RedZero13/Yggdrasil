import LocalAuthentication
import UIKit
import UniformTypeIdentifiers
import WebKit

/// The window. The interface is one web view that fills it, and pages sit on top of that in the space the interface leaves
/// for them. When a panel opens, the interface comes to the front, see-through where there's nothing to show.
final class Home: UIViewController {
    let files = Files()
    private let keep = Keep()
    private(set) var wishes: [String: Any] = [:]
    private var face: WKWebView!
    private var tucked = false, ran = 0.0, calm = Date.distantPast
    private let pages = UIView()
    private let cover = UIVisualEffectView(effect: UIBlurEffect(style: .systemThickMaterial))
    private var talking = false
    private var waiting: [String] = []
    private var open: [Page] = [] // Oldest use first.
    private var asleep: [String: (url: String, state: Any?)] = [:]
    private var shown: Page?
    private var top = 0.0, bottom = 0.0, keys = 0.0
    private var covered = true, docked = false, secret = false, light = true
    private var tracking: NSRegularExpression?
    private var asks: [String: ([String: Any]?) -> Void] = [:]
    /// Everything private tabs keep, gone when the last one closes.
    private(set) var privateStore = WKWebsiteDataStore.nonPersistent()
    private static let keepOpen = 8

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor { $0.userInterfaceStyle == .dark ? UIColor(red: 0.07, green: 0.1, blue: 0.09, alpha: 1) : UIColor(red: 0.06, green: 0.22, blue: 0.17, alpha: 1) }
        files.pageOf = { [weak self] v in self?.open.first { $0.view === v } }
        let c = WKWebViewConfiguration()
        c.setURLSchemeHandler(files, forURLScheme: "ygg")
        c.websiteDataStore = .nonPersistent() // It keeps its things through Keep.
        c.allowsInlineMediaPlayback = true
        c.mediaTypesRequiringUserActionForPlayback = []
        c.userContentController.add(Ear { [weak self] m in
            guard m.frameInfo.isMainFrame, m.frameInfo.securityOrigin.host == Address.face, let t = m.body as? String, let said = Home.read(t) else { return }
            self?.heard(said)
        }, name: "ygg")
        c.userContentController.addUserScript(WKUserScript(source: "globalThis.yggNative={postMessage:(t)=>webkit.messageHandlers.ygg.postMessage(t),onmessage:null};addEventListener('error',(e)=>console.error(e.message))", injectionTime: .atDocumentStart, forMainFrameOnly: true))
        face = WKWebView(frame: view.bounds, configuration: c)
        face.isOpaque = false
        face.backgroundColor = .clear
        face.scrollView.backgroundColor = .clear
        face.scrollView.contentInsetAdjustmentBehavior = .never
        face.scrollView.isScrollEnabled = false
        face.scrollView.bounces = false
        face.allowsLinkPreview = false
        face.navigationDelegate = self
        face.uiDelegate = self
        #if DEBUG
        face.isInspectable = true
        #endif
        pages.isHidden = true
        pages.backgroundColor = .systemBackground
        view.addSubview(pages)
        view.addSubview(face)
        NotificationCenter.default.addObserver(forName: UIResponder.keyboardWillChangeFrameNotification, object: nil, queue: .main) { [weak self] n in
            guard let self, let f = n.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect else { return }
            let at = self.view.convert(f, from: nil)
            self.keys = at.maxY >= self.view.bounds.maxY - 1 ? max(0, self.view.bounds.maxY - at.minY) : 0 // One that floats covers nothing.
            self.place(); self.tellInsets()
        }
        registerForTraitChanges([UITraitUserInterfaceStyle.self, UITraitPreferredContentSizeCategory.self]) { (me: Home, _) in me.tell("dark", ["dark": me.isDark, "scale": me.textScale]) }
        Shields.shared.changed = { [weak self] in self?.open.forEach { $0.rearm() } }
        face.load(URLRequest(url: URL(string: "ygg://\(Address.face)/")!))
    }

    // ── Talking to the interface ──

    static func read(_ text: String) -> [String: Any]? { (try? JSONSerialization.jsonObject(with: Data(text.utf8))) as? [String: Any] }
    static func write(_ v: Any) -> String { (try? JSONSerialization.data(withJSONObject: v, options: .fragmentsAllowed)).map { String(decoding: $0, as: UTF8.self) } ?? "null" }

    private func post(_ m: [String: Any]) {
        let text = Home.write(m)
        if talking { face.callAsyncJavaScript("globalThis.yggNative.onmessage({data:t})", arguments: ["t": text], in: nil, in: .page) } else { waiting.append(text) }
    }
    func tell(_ what: String, _ more: [String: Any] = [:]) { post(more.merging(["on": what]) { a, _ in a }) }
    /// Asks the person something. The answer is nil if they closed the question.
    func ask(_ what: String, _ page: String, _ more: [String: Any], then: @escaping ([String: Any]?) -> Void) {
        let key = UUID().uuidString
        asks[key] = then
        tell("ask", more.merging(["what": what, "id": page, "key": key]) { a, _ in a })
    }

    private func heard(_ m: [String: Any]) {
        let n = m["n"]
        func done(_ v: Any? = nil) { if let n { post(["re": n, "ok": v ?? NSNull()]) } }
        func sorry(_ why: String) { if let n { post(["re": n, "no": why]) } }
        func text(_ k: String) -> String { m[k] as? String ?? "" }
        func yes(_ k: String) -> Bool { m[k] as? Bool ?? false }
        let id = text("id"), page = open.first { $0.id == id }
        do {
            switch text("do") {
            case "boot":
                talking = true
                done(boot())
                for t in waiting { face.callAsyncJavaScript("globalThis.yggNative.onmessage({data:t})", arguments: ["t": t], in: nil, in: .page) }
                waiting = []
                tellInsets()
            case "save": try keep.save(text("name"), text("text")); done()
            case "lock": done(try keep.lock(text("text")))
            case "unlock": done(try keep.unlock(text("text")))
            case "confirm": confirm(text("title"), text("text")) { done($0) }
            case "secret": secret = yes("on")
            case "http": Fetch.send(m) { got in DispatchQueue.main.async { switch got { case .success(let v): done(v); case .failure(let e): sorry(e.localizedDescription) } } }
            case "wishes": wish(m); done()
            case "layout":
                let was = bottom
                top = m["top"] as? Double ?? 0; bottom = m["bottom"] as? Double ?? 0
                if bottom != was { tucked = false } // It has something to say.
                place()
            case "cover": docked = yes("dock"); cover(yes("on"))
            case "ready":
                Shields.log.info("Interface ready")
                if Shields.shared.due { DispatchQueue.main.asyncAfter(deadline: .now() + 30) { [weak self] in self?.tell("lists") } }
            case "bars": light = yes("light"); setNeedsStatusBarAppearanceUpdate()
            case "open": let p = at(id, yes("private")); show(p, behind: yes("behind")); if !text("url").isEmpty { p.go(text("url")) }; done()
            case "show": show(wake(id, yes("private"), text("url")), behind: false); done()
            case "none": tucked = false; shown = nil; pages.isHidden = true
            case "close": close(id)
            case "go": page?.go(text("url"))
            case "http-ok": page?.allowHttp(text("url"))
            case "danger-ok": page?.allowDanger(text("url"))
            case "back": page?.view.goBack()
            case "forward": page?.view.goForward()
            case "reload": page?.rearm(); page?.reload()
            case "stop": page?.view.stopLoading()
            case "desktop": page?.desktop(yes("on"))
            case "finder": page?.view.becomeFirstResponder(); page?.view.findInteraction?.presentFindNavigator(showingReplace: false)
            case "find": break // The system's own bar does this here.
            case "run":
                guard let page else { done("null"); return }
                page.view.evaluateJavaScript(text("code"), in: nil, in: Page.apart) { got in done((try? got.get()).map(Home.write) ?? "null") }
            case "article": let key = UUID().uuidString; files.keep(key, text("html")); let to = "https://\(Address.reader)/\(key)"; page?.go(to); done(to)
            case "answer": asks.removeValue(forKey: text("key"))?(m["say"] as? [String: Any])
            case "copy": UIPasteboard.general.setItems([[UTType.utf8PlainText.identifier: text("text")]], options: yes("secret") ? [.localOnly: true, .expirationDate: Date().addingTimeInterval(120)] : [:])
            case "share": share(text("text"))
            case "print": if let page { let p = UIPrintInteractionController.shared; p.printInfo = { let i = UIPrintInfo.printInfo(); i.jobName = page.view.title ?? "Page"; return i }(); p.printFormatter = page.view.viewPrintFormatter(); p.present(from: anchor, in: view, animated: true) }
            case "keepFile": try Data(base64Encoded: text("data")).map { try $0.write(to: Home.place(for: text("name")), options: .atomic) }; done()
            case "fetchFile": page?.fetch(text("url"))
            case "forget": forget(m) { done() }
            case "clearPrivate": for p in open where p.isPrivate { close(p.id) }; privateStore = .nonPersistent()
            case "default": if let u = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(u) }
            case "outside": if let u = URL(string: text("url")) { UIApplication.shared.open(u) }
            case "rules": try Shields.shared.take(text("name"), text("text")); done()
            case "rulesDone": try Shields.shared.took(m["lists"] as? [String] ?? []); done()
            case "leave", "next": break
            default: sorry("unknown")
            }
        } catch { Shields.log.error("\(text("do"), privacy: .public) failed: \(error.localizedDescription, privacy: .public)"); sorry(error.localizedDescription) }
    }

    #if DEBUG
    /// For the tests, which speak the way the interface does.
    func tryOut(_ m: [String: Any]) { heard(m) }
    #endif

    /** The text size chosen in Settings, against the usual one. */
    private var textScale: Double { Double(UIFontMetrics(forTextStyle: .body).scaledValue(for: 16, compatibleWith: traitCollection) / 16) }
    private var isDark: Bool { traitCollection.userInterfaceStyle == .dark }
    private func boot() -> [String: Any] {
        ["kept": keep.all(), "dark": isDark, "scale": textScale, "version": Bundle.main.infoDictionary?["CFBundleShortVersionString"] ?? "", "device": UIDevice.current.name, "engine": UIDevice.current.systemVersion, "private": true,
         "suite": FileManager.default.fileExists(atPath: bundled("web/suite/index.js").path), "system": UIDevice.current.userInterfaceIdiom == .pad ? "ipados" : "ios",
         "isDefault": true] // Only apps that Apple has given leave to can be the default browser, so it isn't offered yet.
    }
    private func wish(_ m: [String: Any]) {
        wishes = m
        func list(_ k: String) -> Set<String> { Set(m[k] as? [String] ?? []) }
        overrideUserInterfaceStyle = m["theme"] as? String == "light" ? .light : m["theme"] as? String == "dark" ? .dark : .unspecified
        Dangers.shared.on = m["danger"] as? Bool ?? true
        tracking = (m["tracking"] as? String).flatMap { $0.isEmpty ? nil : try? NSRegularExpression(pattern: "^(?:\($0))$", options: .caseInsensitive) }
        Shields.shared.choose(on: m["shields"] as? Bool ?? true, off: list("off"), groups: list("groups"))
        open.forEach { $0.wish() }
    }
    /// The address without the parts that only follow people around, or nil if it had none.
    func clean(_ url: String) -> String? {
        guard let tracking, let q = url.firstIndex(of: "?"), !url[..<q].contains("#") else { return nil }
        let end = url[q...].firstIndex(of: "#") ?? url.endIndex
        let parts = url[url.index(after: q)..<end].split(separator: "&", omittingEmptySubsequences: false)
        let kept = parts.filter { let name = String($0.prefix { $0 != "=" }); return tracking.firstMatch(in: name, range: NSRange(name.startIndex..., in: name)) == nil }
        return kept.count == parts.count ? nil : url[..<q] + (kept.isEmpty ? "" : "?" + kept.joined(separator: "&")) + url[end...]
    }

    // ── Pages ──

    private func at(_ id: String, _ isPrivate: Bool) -> Page {
        if let i = open.firstIndex(where: { $0.id == id }) { let p = open.remove(at: i); open.append(p); return p } // Marks it as just used.
        let p = Page(self, id: id, isPrivate: isPrivate)
        open.append(p)
        return p
    }
    private func wake(_ id: String, _ isPrivate: Bool, _ url: String) -> Page {
        if open.contains(where: { $0.id == id }) { return at(id, isPrivate) }
        let p = at(id, isPrivate)
        if let kept = asleep.removeValue(forKey: id) { p.restore(kept) } else if !url.isEmpty { p.go(url) }
        return p
    }
    private func show(_ p: Page, behind: Bool) {
        if p.view.superview == nil { p.view.frame = pages.bounds; p.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]; pages.addSubview(p.view) }
        if behind { p.view.isHidden = p !== shown; rest(Home.keepOpen); return }
        if shown !== p { shown?.view.isHidden = true; tucked = false; place() }
        shown = p
        p.view.isHidden = false
        pages.isHidden = false
        rest(Home.keepOpen)
    }
    /// Puts the tabs used longest ago to sleep. They come back with their history and place.
    private func rest(_ most: Int) {
        for p in open where p !== shown && open.count > most {
            asleep[p.id] = p.save()
            open.removeAll { $0 === p }
            p.close()
            tell("slept", ["id": p.id])
        }
    }
    private func close(_ id: String) {
        asleep[id] = nil
        guard let p = open.first(where: { $0.id == id }) else { return }
        open.removeAll { $0 === p }
        if shown === p { shown = nil; pages.isHidden = true }
        p.close()
    }
    func isShown(_ p: Page) -> Bool { shown === p }
    func opened(_ from: Page, _ c: WKWebViewConfiguration) -> Page {
        let id = "w" + UUID().uuidString.prefix(8).lowercased()
        let p = Page(self, id: id, isPrivate: from.isPrivate, given: c)
        open.append(p)
        tell("opened", ["id": id, "from": from.id, "private": from.isPrivate])
        return p
    }
    func lost(_ p: Page, crashed: Bool) { close(p.id); tell("lost", ["id": p.id, "crashed": crashed]) }

    private func forget(_ m: [String: Any], then: @escaping () -> Void) {
        let store = WKWebsiteDataStore.default(), everything = WKWebsiteDataStore.allWebsiteDataTypes()
        let copies: Set<String> = [WKWebsiteDataTypeDiskCache, WKWebsiteDataTypeMemoryCache, WKWebsiteDataTypeFetchCache, WKWebsiteDataTypeOfflineWebApplicationCache]
        let work = DispatchGroup()
        func remove(_ types: Set<String>) { work.enter(); store.removeData(ofTypes: types, modifiedSince: .distantPast) { work.leave() } }
        if m["sites"] as? Bool == true { remove(everything.subtracting(copies)) }
        if m["cache"] as? Bool == true { remove(copies) }
        if m["history"] as? Bool == true { asleep = [:] }
        if let url = m["site"] as? String, !url.isEmpty {
            let site = Shields.shared.sites.siteOf(Sites.hostOf(url))
            for s in [store, privateStore] {
                work.enter()
                s.fetchDataRecords(ofTypes: everything) { all in s.removeData(ofTypes: everything, for: all.filter { $0.displayName == site || $0.displayName.hasSuffix("." + site) || site.hasSuffix("." + $0.displayName) }) { work.leave() } }
            }
        }
        work.notify(queue: .main, execute: then)
    }

    // ── Layout ──

    override func viewDidAppear(_ animated: Bool) { super.viewDidAppear(animated); becomeFirstResponder() } // So that shortcuts work from the start.
    override func viewDidLayoutSubviews() { super.viewDidLayoutSubviews(); place() }
    override func viewSafeAreaInsetsDidChange() { super.viewSafeAreaInsetsDidChange(); place(); tellInsets() }
    private func place() {
        let i = view.safeAreaInsets, b = view.bounds
        let low = docked && keys > 0 ? keys + bottom : tucked ? 0 : i.bottom + bottom // WebKit makes room for the keyboard by itself.
        pages.frame = CGRect(x: i.left, y: i.top + top, width: b.width - i.left - i.right, height: max(0, b.height - i.top - top - low))
        face.frame = CGRect(x: 0, y: 0, width: b.width, height: b.height - (covered ? keys : 0))
    }
    private func tellInsets() {
        let i = view.safeAreaInsets
        var corner = 0.0 // Where a window's own buttons sit, when it doesn't fill the screen.
        if #available(iOS 26, *) { corner = max(0, view.edgeInsets(for: .safeArea(cornerAdaptation: .horizontal)).left - i.left) }
        tell("insets", ["top": i.top, "bottom": i.bottom, "left": i.left, "right": i.right, "keys": keys > 0, "corner": corner])
    }
    // ── The bar steps aside while someone scrolls down ──

    func scrolled(_ p: Page, _ y: Double, by: Double, room: Double) {
        guard shown === p, !covered else { return }
        if y <= 0 { tuck(false); return }
        guard Date() > calm, y < room else { ran = 0; return } // The page finding its place, or bouncing at its end, isn't someone scrolling.
        ran = (by > 0) == (ran > 0) ? ran + by : by
        if ran > 24 { if room > 3 * bottom { tuck(true) } } else if ran < -24 { tuck(false) }
    }
    func arriving(_ p: Page) { if shown === p { tuck(false) } }
    private func tuck(_ on: Bool) {
        if on == tucked { return }
        if on, wishes["tuck"] as? Bool == false || top > 0 || bottom <= 0 || docked || keys > 0 || UIAccessibility.isVoiceOverRunning || UIAccessibility.isSwitchControlRunning { return }
        tucked = on; ran = 0; calm = Date() + 0.4
        UIView.animate(withDuration: UIAccessibility.isReduceMotionEnabled ? 0 : 0.18, delay: 0, options: [.allowUserInteraction, .beginFromCurrentState]) { self.place() }
    }
    private func cover(_ on: Bool) {
        covered = on
        tucked = false
        view.bringSubviewToFront(on ? face : pages)
        pages.accessibilityElementsHidden = on // VoiceOver must not wander into what's behind a panel.
        if on { face.becomeFirstResponder() }
        place()
    }
    override var preferredStatusBarStyle: UIStatusBarStyle { light ? .darkContent : .lightContent }

    /// Private tabs and open notes stay out of the picture that the app switcher takes.
    func veil(_ on: Bool) {
        cover.removeFromSuperview()
        if on, secret || shown?.isPrivate == true { cover.frame = view.bounds; cover.autoresizingMask = [.flexibleWidth, .flexibleHeight]; view.addSubview(cover) }
    }
    /// The interface writes down what it hasn't yet, and gets a moment to do so.
    func away() {
        var task = UIBackgroundTaskIdentifier.invalid
        let end = { UIApplication.shared.endBackgroundTask(task); task = .invalid }
        task = UIApplication.shared.beginBackgroundTask(expirationHandler: end)
        tell("away")
        DispatchQueue.main.asyncAfter(deadline: .now() + 3) { if task != .invalid { end() } }
    }
    override func didReceiveMemoryWarning() { super.didReceiveMemoryWarning(); rest(1) }

    // ── Keyboard ──

    private static let shortcuts: [(String, UIKeyModifierFlags, String, String)] = [
        ("t", .command, "new", "New tab"), ("n", [.command, .shift], "private", "New private tab"), ("w", .command, "close", "Close tab"), ("l", .command, "address", "Search or enter address"),
        ("r", .command, "reload", "Reload"), ("f", .command, "find", "Find in page"), ("d", .command, "bookmark", "Bookmark"), ("p", .command, "print", "Print or save as PDF"), ("y", .command, "history", "History"),
        ("[", .command, "back", "Back"), ("]", .command, "forward", "Forward"), ("\t", .control, "next", "Next tab"), ("\t", [.control, .shift], "previous", "Previous tab"), ("]", [.command, .shift], "next", "Next tab"), ("[", [.command, .shift], "previous", "Previous tab"),
        (",", .command, "settings", "Settings"),
    ]
    override var canBecomeFirstResponder: Bool { true }
    override var keyCommands: [UIKeyCommand]? {
        let named = Home.shortcuts.map { UIKeyCommand(title: NSLocalizedString($0.3, comment: ""), action: #selector(pressed), input: $0.0, modifierFlags: $0.1, propertyList: $0.2) }
        let numbers = (1...9).map { UIKeyCommand(title: "", action: #selector(pressed), input: String($0), modifierFlags: .command, propertyList: "tab\($0)") }
        return (named + numbers).map { $0.wantsPriorityOverSystemBehavior = true; return $0 }
    }
    @objc private func pressed(_ c: UIKeyCommand) { if let what = c.propertyList as? String { tell("key", ["what": what]) } }

    // ── What pages ask for ──

    private var anchor: CGRect { CGRect(x: view.bounds.midX, y: view.safeAreaInsets.top + max(top, 8), width: 1, height: 1) }
    private func share(_ text: String) {
        let items: [Any] = [URL(string: text).flatMap { $0.scheme?.hasPrefix("http") == true ? $0 : nil } ?? text]
        let s = UIActivityViewController(activityItems: items, applicationActivities: nil)
        s.popoverPresentationController?.sourceView = view
        s.popoverPresentationController?.sourceRect = anchor
        present(s, animated: true)
    }
    /// A page's own message box. One that isn't in view gets no say.
    func say(_ p: Page, _ f: WKFrameInfo, _ text: String, no: Bool, text given: String? = nil, then: @escaping (String?) -> Void) {
        guard shown === p, presentedViewController == nil else { then(nil); return }
        let host = f.securityOrigin.protocol == "ygg" ? "Yggdrasil" : f.securityOrigin.host
        let a = UIAlertController(title: host, message: String(text.prefix(2000)), preferredStyle: .alert)
        if let given { a.addTextField { $0.text = given } }
        if no { a.addAction(UIAlertAction(title: NSLocalizedString("Cancel", comment: ""), style: .cancel) { _ in then(nil) }) }
        a.addAction(UIAlertAction(title: NSLocalizedString("OK", comment: ""), style: .default) { [weak a] _ in then(a?.textFields?.first?.text ?? "") })
        present(a, animated: true)
    }
    /// Asks for Face ID, Touch ID or the passcode. A device without one has nothing to ask for.
    private func confirm(_ title: String, _ text: String, then: @escaping (Bool) -> Void) {
        let c = LAContext()
        guard c.canEvaluatePolicy(.deviceOwnerAuthentication, error: nil) else { then(true); return }
        c.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: text.isEmpty ? title : text) { ok, _ in DispatchQueue.main.async { then(ok) } }
    }
    /// An address for another app, such as mailto: or a shop's own app. Always asked about first.
    func outside(_ p: Page, _ url: URL) {
        let scheme = url.scheme?.lowercased() ?? ""
        guard !["javascript", "file", "ygg", "app-settings", "prefs", "yggsync"].contains(scheme) else { return }
        ask("outside", p.id, ["app": ["mailto": "Mail", "tel": "Phone", "sms": "Messages", "facetime": "FaceTime", "maps": "Maps", "itms-apps": "App Store", "itms-appss": "App Store"][scheme] ?? "\(scheme):", "scheme": scheme]) { a in
            guard a?["yes"] as? Bool == true else { return }
            UIApplication.shared.open(url) { ok in if !ok { p.tell("notice", ["text": "No app on this phone opens that link."]) } }
        }
    }
    /// Somewhere in the folder that the Files app shows, without writing over anything.
    static func place(for name: String) -> URL {
        let dir = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        let safe = String(name.replacingOccurrences(of: "[/\\\\:\\x00-\\x1f]", with: "_", options: .regularExpression).drop { $0 == "." }.suffix(150))
        let file = (safe.isEmpty ? "File" : safe) as NSString
        var to = dir.appendingPathComponent(file as String), n = 1
        while FileManager.default.fileExists(atPath: to.path) { n += 1; to = dir.appendingPathComponent("\(file.deletingPathExtension) \(n)" + (file.pathExtension.isEmpty ? "" : ".\(file.pathExtension)")) }
        return to
    }

    /// Something from elsewhere on the device: a link, or a sync code from the camera.
    func take(_ text: String) { tell("asked", ["text": String(text.prefix(8000))]) }
}

extension Home: WKNavigationDelegate, WKUIDelegate {
    // Nothing but our own files can load here, whatever the interface is made to ask for.
    func webView(_ v: WKWebView, decidePolicyFor a: WKNavigationAction, decisionHandler done: @escaping (WKNavigationActionPolicy) -> Void) { done(a.request.url?.scheme == "ygg" && a.request.url?.host == Address.face ? .allow : .cancel) }
    func webViewWebContentProcessDidTerminate(_ v: WKWebView) { talking = false; v.reload() }
    /// The camera, to scan a sync code.
    func webView(_ v: WKWebView, requestMediaCapturePermissionFor o: WKSecurityOrigin, initiatedByFrame f: WKFrameInfo, type: WKMediaCaptureType, decisionHandler done: @escaping (WKPermissionDecision) -> Void) { done(type == .camera ? .grant : .deny) }
}

/// For the interface only: sync's file, the block lists, and the book catalogues of bundled apps. Never with a page's cookies.
final class Fetch: NSObject, URLSessionTaskDelegate {
    private let follow: Bool, home: String
    private init(follow: Bool, home: String) { self.follow = follow; self.home = home }

    static func send(_ m: [String: Any], then: @escaping (Result<[String: Any], Error>) -> Void) {
        guard let url = URL(string: m["url"] as? String ?? ""), fine(url) else { then(.failure(Trouble("That address needs https."))); return }
        var r = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 30)
        r.httpMethod = m["method"] as? String ?? "GET"
        for (k, v) in m["headers"] as? [String: String] ?? [:] { r.setValue(v, forHTTPHeaderField: k) }
        if let b = m["body"] as? String { r.httpBody = Data(base64Encoded: b) }
        let c = URLSessionConfiguration.ephemeral
        c.httpShouldSetCookies = false; c.httpCookieStorage = nil; c.urlCredentialStorage = nil
        let s = URLSession(configuration: c, delegate: Fetch(follow: m["follow"] as? Bool ?? false, home: url.host ?? ""), delegateQueue: nil)
        s.dataTask(with: r) { data, response, err in
            guard let h = response as? HTTPURLResponse, let data, data.count < 150_000_000 else { then(.failure(err ?? Trouble("failed"))); return }
            then(.success(["status": h.statusCode, "etag": h.value(forHTTPHeaderField: "ETag") ?? "", "type": h.value(forHTTPHeaderField: "Content-Type") ?? "", "url": h.url?.absoluteString ?? "", "body": data.base64EncodedString()]))
        }.resume()
        s.finishTasksAndInvalidate()
    }
    private static func fine(_ u: URL) -> Bool { u.scheme == "https" || (u.scheme == "http" && Sites.isLocal(u.host ?? "")) }
    func urlSession(_ s: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse, newRequest r: URLRequest, completionHandler done: @escaping (URLRequest?) -> Void) {
        guard follow, let u = r.url, Fetch.fine(u) else { done(nil); return }
        var next = r
        if u.host != home { next.setValue(nil, forHTTPHeaderField: "Authorization") } // A password isn't handed on to another place.
        done(next)
    }
}
