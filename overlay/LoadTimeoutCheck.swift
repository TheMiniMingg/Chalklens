// Negative control for the initial recovery-check failure. Deliberately pass
// the original relative URL, which is rejected by the local-only policy.
import WebKit
@main struct LoadTimeoutCheck {
    @MainActor static func main() {
        let app=NSApplication.shared
        app.setActivationPolicy(.accessory)
        Task {
            let page=URL(fileURLWithPath:"build/ChalkLens.app/Contents/Resources/ChalkLens.html")
            let bundle=Bundle(url:URL(fileURLWithPath:"build/ChalkLens.app"))!
            let resource=bundle.url(forResource:"ChalkLens",withExtension:"html")!
            guard page != resource, page.path==resource.path, page.absoluteURL==resource else {
                print("URL negative control unavailable");exit(1)
            }
            let lens=Lens(page:page,store:.nonPersistent(),canCapture:{false})
            lens.prepareWindow()
            let start=ProcessInfo.processInfo.systemUptime
            lens.loadPanel()
            for _ in 0..<450 {
                if lens.panelState != .loading {break}
                try? await Task.sleep(for:.milliseconds(100))
            }
            let elapsed=ProcessInfo.processInfo.systemUptime-start
            print("Elapsed seconds",elapsed,"state",lens.panelState,"has page",lens.web.url != nil)
            let button=lens.window.contentView?.subviews.first?.subviews.compactMap{$0 as? NSButton}.first
            guard lens.panelState == .failed, lens.web.url==nil, elapsed>=29, elapsed<46,
                  button?.title=="Reload Lens Window" else {exit(1)}
            print("The rejected URL did not load. The native 30-second fallback appeared.")
            lens.loadPanel()
            lens.webView(lens.web,didFail:nil,withError:CocoaError(.fileReadUnknown))
            guard lens.panelState == .failed else {exit(1)}
            print("Simulated committed navigation failure also reached the native fallback.")
            exit(0)
        }
        app.run()
    }
}
