import UIKit
import WebKit

/// One open tab: WebKit's page view, with our rules around it.
final class Page: NSObject {
    let id: String, isPrivate: Bool, view: WKWebView
    private weak var home: Home?
    private var shields: Shields { .shared }
    private let control: WKUserContentController
    /// The address of the page being shown or loaded.
    private(set) var url = ""
    /// Whether it shows an app that came with the browser. Only those can load their files or talk to the interface.
    private(set) var trusted = false
    private var bridged = false
    /// Where the interface last sent it. WebKit's own idea of the address can still be the page before when it asks whether to go.
    private var asked = ""
    private var isDesktop = UIDevice.current.userInterfaceIdiom == .pad
    private var wentHttps: String?
    private var insecureOk = Set<String>()
    private var watching: [NSKeyValueObservation] = []
    private var arrived = true
    private var fell = Date.distantPast
    private var armed = ""
    fileprivate var loads: [ObjectIdentifier: String] = [:] // Names of files on their way.

    /// Runs apart from the page's own scripts, which can't see or change it.
    static let apart = WKContentWorld.defaultClient
    /// Remembers what was last touched, as WebKit only tells an app about links.
    private static let touched = "addEventListener('pointerdown',(e)=>{const p=e.composedPath();const i=p.find((n)=>n.tagName==='IMG');const a=p.find((n)=>n.tagName==='A');globalThis.yggTouched={image:/^https?:/.test(i?.currentSrc??'')?i.currentSrc:'',text:(a?.textContent||i?.alt||'').trim().slice(0,200)}},{capture:true,passive:true})"
    private static let quiet = "try{Object.defineProperty(Navigator.prototype,'globalPrivacyControl',{get:()=>true,configurable:true,enumerable:true})}catch{}"
    private static let players = ["www.youtube.com", "m.youtube.com", "www.youtube-nocookie.com"] // Players also sit inside other sites' pages.
    private static let wire = "globalThis.yggApp={postMessage:(t)=>webkit.messageHandlers.yggApp.postMessage(t),onmessage:null}"

    /// - Parameter given: how WebKit wants a window made that a page opened itself
    init(_ home: Home, id: String, isPrivate: Bool, given: WKWebViewConfiguration? = nil) {
        self.home = home; self.id = id; self.isPrivate = isPrivate
        let c = given ?? WKWebViewConfiguration()
        control = WKUserContentController()
        c.userContentController = control
        if given == nil {
            c.websiteDataStore = isPrivate ? home.privateStore : .default()
            c.setURLSchemeHandler(home.files, forURLScheme: "ygg")
            // Sites look for these words before they let anyone sign in.
            let v = ProcessInfo.processInfo.operatingSystemVersion
            c.applicationNameForUserAgent = "Version/\(v.majorVersion).\(v.minorVersion) Mobile/15E148 Safari/604.1"
            c.allowsInlineMediaPlayback = true
            c.mediaTypesRequiringUserActionForPlayback = .audio
            c.preferences.javaScriptCanOpenWindowsAutomatically = false
            c.preferences.isElementFullscreenEnabled = true
        }
        view = WKWebView(frame: .zero, configuration: c)
        super.init()
        view.navigationDelegate = self
        view.uiDelegate = self
        view.allowsBackForwardNavigationGestures = true
        view.allowsLinkPreview = false
        view.isFindInteractionEnabled = true
        #if DEBUG
        view.isInspectable = true
        #endif
        let pull = UIRefreshControl()
        pull.addAction(UIAction { [weak self, weak pull] _ in self?.reload(); DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { pull?.endRefreshing() } }, for: .valueChanged)
        view.scrollView.refreshControl = pull
        watching = [
            view.scrollView.observe(\.contentOffset, options: [.old, .new]) { [weak self] s, c in
                guard let self, let a = c.oldValue, let b = c.newValue, a.y != b.y, s.isDragging || s.isDecelerating || b.y <= 0 else { return }
                self.home?.scrolled(self, b.y, by: b.y - a.y, room: s.contentSize.height + s.adjustedContentInset.bottom - s.bounds.height)
            },
            view.observe(\.estimatedProgress) { [weak self] _, _ in self?.state() },
            view.observe(\.title) { [weak self] _, _ in self?.state() },
            view.observe(\.canGoBack) { [weak self] _, _ in self?.state() },
            view.observe(\.canGoForward) { [weak self] _, _ in self?.state() },
            view.observe(\.url) { [weak self] v, _ in guard let self, let u = v.url, u.absoluteString != "about:blank" else { return }; self.url = Address.outside(u); self.state() },
        ]
        wish()
        arm("")
    }

