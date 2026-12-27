import XCTest

/// The whole app on a simulator, used the way a person would. The pages come from ios/server.mjs.
final class UITests: XCTestCase {
    private let app = XCUIApplication()
    private var web: XCUIElementQuery { app.webViews }

    override func setUp() { continueAfterFailure = false }
    override func tearDown() {
        guard (testRun?.failureCount ?? 0) > 0 else { return }
        look("0 where it stopped")
        print("What was on the screen:\n" + app.debugDescription.prefix(12000))
    }
    /// Touches the place where it is. After a page changes process, the tests' own idea of what's in front can be out of date.
    private func press(_ e: XCUIElement) { see(e).coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap() }
    private func look(_ name: String) { let a = XCTAttachment(screenshot: XCUIScreen.main.screenshot()); a.name = name; a.lifetime = .keepAlways; add(a) }
    @discardableResult private func see(_ e: XCUIElement, _ why: String = "", _ s: Double = 30) -> XCUIElement { XCTAssertTrue(e.waitForExistence(timeout: s), "\(why) \(e)"); return e }
    private func says(_ text: String) -> XCUIElement { web.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", text)).firstMatch }
    private func go(_ to: String) {
        see(web.buttons.matching(NSPredicate(format: "label == 'Search or enter address' OR label BEGINSWITH 'Address:'")).firstMatch).tap()
        let field = see(web.textFields["Search or enter address"])
        field.typeText(to + "\n")
    }

    func testABrowserSomeoneCouldUse() {
        XCUIDevice.shared.orientation = UIDevice.current.userInterfaceIdiom == .pad ? .landscapeLeft : .portrait
        app.launch()
        see(web.buttons["Start browsing"], "the welcome", 60)
        look("1 welcome")
        web.buttons["Start browsing"].tap()
        see(web.buttons["Add site"])
        look("2 home")

        go("http://localhost:8123/")
        see(says("Hello from a page"))
        see(says("GPC true"), "privacy signal")
        see(says("Ad script blocked"), "blocking", 60)
        see(says("Tracker blocked"), "blocking")
        XCTAssertTrue(says("Desktop").exists == (UIDevice.current.userInterfaceIdiom == .pad))
        look("3 page")

        // A link that opens a tab of its own, and closing it.
        press(web.links["Opens another"])
        see(says("The other page"))
        look("4 second tab")
        if UIDevice.current.userInterfaceIdiom == .pad {
            see(web.buttons["Close Other"]).tap()
            see(says("Hello from a page"))
        }

        // Messages, and what a file asks.
        go("http://localhost:8123/asks")
        see(app.alerts.staticTexts["Is this all right?"])
        app.alerts.buttons["OK"].tap()
        see(says("You said true"))
        press(web.links["A file"])
        see(web.buttons["Save"]).tap()
        see(says("tide.txt was saved to Files."))

        // Panels come in front of the page, and it's still there after.
        web.buttons["Menu"].tap()
        see(web.buttons["Reading mode"])
        look("5 menu")
        web.buttons["Close"].firstMatch.tap()

        // An address that doesn't exist says so.
        go("http://localhost:8124/")
        see(says("The site didn’t answer"))
        look("6 trouble")

        // Reading mode, on a page long enough for it.
        go("http://localhost:8123/long")
        see(says("Paragraph 1"))
        web.buttons["Menu"].tap()
        see(web.buttons["Reading mode"]).tap()
        see(says("min read"), "reading mode")
        look("7 reading")
        web.buttons["Menu"].tap()
        see(web.buttons["Leave reading mode"])
        web.buttons["Settings"].firstMatch.tap()
        see(web.buttons["Shields"])
        look("8 settings")
        web.buttons["Close"].firstMatch.tap()
        see(web.buttons["Menu"]).tap()
        see(web.buttons["Leave reading mode"]).tap()
        see(says("Paragraph 1"))
        XCTAssertTrue(says("min read").waitForNonExistence(timeout: 20))

        // An app that came with the browser opens over a page that was there, loads its files and is answered. Then the page again.
        go("http://localhost:8123/other")
        see(says("The other page"))
        web.buttons["Home"].firstMatch.tap()
        see(web.buttons["Try"]).tap()
        see(says("Answer:"), "the app was answered")
        look("9 app")
        go("http://localhost:8123/long")
        see(says("Paragraph 1"))

        // On a phone the bar steps aside while scrolling down, and scrolling up brings it back.
        if UIDevice.current.userInterfaceIdiom == .phone {
            let page = web.element(boundBy: 0).frame.width > 0 ? app.windows.firstMatch : app
            func drag(_ a: Double, _ b: Double) { page.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: a)).press(forDuration: 0.05, thenDragTo: page.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: b))) }
            let tall = { [self] in web.allElementsBoundByIndex.map(\.frame).filter { $0.minY > 10 }.map(\.height).max() ?? 0 }
            let first = tall()
            drag(0.7, 0.3); sleep(2)
            look("9b tucked")
            XCTAssertGreaterThan(tall(), first + 40, "the page has the bar's room")
            drag(0.4, 0.7); sleep(2)
            XCTAssertEqual(tall(), first, accuracy: 1, "the bar is back")
        }

        // It all comes back.
        app.terminate()
        app.launch()
        see(says("Paragraph 1"), "the tab from before", 60)
        look("A again")
    }

    /// More than anyone would do: closed and opened again and again, turned, and touched everywhere at random.
    func testUnderStrain() {
        app.launch()
        let start = web.buttons["Start browsing"]
        if start.waitForExistence(timeout: 20) { start.tap() }
        for i in 0..<8 {
            app.terminate(); app.launch()
            if i % 2 == 0 { XCUIDevice.shared.press(.home); app.activate() }
        }
        see(web.buttons.firstMatch, "the interface", 60)
        for i in 0..<16 { XCUIDevice.shared.orientation = [.portrait, .landscapeLeft, .portraitUpsideDown, .landscapeRight][i % 4] }
        XCUIDevice.shared.orientation = .portrait
        var seed: UInt64 = 7
        func random() -> Double { seed = (seed &* 1103515245 &+ 12345) % 2147483648; return Double(seed) / 2147483648 }
        for i in 0..<220 {
            if app.state != .runningForeground {
                XCTAssertNotEqual(app.state, .notRunning, "the app ended by itself after \(i) touches")
                app.activate()
            }
            let at = app.coordinate(withNormalizedOffset: CGVector(dx: 0.02 + random() * 0.96, dy: 0.06 + random() * 0.88))
            if random() < 0.8 { at.tap() } else { at.press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.1 + random() * 0.8, dy: 0.2 + random() * 0.6))) }
        }
        look("B after random touches")
        app.terminate(); app.launch()
        see(web.buttons.firstMatch, "the interface again", 60)
    }
}
