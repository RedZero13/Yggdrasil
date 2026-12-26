import Foundation
import WebKit

/// Our own pages have addresses that can't exist on the web, the same as on Android: https://….yggdrasil.invalid. WebKit
/// won't let an app answer for https, so inside it they go by ygg: instead, and no one else ever sees that.
enum Address {
    static let ours = ".yggdrasil.invalid", face = "ui.yggdrasil.invalid", reader = "read.yggdrasil.invalid", apps = ".apps.yggdrasil.invalid"
    static func inside(_ s: String) -> URL? {
        guard let u = URL(string: s) else { return nil }
        return u.scheme == "https" && u.host?.hasSuffix(ours) == true ? URL(string: "ygg" + s.dropFirst(5)) : u
    }
    static func outside(_ u: URL?) -> String { guard let u else { return "" }; return u.scheme == "ygg" ? "https" + u.absoluteString.dropFirst(3) : u.absoluteString }
}

/// Answers for our own pages from inside the app.
final class Files: NSObject, WKURLSchemeHandler {
    private var articles: [String: String] = [:]
    /// The page a view belongs to, or nil for the interface itself.
    var pageOf: (WKWebView) -> Page? = { _ in nil }
    private static let faceRules = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; media-src 'self' blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
    private static let types = ["html": "text/html", "js": "text/javascript", "mjs": "text/javascript", "css": "text/css", "svg": "image/svg+xml", "png": "image/png", "webp": "image/webp", "woff2": "font/woff2", "wasm": "application/wasm", "json": "application/json", "jpg": "image/jpeg", "jpeg": "image/jpeg", "gif": "image/gif", "avif": "image/avif", "ico": "image/x-icon", "ttf": "font/ttf", "mp3": "audio/mpeg", "m4a": "audio/mp4", "ogg": "audio/ogg", "wav": "audio/wav", "glb": "model/gltf-binary", "txt": "text/plain"]
    /// The rules each bundled app runs under, from the suite itself. One without rules doesn't run.
    private lazy var rules: [String: String] = (try? JSONDecoder().decode([String: String].self, from: Data(contentsOf: bundled("web/suite/rules.json")))) ?? [:]

    func keep(_ key: String, _ html: String) { if articles.count > 30 { articles = [:] }; articles[key] = html }

    func webView(_ view: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url, let host = url.host, task.request.httpMethod == "GET" else { answer(task, nil); return }
        let page = pageOf(view)
        if host == Address.face { // Only its own view can load the interface.
            answer(task, page == nil ? asset(url.path == "/" || url.path.isEmpty ? "/phone/index.html" : url.path, Files.faceRules) : nil)
        } else if host == Address.reader, page != nil, task.request.mainDocumentURL == url || task.request.mainDocumentURL == nil {
            let html = articles[url.lastPathComponent] ?? "<!doctype html><title>Reading mode</title><p>Go back to reload the original page."
            answer(task, (Data(html.utf8), "text/html", "default-src 'none'; img-src https: http: data:; media-src https: http:; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'"))
        } else if host.hasSuffix(Address.apps), page?.trusted == true { // An app from a suite: name.apps… is suite/name.
            let name = String(host.dropLast(Address.apps.count)), path = url.path
            guard let csp = rules[name] else { answer(task, nil); return }
            // These work out their own addresses, so a path that isn't a file is the app itself.
            answer(task, asset("/suite/\(name)" + (url.lastPathComponent.contains(".") ? path : url.absoluteString.split(separator: "?")[0].split(separator: "#")[0].hasSuffix("/") ? (path.hasSuffix("/") ? path : path + "/") + "index.html" : "/index.html"), csp))
        } else { answer(task, nil) }
    }
    func webView(_ view: WKWebView, stop task: WKURLSchemeTask) {} // Everything is answered at once.

    private typealias Found = (data: Data, type: String, rules: String)
    private func asset(_ path: String, _ rules: String) -> Found? {
        guard !path.contains(".."), let data = try? Data(contentsOf: bundled("web" + path), options: .mappedIfSafe) else { return nil }
        return (data, Files.types[(path as NSString).pathExtension.lowercased()] ?? "application/octet-stream", rules)
    }
    private func answer(_ task: WKURLSchemeTask, _ found: Found?) {
        let url = task.request.url ?? URL(string: "ygg://none/")!
        guard let found else { task.didReceive(HTTPURLResponse(url: url, statusCode: 404, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "text/plain"])!); task.didReceive(Data()); task.didFinish(); return }
        let text = found.type.hasPrefix("text/") || found.type == "image/svg+xml"
        var headers = ["Content-Type": found.type + (text ? "; charset=utf-8" : ""), "Content-Security-Policy": found.rules, "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "Accept-Ranges": "bytes"]
        var data = found.data, status = 200
        // Players ask for a piece at a time.
        if let r = task.request.value(forHTTPHeaderField: "Range")?.replacingOccurrences(of: "bytes=", with: "").split(separator: "-", omittingEmptySubsequences: false), r.count == 2, let from = Int(r[0]), from < data.count {
            let to = min(Int(r[1]) ?? data.count - 1, data.count - 1)
            if to >= from { headers["Content-Range"] = "bytes \(from)-\(to)/\(data.count)"; data = data.subdata(in: from..<to + 1); status = 206 }
        }
        headers["Content-Length"] = String(data.count)
        task.didReceive(HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: headers)!)
        task.didReceive(data)
        task.didFinish()
    }
}