    func tell(_ what: String, _ more: [String: Any] = [:]) { home?.tell(what, more.merging(["id": id]) { a, _ in a }) }
    private func state() {
        guard home != nil else { return }
        tell("page", ["url": url, "title": view.title ?? "", "progress": view.isLoading ? min(99, Int(view.estimatedProgress * 100)) : 100, "back": view.canGoBack, "forward": view.canGoForward, "blocked": NSNull()])
        if !arrived, let t = view.title, !t.isEmpty { arrive() }
    }
    private func arrive() { arrived = true; tell("arrived", ["url": url, "title": view.title ?? ""]) }

    func wish() {
        guard let home else { return }
        view.pageZoom = CGFloat(min(300, max(50, home.wishes["zoom"] as? Int ?? 100))) / 100
        view.configuration.preferences.isFraudulentWebsiteWarningEnabled = home.wishes["safe"] as? Bool ?? true
    }

    /// Gives the page the rules and scripts for where it's going. Has to be done before it goes.
    func arm(_ host: String) {
        let key = "\(host) \(shields.turn) \(trusted)"
        guard key != armed else { return }
        armed = key
        control.removeAllContentRuleLists()
        control.removeAllUserScripts()
        control.addUserScript(WKUserScript(source: Page.touched, injectionTime: .atDocumentStart, forMainFrameOnly: false, in: Page.apart))
        if trusted != bridged {
            bridged = trusted
            if trusted { control.add(Ear { [weak self] in self?.heard($0) }, name: "yggApp") } else { control.removeScriptMessageHandler(forName: "yggApp") }
        }
        if trusted { control.addUserScript(WKUserScript(source: Page.wire, injectionTime: .atDocumentStart, forMainFrameOnly: true)); return }
        control.addUserScript(WKUserScript(source: Page.quiet, injectionTime: .atDocumentStart, forMainFrameOnly: false))
        guard !shields.offFor(host) else { return }
        shields.lists.forEach(control.add)
        for h in Set(Page.players + [host]) { if let code = shields.script(h) { control.addUserScript(WKUserScript(source: "if(location.hostname===\(Scriptlets.quote(h))){\(code)}", injectionTime: .atDocumentStart, forMainFrameOnly: false)) } }
    }
    func rearm() { arm(Sites.hostOf(url)) }

    /// The bundled apps ask the interface for the lists it keeps for them. No other page has this.
    private func heard(_ m: WKScriptMessage) {
        guard trusted, m.frameInfo.isMainFrame, m.frameInfo.securityOrigin.protocol == "ygg", let text = m.body as? String, let said = Home.read(text) else { return }
        let app = String(m.frameInfo.securityOrigin.host.dropLast(Address.apps.count))
        home?.ask("app", id, ["app": app, "private": isPrivate, "say": said["say"] ?? NSNull()]) { [weak self] a in
            self?.view.callAsyncJavaScript("globalThis.yggApp?.onmessage?.({data:t})", arguments: ["t": Home.write(["re": said["n"] ?? 0, "got": a ?? NSNull()])], in: nil, in: .page)
        }
    }

    // ── Going places ──

    /// Stops at a warning instead of a site known to be dangerous.
    private func stopped(_ to: String) -> Bool {
        guard let listed = Dangers.shared.check(to) else { return false }
        url = to
        view.stopLoading()
        tell("failed", ["url": to, "why": "danger", "http": "", "listed": listed])
        return true
    }
    func allowDanger(_ at: String) { Dangers.shared.trust(at); go(at) }
    func allowHttp(_ at: String) { insecureOk.insert(Sites.hostOf(at)); go(at) }

    func go(_ to: String) {
        guard let u = Address.inside(to), !stopped(to) else { return }
        url = to; asked = to
        trusted = u.scheme == "ygg" && u.host?.hasSuffix(Address.apps) == true
        var r = URLRequest(url: u)
        if u.scheme != "ygg" { r.setValue("1", forHTTPHeaderField: "Sec-GPC"); r.setValue("1", forHTTPHeaderField: "DNT") }
        view.load(r)
        state()
    }
    func reload() { if view.url == nil { go(url) } else { view.reload() } }
    func desktop(_ on: Bool) { isDesktop = on; view.reload() }

