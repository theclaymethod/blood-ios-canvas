import Cocoa
import WebKit

final class AppDelegate: NSObject, NSApplicationDelegate, WKUIDelegate {
    private let server = Process()
    private var window: NSWindow!
    private var webView: WKWebView!
    private var isQuitting = false

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.mainMenu = makeMenu()
        do {
            let port = try freePort()
            try startServer(port: port)
            waitForServer(at: URL(string: "http://127.0.0.1:\(port)/")!, until: Date().addingTimeInterval(15))
        } catch {
            quit(because: error.localizedDescription)
        }
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { window != nil }

    func applicationWillTerminate(_ notification: Notification) {
        isQuitting = true
        guard server.isRunning else { return }
        server.terminate()
        let deadline = Date().addingTimeInterval(2)
        while server.isRunning && Date() < deadline { usleep(20_000) }
        if server.isRunning { kill(server.processIdentifier, SIGKILL) }
    }

    private func freePort() throws -> UInt16 {
        let fd = socket(AF_INET, SOCK_STREAM, 0)
        defer { close(fd) }
        var address = sockaddr_in()
        address.sin_family = sa_family_t(AF_INET)
        address.sin_addr.s_addr = inet_addr("127.0.0.1")
        var length = socklen_t(MemoryLayout<sockaddr_in>.size)
        let status = withUnsafeMutablePointer(to: &address) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                Darwin.bind(fd, $0, length) == 0 ? getsockname(fd, $0, &length) : -1
            }
        }
        guard status == 0 else { throw POSIXError(POSIXErrorCode(rawValue: errno) ?? .EADDRNOTAVAIL) }
        return UInt16(bigEndian: address.sin_port)
    }

    private func startServer(port: UInt16) throws {
        let resources = Bundle.main.resourceURL!
        var environment = ProcessInfo.processInfo.environment
        let inherited = environment["PATH"] ?? "/usr/bin:/bin:/usr/sbin:/sbin"
        environment["PATH"] = "/opt/homebrew/bin:/usr/local/bin:\(NSHomeDirectory())/.local/bin:\(inherited)"
        server.executableURL = resources.appendingPathComponent("ios_canvas")
        server.arguments = ["--port", String(port)]
        server.currentDirectoryURL = resources
        server.environment = environment
        server.terminationHandler = { [weak self] _ in
            DispatchQueue.main.async { self?.quit(because: "The canvas server stopped.") }
        }
        try server.run()
    }

    private func waitForServer(at url: URL, until deadline: Date) {
        URLSession.shared.dataTask(with: url.appendingPathComponent("api/state")) { _, response, _ in
            DispatchQueue.main.async {
                if (response as? HTTPURLResponse)?.statusCode == 200 { return self.openWindow(url) }
                if Date() > deadline { return self.quit(because: "The canvas server did not start.") }
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) { self.waitForServer(at: url, until: deadline) }
            }
        }.resume()
    }

    private func openWindow(_ url: URL) {
        webView = WKWebView()
        webView.uiDelegate = self
        webView.underPageBackgroundColor = .black
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1440, height: 900),
                          styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        window.title = "Blood iOS Canvas"
        window.appearance = NSAppearance(named: .darkAqua)
        window.contentView = webView
        window.center()
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        webView.load(URLRequest(url: url))
    }

    private func quit(because message: String) {
        guard !isQuitting else { return }
        isQuitting = true
        let alert = NSAlert()
        alert.messageText = "Blood iOS Canvas has to quit"
        alert.informativeText = message
        alert.runModal()
        NSApp.terminate(nil)
    }

    private func makeMenu() -> NSMenu {
        let menu = NSMenu()
        func add(_ title: String, _ items: [(String, Selector, String)]) {
            let submenu = NSMenu(title: title)
            for (name, action, key) in items { submenu.addItem(withTitle: name, action: action, keyEquivalent: key) }
            menu.addItem(withTitle: title, action: nil, keyEquivalent: "").submenu = submenu
        }
        add("Blood iOS Canvas", [("Hide Blood iOS Canvas", #selector(NSApplication.hide(_:)), "h"),
                                 ("Quit Blood iOS Canvas", #selector(NSApplication.terminate(_:)), "q")])
        add("Edit", [("Undo", Selector(("undo:")), "z"), ("Redo", Selector(("redo:")), "Z"),
                     ("Cut", #selector(NSText.cut(_:)), "x"), ("Copy", #selector(NSText.copy(_:)), "c"),
                     ("Paste", #selector(NSText.paste(_:)), "v"), ("Select All", #selector(NSText.selectAll(_:)), "a")])
        add("View", [("Reload", #selector(WKWebView.reload(_:)), "r")])
        add("Window", [("Minimize", #selector(NSWindow.performMiniaturize(_:)), "m"),
                       ("Close", #selector(NSWindow.performClose(_:)), "w")])
        return menu
    }

    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.canChooseDirectories = parameters.allowsDirectories
        panel.beginSheetModal(for: window) { completionHandler($0 == .OK ? panel.urls : nil) }
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
