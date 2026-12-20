import AppKit
import WebKit
import UniformTypeIdentifiers

/// A second, reusable window for the local research export. No Lens script
/// bridge, screen access, or access to the rest of the project directory.
@MainActor
final class DatabaseWindow: NSObject, WKNavigationDelegate, WKDownloadDelegate {
    private let window: NSWindow
    private let view: WKWebView
    // An absolute file URL. Bundle.main.resourceURL can be relative to the
    // bundle, and a relative URL never equals the absolute URL WebKit asks
    // about, so the page was refused and the window stayed on "Opening".
    private let page = (Bundle.main.url(forResource: "Chalkboard", withExtension: "html")
        ?? Bundle.main.bundleURL.appendingPathComponent("Contents/Resources/Chalkboard.html")).absoluteURL
    private var modified: Date?
    private var loading: WKNavigation?
    private var watchdog: DispatchWorkItem?
    private let status = NSTextField(wrappingLabelWithString: "Opening local database…")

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
        let host = NSView(frame: NSRect(origin: .zero, size: size))
        view.frame = host.bounds
        view.autoresizingMask = [.width, .height]
        host.addSubview(view)
        status.translatesAutoresizingMaskIntoConstraints = false
        status.alignment = .center
        status.font = .systemFont(ofSize: 16, weight: .medium)
        host.addSubview(status)
        NSLayoutConstraint.activate([
            status.centerXAnchor.constraint(equalTo: host.centerXAnchor),
            status.centerYAnchor.constraint(equalTo: host.centerYAnchor),
            status.widthAnchor.constraint(lessThanOrEqualTo: host.widthAnchor, multiplier: 0.85)
        ])
        window.contentView = host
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
        // Reload when the export changed, nothing loaded yet, or the last
        // load never finished (a reopen must retry, not keep "Opening").
        if date != modified || view.url == nil || loading != nil || !status.isHidden {
            modified = date
            status.stringValue = "Opening local database…"
            status.isHidden = false
            view.isHidden = true
            loading = view.loadFileURL(page, allowingReadAccessTo: page)
            if loading == nil { unavailable() } else { watch() }
        }
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    // WebKit reports nothing when a load is refused or never starts, so a
    // load that has not finished after 20 seconds is reported as failed.
    private func watch() {
        watchdog?.cancel()
        let item = DispatchWorkItem { [weak self] in
            guard let self, self.loading != nil else { return }
            self.unavailable()
        }
        watchdog = item
        DispatchQueue.main.asyncAfter(deadline: .now() + 20, execute: item)
    }

    static func samePage(_ url: URL?, _ page: URL) -> Bool {
        guard let url, url.isFileURL else { return false }
        let path = { (u: URL) in u.absoluteURL.standardizedFileURL.resolvingSymlinksInPath().path }
        return path(url) == path(page)
    }

    private func unavailable() {
        watchdog?.cancel()
        watchdog = nil
        modified = nil
        loading = nil
        view.isHidden = true
        status.stringValue = "Database unavailable. Reopen Database to retry."
        status.isHidden = false
    }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard let loading, loading === navigation else { return }
        self.loading = nil
        watchdog?.cancel()
        watchdog = nil
        view.isHidden = false
        status.isHidden = true
    }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        if let loading, loading === navigation { unavailable() }
    }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if let loading, loading === navigation { unavailable() }
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { unavailable() }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let url = action.request.url
        if action.shouldPerformDownload && url?.scheme == "blob" {
            decisionHandler(.download)
        } else if Self.samePage(url, page) && action.targetFrame?.isMainFrame != false {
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
