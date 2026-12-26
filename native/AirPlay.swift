// A small window that plays one address and can send it to a television by AirPlay. Chromium has no AirPlay, and macOS gives it to
// apps that play with its own player. Usage: "Yggdrasil AirPlay" <address> <title> <seconds>. It closes when whoever opened it does.
import AVKit
import AppKit

final class Player: NSObject, NSApplicationDelegate, NSWindowDelegate {
    let player: AVPlayer
    let window: NSWindow
    var watching: [NSKeyValueObservation] = []

    init(url: URL, title: String, start: Double) {
        player = AVPlayer(url: url)
        player.allowsExternalPlayback = true
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 640, height: 400), styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        super.init()
        window.title = title
        window.delegate = self
        window.isReleasedWhenClosed = false

        let view = AVPlayerView()
        view.player = player
        view.controlsStyle = .inline

        let picker = AVRoutePickerView()
        picker.player = player
        picker.isRoutePickerButtonBordered = true
        picker.setAccessibilityLabel(CommandLine.arguments.count > 4 ? CommandLine.arguments[4] : "AirPlay")
        picker.widthAnchor.constraint(equalToConstant: 44).isActive = true
        picker.heightAnchor.constraint(equalToConstant: 28).isActive = true

        let label = NSTextField(labelWithString: title)
        label.lineBreakMode = .byTruncatingTail
        label.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        let bar = NSStackView(views: [label, NSView(), picker])
        bar.edgeInsets = NSEdgeInsets(top: 8, left: 14, bottom: 8, right: 14)
        let all = NSStackView(views: [view, bar])
        all.orientation = .vertical
        all.spacing = 0
        window.contentView = all
        bar.widthAnchor.constraint(equalTo: all.widthAnchor).isActive = true
        view.widthAnchor.constraint(equalTo: all.widthAnchor).isActive = true

        watching.append(player.observe(\.isExternalPlaybackActive, options: [.new]) { player, _ in
            FileHandle.standardError.write(Data("external \(player.isExternalPlaybackActive)\n".utf8))
        })
        if let item = player.currentItem {
            watching.append(item.observe(\.status, options: [.new]) { item, _ in
                if item.status == .failed { FileHandle.standardError.write(Data("failed \(item.error?.localizedDescription ?? "")\n".utf8)) }
            })
        }
        if start > 1 { player.seek(to: CMTime(seconds: start, preferredTimescale: 600)) }
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        window.center()
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        player.play()
    }
    func windowWillClose(_ notification: Notification) { NSApp.terminate(nil) }
}

let given = CommandLine.arguments
if given.count == 2, given[1] == "--check" { print("ok"); exit(0) }
guard given.count >= 4, let url = URL(string: given[1]), ["http", "https", "file"].contains(url.scheme ?? "") else { exit(64) }

Thread.detachNewThread {
    while !FileHandle.standardInput.availableData.isEmpty {}
    DispatchQueue.main.async { NSApp.terminate(nil) }
}
let app = NSApplication.shared
app.setActivationPolicy(.regular)
let menu = NSMenu()
let item = NSMenuItem()
item.submenu = NSMenu()
item.submenu?.addItem(withTitle: "Close", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "w")
item.submenu?.addItem(withTitle: "Quit", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
menu.addItem(item)
app.mainMenu = menu
let delegate = Player(url: url, title: given[2], start: Double(given[3]) ?? 0)
app.delegate = delegate
app.run()
