import Foundation
import Network

/// Sites known for phishing, scams and malware. The list is on the device, so nobody is told which addresses are opened.
final class Dangers {
    static let shared = Dangers()
    var on = true
    private var listed: [UInt64] = []
    private var trusted = Set<String>() // What a person chose to open anyway, until the app closes.
    private let file = ownFolder("filters").appendingPathComponent("dangers.z")
    private let paths = NWPathMonitor()

    func start() {
        paths.start(queue: .global(qos: .utility))
        DispatchQueue.global(qos: .userInitiated).async { [self] in
            let kept = (try? Data(contentsOf: file).unpacked).map(Dangers.unpack)
            let list = kept ?? (try? Data(contentsOf: bundled("filters/dangers.z")).unpacked).map(Dangers.unpack) ?? []
            DispatchQueue.main.async { self.listed = list }
            DispatchQueue.global(qos: .utility).asyncAfter(deadline: .now() + 20) { self.refresh() }
        }
    }
    /// The listed domain this address belongs to, or nil.
    func check(_ url: String) -> String? { on ? Dangers.find(listed, Sites.hostOf(url)).flatMap { trusted.contains($0) ? nil : $0 } : nil }
    func trust(_ url: String) { if let d = Dangers.find(listed, Sites.hostOf(url)) { trusted.insert(d) } }

    /// Daily on Wi-Fi, and every three days otherwise: it's four megabytes.
    private func refresh() {
        guard on, paths.currentPath.status == .satisfied else { return }
        let at = (try? file.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate ?? Shields.installed
        guard Date().timeIntervalSince(at) > (paths.currentPath.isExpensive ? 3 : 1) * 86_400 else { return }
        URLSession(configuration: .ephemeral).dataTask(with: URL(string: Dangers.list)!) { [self] data, _, _ in
            guard let data, let text = String(data: data, encoding: .utf8) else { return } // Offline. The next start tries again.
            let hosts = text.split(whereSeparator: \.isNewline).compactMap(Dangers.hostIn)
            guard hosts.count > 50_000 else { return }
            let made = Dangers.pack(hosts)
            try? Dangers.bytes(made).packed.write(to: file, options: .atomic)
            DispatchQueue.main.async { self.listed = made }
        }.resume()
    }

    // The same list, and the same way of keeping it, as src/shared/dangers.js.
    static let list = "https://raw.githubusercontent.com/hagezi/dns-blocklists/main/adblock/tif.medium.txt"
    static func hostIn(_ line: Substring) -> String? {
        guard line.hasPrefix("||"), line.hasSuffix("^"), line.count > 3 else { return nil }
        let h = line.dropFirst(2).dropLast()
        return h.utf8.allSatisfy({ (97...122).contains($0) || (48...57).contains($0) || $0 == 46 || $0 == 45 }) ? String(h) : nil
    }
    private static func fnv(_ text: Substring, _ seed: UInt32) -> UInt32 {
        var h = seed
        for c in text.utf16 { h = (h ^ UInt32(c)) &* 0x01000193 }
        h = (h ^ (h >> 16)) &* 0x85ebca6b
        return h ^ (h >> 13)
    }
    private static func key(_ host: Substring) -> UInt64 { UInt64(fnv(host, 0x811c9dc5)) << 32 | UInt64(fnv(host, 0x3c6ef372)) }
    static func pack(_ hosts: [String]) -> [UInt64] { hosts.map { key(Substring($0)) }.sorted() }
    static func unpack(_ d: Data) -> [UInt64] {
        d.withUnsafeBytes { b in (0..<b.count / 8).map { i in UInt64(UInt32(littleEndian: b.loadUnaligned(fromByteOffset: i * 8, as: UInt32.self))) << 32 | UInt64(UInt32(littleEndian: b.loadUnaligned(fromByteOffset: i * 8 + 4, as: UInt32.self))) } }
    }
    static func bytes(_ list: [UInt64]) -> Data {
        var out = Data(capacity: list.count * 8)
        for k in list { for half in [UInt32(truncatingIfNeeded: k >> 32), UInt32(truncatingIfNeeded: k)] { withUnsafeBytes(of: half.littleEndian) { out.append(contentsOf: $0) } } }
        return out
    }
    /// The entry that covers this host: itself, or a domain it belongs to.
    static func find(_ list: [UInt64], _ host: String) -> String? {
        var h = Substring(host.hasSuffix(".") ? String(host.dropLast()) : host)
        while let dot = h.firstIndex(of: ".") {
            let k = key(h)
            var low = 0, high = list.count
            while low < high { let m = (low + high) / 2; if list[m] < k { low = m + 1 } else { high = m } }
            if low < list.count, list[low] == k { return String(h) }
            h = h[h.index(after: dot)...]
        }
        return nil
    }
}
