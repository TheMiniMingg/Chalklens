// Exercise the bundled page in a disposable WebKit store, without capture or UI scripting.
import WebKit

@MainActor final class Observer: NSObject, WKScriptMessageHandler, WKNavigationDelegate {
    var terminations = 0
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {}
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { terminations += 1 }
}

@main struct IdleCheck {
    @MainActor static func main() {
        let app = NSApplication.shared
        app.setActivationPolicy(.accessory)
        Task {
            do { try await exercise(); exit(0) }
            catch { print("Idle check failed", error); exit(1) }
        }
        app.run()
    }
    @MainActor static func exercise() async throws {
        let observer = Observer()
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.userContentController.add(observer, name:"lens")
        let area = NSScreen.main!.visibleFrame
        let window = NSWindow(contentRect:NSRect(x:area.maxX-357,y:area.minY+1,width:356,height:558),
                              styleMask:[.titled,.resizable],backing:.buffered,defer:false)
        let view = WKWebView(frame:.zero, configuration:config)
        window.level = .floating
        window.title = "Isolated Lens idle check"
        window.contentView = view
        view.navigationDelegate = observer
        let appPath = CommandLine.arguments[1]
        let page = URL(fileURLWithPath:appPath+"/Contents/Resources/ChalkLens.html")
        view.loadFileURL(page, allowingReadAccessTo:page)
        for _ in 0..<300 {
            try await Task.sleep(nanoseconds:100_000_000)
            if !view.isLoading {break}
        }
        window.orderFrontRegardless()
        _ = try await view.evaluateJavaScript("""
            window.configureLens('Idle check',false,false);
            $('homeHistory').click();$('scope').value='S35';$('scope').onchange();
            window.idleMarker = 1; void 0
            """)
        func inspect(_ phase:String) async throws {
            try await Task.sleep(nanoseconds:700_000_000)
            let state = try await view.evaluateJavaScript("""
              [document.visibilityState, window.idleMarker, $('pastRows').querySelectorAll('button').length,
               $('pastRows').innerText.includes('Kenyon Martin'), $('pastRows').getBoundingClientRect().width].join(' ')
              """)
            let image = try await view.takeSnapshot(configuration:nil)
            let bitmap = NSBitmapImageRep(data:image.tiffRepresentation!)!
            let bytes = bitmap.representation(using:.png,properties:[:])!
            try bytes.write(to:URL(fileURLWithPath:"checks/soak-"+phase+".png"))
            print(Date(), phase, state ?? "no result", "PNG bytes", bytes.count, "visible",window.isVisible,"occlusion",window.occlusionState.rawValue,"terminations", observer.terminations)
            fflush(stdout)
        }
        try await inspect("before")
        window.orderOut(nil)
        try await Task.sleep(nanoseconds:252_000_000_000)
        window.orderFrontRegardless()
        try await inspect("after")
        window.orderOut(nil)
    }
}
