import Foundation

/// Which addresses belong to the same site, from the Public Suffix List.
struct Sites {
    private let suffixes: Set<Substring>
    init(_ list: String) { suffixes = Set(list.split(whereSeparator: \.isNewline).filter { !$0.hasPrefix("//") }) }

    /// example.co.uk for www.example.co.uk. An IP address or a name without dots is its own site.
    func siteOf(_ host: String) -> String {
        if Sites.isAddress(host) { return host }
        var name = Substring(host), below = Substring(host)
        while true {
            // The longest suffix is met first. "!name" is an exception to a "*.parent" rule.
            if suffixes.contains("!" + name) { return String(name) }
            guard let dot = name.firstIndex(of: ".") else { return String(below) }
            let up = name[name.index(after: dot)...]
            if suffixes.contains(name) || suffixes.contains("*." + up) { return String(below) }
            below = name
            name = up
        }
    }
    /// A host, everything above it, and each of those with any ending: www.google.com, google.com, google.*
    func names(_ host: String) -> [String] {
        let site = siteOf(host)
        let stem = site.prefix { $0 != "." }
        var out: [String] = [], h = Substring(host)
        while true {
            out.append(String(h))
            if h.hasSuffix(site) { out.append(h.dropLast(site.count) + stem + ".*") }
            guard let dot = h.firstIndex(of: ".") else { return out }
            h = h[h.index(after: dot)...]
        }
    }

    static func isAddress(_ host: String) -> Bool { host.contains(":") || host.hasPrefix("[") || (!host.isEmpty && host.allSatisfy { ("0"..."9").contains($0) || $0 == "." }) }
    static func hostOf(_ url: String) -> String { URL(string: url)?.host?.lowercased() ?? "" }
    /// Addresses on this device or this network, where https usually can't exist.
    static func isLocal(_ host: String) -> Bool {
        !host.contains(".") || isAddress(host) || ["localhost", "local", "test", "internal", "lan", "home.arpa", "onion", "example", "invalid"].contains { host.hasSuffix("." + $0) }
    }
}

extension Data {
    /// The app's own files are packed with plain deflate, which Apple calls zlib.
    var unpacked: Data { get throws { try (self as NSData).decompressed(using: .zlib) as Data } }
    var packed: Data { get throws { try (self as NSData).compressed(using: .zlib) as Data } }
}
/// A file that came with the app, from the folder that scripts/ios.mjs fills.
func bundled(_ path: String) -> URL { Bundle.main.bundleURL.appendingPathComponent("site/" + path) }
/// The app's own folder. Not one that the Files app shows.
func ownFolder(_ name: String) -> URL {
    var at = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent(name)
    try? FileManager.default.createDirectory(at: at, withIntermediateDirectories: true)
    var v = URLResourceValues(); v.isExcludedFromBackup = name == "filters"
    try? at.setResourceValues(v)
    return at
}
