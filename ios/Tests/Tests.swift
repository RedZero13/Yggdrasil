import WebKit
import XCTest
@testable import Yggdrasil

final class Tests: XCTestCase {
    private lazy var sites = Sites(String(decoding: try! Data(contentsOf: bundled("filters/suffixes.z")).unpacked, as: UTF8.self))

    func testKnowsWhichAddressesBelongTogether() {
        for (host, site) in ["a.b.example.co.uk": "example.co.uk", "example.com": "example.com", "www.city.kawasaki.jp": "city.kawasaki.jp", "a.b.c.kawasaki.jp": "b.c.kawasaki.jp", "me.github.io": "me.github.io", "localhost": "localhost", "10.0.2.2": "10.0.2.2", "com": "com"] { XCTAssertEqual(sites.siteOf(host), site) }
        XCTAssertEqual(sites.names("www.google.com"), ["www.google.com", "www.google.*", "google.com", "google.*", "com"])
        XCTAssertTrue(Sites.isLocal("192.168.1.4") && Sites.isLocal("nas") && Sites.isLocal("nas.local") && !Sites.isLocal("example.com"))
    }

    func testKeepsTheListOfDangersTheWayTheDesktopDoes() throws {
        let desktop = "f2717166080dff968bfb8e792895386c7c6d80bb67efb0a1"
        let made = Dangers.pack(["evil.example", "bad.test", "xn--80ak6aa92e.com"])
        XCTAssertEqual(Dangers.bytes(made).map { String(format: "%02x", $0) }.joined(), desktop)
        XCTAssertEqual(Dangers.unpack(Dangers.bytes(made)), made)
        XCTAssertEqual(Dangers.find(made, "www.login.bad.test."), "bad.test")
        for h in ["notbad.test", "test", ""] { XCTAssertNil(Dangers.find(made, h)) }
        XCTAssertEqual(Dangers.hostIn("||a-b.example^"), "a-b.example")
        for l in ["||a.example^$third-party", "! ||a.example^x", "||a*.example^"] { XCTAssertNil(Dangers.hostIn(Substring(l))) }
        let all = Dangers.unpack(try Data(contentsOf: bundled("filters/dangers.z")).unpacked)
        XCTAssertGreaterThan(all.count, 100_000)
        XCTAssertEqual(all, all.sorted())
        for h in ["www.google.com", "github.com", "wikipedia.org"] { XCTAssertNil(Dangers.find(all, h)) }
    }

    func testReadsRulesForScripts() {
        XCTAssertEqual(Scriptlets.split("aeld, click, a%2Cb, , c\\,d, 'q'"), ["aeld", "click", "a%2Cb", "", "c,d", "q"])
        XCTAssertEqual(Scriptlets.quote("a\"\\<"), "\"a\\\"\\\\\\u003c\"")
        XCTAssertNil(Scriptlets([:]).compile(["set, a, 1"]))
    }

    func testTakesTrackingPartsOutOfAddresses() {
        let h = Home()
        h.loadViewIfNeeded()
        h.tryOut(["do": "wishes", "tracking": "utm_\\w+|fbclid"])
        XCTAssertEqual(h.clean("https://a.test/x?utm_source=b&id=2&fbclid=3#top"), "https://a.test/x?id=2#top")
        XCTAssertEqual(h.clean("https://a.test/?fbclid=3"), "https://a.test/")
        XCTAssertNil(h.clean("https://a.test/?id=2"))
        XCTAssertNil(h.clean("https://a.test/#?fbclid=3"))
    }

    func testHasAReasonForEveryFailure() {
        for code in -4000 ... 0 { XCTAssertFalse(Page.why(code).isEmpty) }
        for code in [NSURLErrorSecureConnectionFailed, NSURLErrorServerCertificateHasBadDate, NSURLErrorServerCertificateUntrusted, NSURLErrorServerCertificateHasUnknownRoot, NSURLErrorClientCertificateRequired] { XCTAssertEqual(Page.why(code), "certificate") }
        XCTAssertEqual(Page.why(NSURLErrorCannotConnectToHost), "connect")
    }

    func testLocksAndUnlocks() throws {
        let k = Keep()
        let locked = try k.lock("Tides and moons")
        XCTAssertFalse(locked.contains("Tides"))
        XCTAssertEqual(try k.unlock(locked), "Tides and moons")
        XCTAssertThrowsError(try k.unlock("AAAA"))
        XCTAssertThrowsError(try k.save("../x", ""))
    }

    func testNamesFilesSafely() {
        XCTAssertEqual(Home.place(for: "../../a/b.pdf").lastPathComponent, "_.._a_b.pdf")
        XCTAssertEqual(Home.place(for: "").lastPathComponent, "File")
    }

    /// Every list has to be one WebKit accepts, or nothing of it is blocked.
    func testWebKitTakesEveryList() async throws {
        let lists = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: bundled("filters/lists.json"))) as? [String: Any])["lists"] as! [String]
        XCTAssertGreaterThan(lists.count, 6)
        for n in lists {
            let text = String(decoding: try Data(contentsOf: bundled("filters/\(n).z")).unpacked, as: UTF8.self)
            let start = Date()
            _ = try await WKContentRuleListStore.default().compileContentRuleList(forIdentifier: "test-\(n)", encodedContentRuleList: text)
            print("\(n): \(text.utf8.count / 1000) kB, \(String(format: "%.1f", Date().timeIntervalSince(start))) s")
            try? await WKContentRuleListStore.default().removeContentRuleList(forIdentifier: "test-\(n)") // Only tidying up; WebKit sometimes hasn't written it down yet.
        }
    }

    /// The interface and the bundled apps lock things and make ids, which WebKit only allows on addresses it counts as safe.
    @MainActor func testOurOwnPagesCountAsSecure() async throws {
        let c = WKWebViewConfiguration()
        c.setURLSchemeHandler(Files(), forURLScheme: "ygg")
        let v = WKWebView(frame: .zero, configuration: c)
        v.load(URLRequest(url: URL(string: "ygg://\(Address.face)/ui/mark.svg")!))
        for _ in 0..<400 { // Neither its address nor "not loading" says that the page is there: both are so before it is.
            if (try? await v.callAsyncJavaScript("return origin + document.readyState", contentWorld: .page)) as? String == "ygg://\(Address.face)complete" { break }
            try await Task.sleep(for: .milliseconds(50))
        }
        let said = try await v.callAsyncJavaScript("return [isSecureContext, typeof crypto.subtle, typeof crypto.randomUUID, origin].join()", contentWorld: .page)
        XCTAssertEqual(said as? String, "true,object,function,ygg://\(Address.face)")
    }
}