    /// What it was showing, how it got there, and where on the page.
    func save() -> (url: String, state: Any?) { (url, view.interactionState) }
    func restore(_ kept: (url: String, state: Any?)) {
        url = kept.url; asked = url
        trusted = Sites.hostOf(url).hasSuffix(Address.apps)
        if let s = kept.state { view.interactionState = s } else { go(url) }
    }
    func close() {
        watching = []
        view.stopLoading(); view.navigationDelegate = nil; view.uiDelegate = nil
        control.removeAllScriptMessageHandlers(); control.removeAllUserScripts(); control.removeAllContentRuleLists()
        view.removeFromSuperview()
        home = nil
    }

    /// A small copy of the site's own picture, from the site itself.
    private func icon() {
        guard !isPrivate, let host = view.url?.host, view.url?.scheme?.hasPrefix("http") == true else { return }
        view.evaluateJavaScript("[...document.querySelectorAll('link[rel~=\"icon\"],link[rel=\"apple-touch-icon\"]')].sort((a,b)=>(b.rel==='apple-touch-icon')-(a.rel==='apple-touch-icon')).map((l)=>l.href).filter((u)=>!/\\.svg($|\\?)/.test(u))[0]??new URL('/favicon.ico',location).href", in: nil, in: Page.apart) { [weak self] got in
            guard case .success(let v) = got, let s = v as? String, let u = URL(string: s), u.scheme == "https" || Sites.isLocal(u.host ?? "") else { return }
            Page.pictures.dataTask(with: u) { data, _, _ in
                guard let data, data.count < 2_000_000, let small = UIImage(data: data)?.preparingThumbnail(of: CGSize(width: 48, height: 48))?.pngData() else { return }
                DispatchQueue.main.async { self?.tell("icon", ["host": host, "icon": "data:image/png;base64," + small.base64EncodedString()]) }
            }.resume()
        }
    }
    private static let pictures: URLSession = { let c = URLSessionConfiguration.ephemeral; c.timeoutIntervalForRequest = 15; c.httpShouldSetCookies = false; return URLSession(configuration: c) }()
}

/// Passes on what a page says without holding on to whoever listens.
final class Ear: NSObject, WKScriptMessageHandler {
    let then: (WKScriptMessage) -> Void
    init(_ then: @escaping (WKScriptMessage) -> Void) { self.then = then }
    func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) { then(m) }
}

