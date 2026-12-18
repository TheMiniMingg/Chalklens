import AppKit
import WebKit
import UniformTypeIdentifiers

/// A second, reusable window for the local research export. No Lens script
/// bridge, screen access, or access to the rest of the project directory.
@MainActor
final class DatabaseWindow: NSObject, WKNavigationDelegate, WKDownloadDelegate {
    private let window: NSWindow
    private let view: WKWebView
    private let page = Bundle.main.resourceURL!
        .appendingPathComponent("Chalkboard.html")
    private var modified: Date?

    override init() {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        view = WKWebView(frame: .zero, configuration: config)
        let screen = NSScreen.main?.visibleFrame.size ?? NSSize(width: 1280, height: 800)
        let size = NSSize(width: min(1250, screen.width * 0.92), height: min(900, screen.height * 0.89))
        window = NSWindow(contentRect: NSRect(origin: .zero, size: size),
                          styleMask: [.titled, .resizable, .closable, .miniaturizable],
                          backing: .buffered, defer: false)
        super.init()
        view.navigationDelegate = self
        window.contentView = view
        window.isReleasedWhenClosed = false
        window.title = "Chalkboard · Database"
        window.minSize = NSSize(width: 420, height: 360)
        window.center()
        window.setFrameAutosaveName("ChalkboardDatabase")
    }

    var isVisible: Bool { window.isVisible }
    func hide() { window.orderOut(nil) }
    func show() {
        guard let date = try? page.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate else {
            let alert = NSAlert()
            alert.messageText = "Database export missing"
            alert.informativeText = "Run python3 research.py and rebuild Lens."
            alert.runModal()
            return
        }
        if date != modified || view.url == nil {
            modified = date
            view.loadFileURL(page, allowingReadAccessTo: page)
        }
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let url = action.request.url
        if action.shouldPerformDownload && url?.scheme == "blob" {
            decisionHandler(.download)
        } else if url == page {
            decisionHandler(.allow)
        } else {
            if action.navigationType == .linkActivated, let url, url.scheme == "https",
               url.host == "helps.chalkboard.io" { NSWorkspace.shared.open(url) }
            decisionHandler(.cancel)
        }
    }
    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }
    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse,
                  suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        let panel = NSSavePanel()
        panel.nameFieldStringValue = suggestedFilename
        panel.allowedContentTypes = [.commaSeparatedText]
        panel.beginSheetModal(for: window) { reply in
            completionHandler(reply == .OK ? panel.url : nil)
        }
    }
    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        if (error as NSError).code != NSURLErrorCancelled {
            NSAlert(error: error).beginSheetModal(for: window)
        }
    }
}
