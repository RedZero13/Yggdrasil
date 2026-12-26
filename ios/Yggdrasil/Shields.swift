import Foundation
import os
import WebKit

/// The blocker. WebKit does the work, from rules made out of the usual lists by src/shared/content-rules.js. Here they're
/// made ready once and kept, chosen by what's switched on, and joined by the small scripts some sites need.
final class Shields {
    static let shared = Shields()
    static let groups = ["ads", "trackers", "annoyances", "ai"]
    static let log = Logger(subsystem: "world.terratalesmedia.yggdrasil", category: "shields")
    /// When this version of the app was put on the device.
    static let installed = (try? Bundle.main.bundleURL.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate ?? Date()

    private(set) var on = true
    private(set) var off = Set<String>()
    private var wanted = Set(Shields.groups)
    private var made: [String: WKContentRuleList] = [:]
    /// Goes up whenever pages should be given their rules again.
    private(set) var turn = 0
    var changed: () -> Void = {}
    private(set) var problems: [String] = []
    private(set) var sites = Sites("")
    private var scriptsOn: [String: [String]] = [:], scriptsOff: [String: [String]] = [:]
    private var scriptlets = Scriptlets([:])
    private var compiled: [String: String] = [:]
    private var waiting: [() -> Void]? = []
    private var working = false, again = false
    private let dir = ownFolder("filters")
    private let store = WKContentRuleListStore.default()!
    var settled: Bool { !working && waiting == nil }

    var lists: [WKContentRuleList] { made.filter { wanted.contains(String($0.key.split(separator: "-")[0])) }.map(\.value) }
    func offFor(_ host: String) -> Bool { !on || off.contains { host == $0 || host.hasSuffix("." + $0) } }

    func start() {
        DispatchQueue.global(qos: .userInitiated).async { [self] in
            let list = Sites((try? String(decoding: Data(contentsOf: bundled("filters/suffixes.z")).unpacked, as: UTF8.self)) ?? "")
            let small = Scriptlets.read((try? Data(contentsOf: bundled("filters/resources.z")).unpacked) ?? Data())
            let (yes, no) = readScripts()
            DispatchQueue.main.async { [self] in sites = list; scriptlets = small; scriptsOn = yes; scriptsOff = no; ready() }
        }
    }
    func choose(on: Bool, off: Set<String>, groups: Set<String>) {
        guard on != self.on || off != self.off || groups != wanted else { return }
        self.on = on; self.off = off
        let more = !groups.subtracting(wanted).isEmpty
        wanted = groups
        stir()
        if more { ready() }
    }
    private func stir() { turn += 1; compiled = [:]; changed() }

    /// Runs `then` once what was kept from last time is there. A page waits for it, and no longer than a moment.
    func whenRead(_ then: @escaping () -> Void) { if waiting == nil { then() } else { waiting!.append(then) } }
    private func read() { let all = waiting ?? []; waiting = nil; all.forEach { $0() } }

    // ── Making rules ready ──

    private struct Made: Decodable { let version: String; let lists: [String] }
    private func source() -> (URL, Made)? {
        for at in [dir.appendingPathComponent("now"), bundled("filters")] {
            guard let d = try? Data(contentsOf: at.appendingPathComponent("lists.json")), let m = try? JSONDecoder().decode(Made.self, from: d) else { continue }
            // Lists that came with a newer app win over ones fetched before it.
            if at != bundled("filters"), let when = Double(m.version), when < Shields.installed.timeIntervalSince1970 { continue }
            return (at, m)
        }
        return nil
    }
    private func ready() {
        if working { again = true; return }
        guard let (at, from) = source() else { read(); return }
        working = true
        let names = from.lists.filter { wanted.contains(String($0.split(separator: "-")[0])) }
        let id = { (n: String) in "\(n)@\(from.version)" }
        var missing: [String] = []
        let looks = DispatchGroup()
        for n in names { looks.enter(); store.lookUpContentRuleList(forIdentifier: id(n)) { [self] list, _ in if let list { made[n] = list } else { missing.append(n) }; looks.leave() } }
        looks.notify(queue: .main) { [self] in
            stir(); read()
            let start = Date()
            func next() {
                guard let n = missing.first else { finish(); return }
                missing.removeFirst()
                DispatchQueue.global(qos: .userInitiated).async { [self] in // Reading eight megabytes shouldn't hold up a tap.
                    let text = (try? Data(contentsOf: at.appendingPathComponent(n + ".z")).unpacked).map { String(decoding: $0, as: UTF8.self) }
                    DispatchQueue.main.async { [self] in
                        store.compileContentRuleList(forIdentifier: id(n), encodedContentRuleList: text ?? "") { [self] list, err in
                            if let list { made[n] = list; stir() } else { problems.append("\(n): \(err?.localizedDescription ?? "")"); Shields.log.error("\(n, privacy: .public) couldn't be made ready: \(String(describing: err), privacy: .public)") }
                            next()
                        }
                    }
                }
            }
            func finish() {
                if !names.isEmpty { Shields.log.info("\(names.count) lists ready after \(Date().timeIntervalSince(start), format: .fixed(precision: 1), privacy: .public) s") }
                store.getAvailableContentRuleListIdentifiers { [store] all in for old in all ?? [] where !old.hasSuffix("@" + from.version) { store.removeContentRuleList(forIdentifier: old) { _ in } } }
                working = false
                if again { again = false; ready() }
            }
            next()
        }
    }

    // ── Newer lists, once a week. The interface fetches and converts them, as that code is shared with the build. ──

    var due: Bool { Date().timeIntervalSince(max(Shields.installed, (try? dir.appendingPathComponent("now/lists.json").resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate ?? .distantPast)) > 7 * 86_400 }
    func take(_ name: String, _ text: String) throws {
        guard name.range(of: "^[a-z]+(-(block|hide))?$", options: .regularExpression) != nil, text.utf8.count > (name.hasPrefix("ai") || name.hasSuffix("hide") ? 2 : 100_000) else { throw Trouble("too small") }
        let to = dir.appendingPathComponent("new")
        try FileManager.default.createDirectory(at: to, withIntermediateDirectories: true)
        try Data(text.utf8).packed.write(to: to.appendingPathComponent(name + ".z"))
    }
    func took(_ lists: [String]) throws {
        let new = dir.appendingPathComponent("new"), now = dir.appendingPathComponent("now")
        guard lists.count > 4 else { throw Trouble("not all there") }
        try JSONSerialization.data(withJSONObject: ["version": String(Int(Date().timeIntervalSince1970)), "lists": lists]).write(to: new.appendingPathComponent("lists.json"))
        try? FileManager.default.removeItem(at: now)
        try FileManager.default.moveItem(at: new, to: now)
        start()
    }

    // ── Scripts that go into pages before their own do ──

    private func readScripts() -> ([String: [String]], [String: [String]]) {
        guard let (at, _) = source(), let d = try? Data(contentsOf: at.appendingPathComponent("scripts.z")).unpacked, let j = try? JSONDecoder().decode([String: [String: [String]]].self, from: d) else { return ([:], [:]) }
        return (j["on"] ?? [:], j["off"] ?? [:])
    }
    func scripts(_ host: String) -> [String] {
        let names = sites.names(host)
        let not = Set(names.flatMap { scriptsOff[$0] ?? [] })
        var seen = Set<String>()
        return names.flatMap { scriptsOn[$0] ?? [] }.filter { !not.contains($0) && seen.insert($0).inserted }
    }
    /// What to run in a site's pages, or nil when it needs nothing.
    func script(_ host: String) -> String? {
        guard !host.isEmpty, !offFor(host) else { return nil }
        let made = compiled[host] ?? scriptlets.compile(scripts(host)) ?? ""
        compiled[host] = made
        return made.isEmpty ? nil : made
    }
}

/// Small scripts that some sites need before their own run, such as those that take the advertisements out of what a video
/// player is told to play. The rules name a script and what to give it: "set, playerResponse.adSlots, undefined".
struct Scriptlets {
    struct Script { let body: String, needs: [String] }
    let all: [String: Script]
    init(_ all: [String: Script]) { self.all = all }

    private struct File: Decodable { struct One: Decodable { let name: String, aliases: [String], body: String, dependencies: [String] }; let scriptlets: [One] }
    static func read(_ d: Data) -> Scriptlets {
        var all: [String: Script] = [:]
        for s in (try? JSONDecoder().decode(File.self, from: d))?.scriptlets ?? [] { for n in [s.name] + s.aliases { all[n] = Script(body: s.body, needs: s.dependencies) } }
        return Scriptlets(all)
    }

    /// One script for everything a page needs, or nil. Runs once in a page, however often it's asked to.
    func compile(_ rules: [String]) -> String? {
        var parts: [String] = [], have = Set<String>(), calls = ""
        for rule in rules {
            let said = Scriptlets.split(rule)
            guard let script = all[said[0].hasSuffix(".js") ? said[0] : said[0] + ".js"] else { continue }
            var queue = script.needs
            while let n = queue.popLast() { if have.insert(n).inserted, let need = all[n] { parts.append(need.body + ";"); queue += need.needs } }
            calls += "try{(\(script.body))(\(said.dropFirst().map { Scriptlets.quote($0.removingPercentEncoding ?? $0.replacingOccurrences(of: "%2C", with: ",")) }.joined(separator: ",")))}catch{}\n"
        }
        if calls.isEmpty { return nil }
        return "(()=>{const k=Symbol.for('ygg.scripts');if(document[k])return;Object.defineProperty(document,k,{value:1});var scriptletGlobals={};\n\(parts.joined(separator: "\n"))\nif(typeof safeSelf==='function')scriptletGlobals.safeSelf=safeSelf.safe=safeSelf();\n\(calls)})()"
    }
    /// On commas, except those with a backslash before them. Others inside a value are written %2C.
    static func split(_ rule: String) -> [String] {
        rule.replacingOccurrences(of: "\\,", with: "\u{0}").split(separator: ",", omittingEmptySubsequences: false).enumerated().map { n, part in
            let s = part.replacingOccurrences(of: "\u{0}", with: ",").trimmingCharacters(in: .whitespaces)
            return n > 0 && s.count > 1 && "'\"`".contains(s.first!) && s.last == s.first ? String(s.dropFirst().dropLast()) : s
        }
    }
    static func quote(_ s: String) -> String {
        var out = "\""
        for c in s.unicodeScalars {
            if c == "\"" || c == "\\" { out += "\\" + String(c) } else if c.value < 32 || c == "<" || c.value == 0x2028 || c.value == 0x2029 { out += String(format: "\\u%04x", c.value) } else { out.unicodeScalars.append(c) }
        }
        return out + "\""
    }
}