extension Page: WKNavigationDelegate {
    func webView(_ v: WKWebView, decidePolicyFor a: WKNavigationAction, preferences p: WKWebpagePreferences, decisionHandler done: @escaping (WKNavigationActionPolicy, WKWebpagePreferences) -> Void) {
        p.preferredContentMode = isDesktop ? .desktop : .mobile
        guard let u = a.request.url, let home else { done(.cancel, p); return }
        let to = u.absoluteString, scheme = u.scheme?.lowercased() ?? "", main = a.targetFrame?.isMainFrame ?? false
        if a.shouldPerformDownload { done(.download, p); return }
        if scheme == "ygg" {
            // Nobody else's page may open ours. Going there is only ever asked for by the interface, or an app of ours.
            let known = Address.outside(u) == asked || a.navigationType == .backForward || a.navigationType == .reload
            guard main ? known || (trusted && u.host == v.url?.host) : trusted else { done(.cancel, p); DispatchQueue.main.async { [weak self] in self?.state() }; return }
            if main { url = Address.outside(u) }
            if main { trusted = u.host?.hasSuffix(Address.apps) == true; arm(u.host ?? "") }
            done(.allow, p); return
        }
        guard scheme == "http" || scheme == "https" else {
            if ["about", "data", "blob"].contains(scheme) { done(.allow, p); return }
            if main || a.targetFrame == nil { home.outside(self, u) }
            done(.cancel, p); return
        }
        let stay = WKNavigationActionPolicy(rawValue: WKNavigationActionPolicy.allow.rawValue + 2) ?? .allow // Links stay here, rather than opening another app unasked.
        if a.targetFrame == nil { done(.allow, p); return } // A new window. It asks again for itself.
        if !main { done(Dangers.shared.check(to) == nil ? .allow : .cancel, p); return }
        let host = u.host?.lowercased() ?? ""
        if stopped(to) { done(.cancel, p); return }
        let plain = a.request.httpMethod == "GET" && a.navigationType != .backForward
        if plain, scheme == "http", home.wishes["https"] as? Bool ?? true, !Sites.isLocal(host), !insecureOk.contains(host), u.port == nil { done(.cancel, p); wentHttps = to; go("https" + to.dropFirst(4)); return }
        if plain, let clean = home.clean(to) { done(.cancel, p); go(clean); return }
        trusted = false
        url = to; asked = ""
        shields.whenRead { [self] in arm(host); done(stay, p) }
    }
    func webView(_ v: WKWebView, decidePolicyFor r: WKNavigationResponse, decisionHandler done: @escaping (WKNavigationResponsePolicy) -> Void) {
        let given = (r.response as? HTTPURLResponse)?.value(forHTTPHeaderField: "Content-Disposition")?.lowercased().hasPrefix("attachment") ?? false
        done(r.canShowMIMEType && !given ? .allow : r.isForMainFrame || given ? .download : .cancel)
    }
    func webView(_ v: WKWebView, didStartProvisionalNavigation n: WKNavigation!) { state() }
    func webView(_ v: WKWebView, didCommit n: WKNavigation!) {
        url = Address.outside(v.url)
        home?.arriving(self)
        wentHttps = nil
        arrived = false
        state()
    }
    func webView(_ v: WKWebView, didFinish n: WKNavigation!) { if !arrived { arrive() }; state(); icon() }
    func webView(_ v: WKWebView, didFail n: WKNavigation!, withError e: Error) { state() }
    func webView(_ v: WKWebView, didFailProvisionalNavigation n: WKNavigation!, withError e: Error) {
        let err = e as NSError
        state()
        guard err.domain == NSURLErrorDomain, err.code != NSURLErrorCancelled else { return } // The rest is us: a file being saved, or an address that was changed.
        let at = (err.userInfo[NSURLErrorFailingURLErrorKey] as? URL).map(Address.outside) ?? url
        let was = wentHttps
        wentHttps = nil
        tell("failed", ["url": at, "why": Page.why(err.code), "http": was.map { "https" + $0.dropFirst(4) == at ? $0 : "" } ?? ""])
    }
    static func why(_ code: Int) -> String {
        let why: String
        switch code {
        case NSURLErrorCannotFindHost, NSURLErrorDNSLookupFailed, NSURLErrorNotConnectedToInternet: why = "name"
        case NSURLErrorTimedOut: why = "slow"
        case NSURLErrorHTTPTooManyRedirects: why = "loop"
        case NSURLErrorClientCertificateRequired ... NSURLErrorSecureConnectionFailed: why = "certificate"
        case NSURLErrorCannotConnectToHost, NSURLErrorNetworkConnectionLost, NSURLErrorBadServerResponse: why = "connect"
        default: why = "other"
        }
        return why
    }
    func webView(_ v: WKWebView, didReceive c: URLAuthenticationChallenge, completionHandler done: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {
        let m = c.protectionSpace.authenticationMethod
        guard [NSURLAuthenticationMethodHTTPBasic, NSURLAuthenticationMethodHTTPDigest, NSURLAuthenticationMethodDefault].contains(m), let home else { done(.performDefaultHandling, nil); return } // A certificate that can't be trusted is never carried on past.
        home.ask("signin", id, ["host": c.protectionSpace.host, "realm": c.protectionSpace.realm ?? ""]) { a in
            if let user = a?["user"] as? String { done(.useCredential, URLCredential(user: user, password: a?["pass"] as? String ?? "", persistence: .forSession)) } else { done(.cancelAuthenticationChallenge, nil) }
        }
    }
    func webViewWebContentProcessDidTerminate(_ v: WKWebView) {
        // Usually the system wanted the memory. The page in view comes straight back, unless that happens again.
        if home?.isShown(self) == true, Date().timeIntervalSince(fell) > 20 { fell = Date(); reload() } else { home?.lost(self, crashed: home?.isShown(self) == true) }
    }
    func webView(_ v: WKWebView, navigationAction a: WKNavigationAction, didBecome d: WKDownload) { d.delegate = self }
    func webView(_ v: WKWebView, navigationResponse r: WKNavigationResponse, didBecome d: WKDownload) { d.delegate = self }
}

extension Page: WKUIDelegate {
    func webView(_ v: WKWebView, createWebViewWith c: WKWebViewConfiguration, for a: WKNavigationAction, windowFeatures f: WKWindowFeatures) -> WKWebView? {
        guard let home else { return nil }
        let made = home.opened(self, c)
        made.trusted = trusted && a.request.url?.scheme == "ygg"
        return made.view
    }
    func webViewDidClose(_ v: WKWebView) { tell("closing") }
    func webView(_ v: WKWebView, requestMediaCapturePermissionFor o: WKSecurityOrigin, initiatedByFrame f: WKFrameInfo, type: WKMediaCaptureType, decisionHandler done: @escaping (WKPermissionDecision) -> Void) {
        guard let home else { done(.deny); return }
        home.ask(type == .camera ? "camera" : type == .microphone ? "microphone" : "camera+microphone", id, ["host": o.host]) { done($0?["yes"] as? Bool == true ? .grant : .deny) }
    }
    /// A press held on a link or picture opens the interface's own panel.
    func webView(_ v: WKWebView, contextMenuConfigurationForElement e: WKContextMenuElementInfo, completionHandler done: @escaping (UIContextMenuConfiguration?) -> Void) {
        done(nil)
        let link = e.linkURL
        v.evaluateJavaScript("globalThis.yggTouched", in: nil, in: Page.apart) { [weak self] got in
            let t = (try? got.get()) as? [String: Any]
            let image = t?["image"] as? String ?? ""
            let web = link.map { ["http", "https"].contains($0.scheme?.lowercased() ?? "") } ?? false
            if web || !image.isEmpty { self?.tell("held", ["link": web ? link!.absoluteString : "", "image": image, "text": t?["text"] as? String ?? ""]) }
        }
    }
    func webView(_ v: WKWebView, runJavaScriptAlertPanelWithMessage m: String, initiatedByFrame f: WKFrameInfo, completionHandler done: @escaping () -> Void) { home?.say(self, f, m, no: false) { _ in done() } ?? done() }
    func webView(_ v: WKWebView, runJavaScriptConfirmPanelWithMessage m: String, initiatedByFrame f: WKFrameInfo, completionHandler done: @escaping (Bool) -> Void) { home?.say(self, f, m, no: true) { done($0 != nil) } ?? done(false) }
    func webView(_ v: WKWebView, runJavaScriptTextInputPanelWithPrompt m: String, defaultText t: String?, initiatedByFrame f: WKFrameInfo, completionHandler done: @escaping (String?) -> Void) { home?.say(self, f, m, no: true, text: t ?? "", then: done) ?? done(nil) }
}

/// Files go to Yggdrasil's folder in the Files app, once the person says yes.
extension Page: WKDownloadDelegate {
    func fetch(_ from: String) { if let u = URL(string: from) { view.startDownload(using: URLRequest(url: u)) { $0.delegate = self } } }

    func download(_ d: WKDownload, decideDestinationUsing r: URLResponse, suggestedFilename name: String, completionHandler done: @escaping (URL?) -> Void) {
        let from = d.originalRequest?.url?.absoluteString ?? ""
        guard let home else { done(nil); return }
        if Dangers.shared.check(from) != nil { tell("notice", ["text": "\(name) wasn’t saved. The site it comes from is known to be dangerous."]); done(nil); return }
        home.ask("download", id, ["name": name, "size": r.expectedContentLength, "host": r.url?.host ?? Sites.hostOf(url)]) { [self] a in
            guard a?["yes"] as? Bool == true else { done(nil); return }
            let to = Home.place(for: name)
            loads[ObjectIdentifier(d)] = to.lastPathComponent
            done(to)
        }
    }
    func downloadDidFinish(_ d: WKDownload) { if let name = loads.removeValue(forKey: ObjectIdentifier(d)) { tell("notice", ["text": "\(name) was saved to Files."]) } }
    func download(_ d: WKDownload, didFailWithError e: Error, resumeData: Data?) { if let name = loads.removeValue(forKey: ObjectIdentifier(d)) { tell("notice", ["text": "\(name) couldn’t be saved."]) } }
}
