import CryptoKit
import Foundation
import Security

/// What the interface keeps: a few named files in the app's own folder, and secrets under a key that stays in the keychain of this device.
struct Keep {
    private let dir = ownFolder("kept")
    private func file(_ name: String) throws -> URL {
        guard name.range(of: "^[a-z]{1,20}$", options: .regularExpression) != nil else { throw Trouble("name") }
        return dir.appendingPathComponent(name + ".json")
    }

    func all() -> [String: String] {
        let files = (try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil)) ?? []
        return files.filter { $0.pathExtension == "json" }.reduce(into: [:]) { $0[$1.deletingPathExtension().lastPathComponent] = try? String(contentsOf: $1, encoding: .utf8) }
    }
    func save(_ name: String, _ text: String) throws { try Data(text.utf8).write(to: file(name), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication]) }

    private static let query: [CFString: Any] = [kSecClass: kSecClassGenericPassword, kSecAttrService: "yggdrasil", kSecAttrAccount: "key"]
    private func key() throws -> SymmetricKey {
        var found: CFTypeRef?
        let said = SecItemCopyMatching(Keep.query.merging([kSecReturnData: true]) { $1 } as CFDictionary, &found)
        if said == errSecSuccess, let d = found as? Data { return SymmetricKey(data: d) }
        guard said == errSecItemNotFound else { throw Trouble("keychain \(said)") } // Never a new key over one that can't be read just now.
        let new = SymmetricKey(size: .bits256)
        let add = Keep.query.merging([kSecValueData: new.withUnsafeBytes { Data($0) }, kSecAttrAccessible: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly]) { $1 }
        let kept = SecItemAdd(add as CFDictionary, nil)
        guard kept == errSecSuccess else { throw Trouble("keychain \(kept)") }
        return new
    }
    func lock(_ text: String) throws -> String { try AES.GCM.seal(Data(text.utf8), using: key()).combined!.base64EncodedString() }
    func unlock(_ sealed: String) throws -> String {
        guard let d = Data(base64Encoded: sealed) else { throw Trouble("damaged") }
        return String(decoding: try AES.GCM.open(AES.GCM.SealedBox(combined: d), using: key()), as: UTF8.self)
    }
}
struct Trouble: LocalizedError { let errorDescription: String?; init(_ s: String) { errorDescription = s } }
