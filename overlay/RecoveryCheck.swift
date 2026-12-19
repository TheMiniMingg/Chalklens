// Real AppKit delegate + signed package resources. Bundled OCR only. No live capture,
// installed settings, user store, real process kills or screen recording.
import WebKit

@main struct RecoveryCheck {
    struct Failure: Error { let message:String }
    static func require(_ ok:Bool, _ message:String) throws {
        if !ok {throw Failure(message:message)}
    }
    @MainActor static func main() {
        let app=NSApplication.shared
        app.setActivationPolicy(.accessory)
        Task {
            do {try await exercise();exit(0)}
            catch {print("Recovery check failed",error);exit(1)}
        }
        app.run()
    }

    @MainActor static func exercise() async throws {
        // Match Launcher. A relative file URL carries a base and compares unequal
        // to WebKit's absolute request even when the path is identical.
        let bundle=Bundle(url:URL(fileURLWithPath:"build/ChalkLens.app"))!
        let page=bundle.url(forResource:"ChalkLens",withExtension:"html")!
        try require(page.baseURL == nil && page == URL(string:page.absoluteString),"bundle URL is not absolute")
        print("Starting recovery harness",Date());fflush(stdout)
        Reader.prepare(in:bundle)
        await Reader.waitForWarmup()
        guard Reader.ready else {throw Failure(message:"Vision warm-up failed")}
        let lens=Lens(page:page,store:.nonPersistent(),canCapture:{false})
        lens.prepareWindow()
        let window=lens.window!
        let focus=CommandLine.arguments.contains("--focus")
        let center=NSWorkspace.shared.notificationCenter
        let token=center.addObserver(forName:NSWorkspace.didActivateApplicationNotification,
                                     object:nil,queue:.main){ notification in
            let active=notification.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication
            let own=active?.processIdentifier==ProcessInfo.processInfo.processIdentifier
            print("Application focus change", own ? "test" : "other", Date());fflush(stdout)
        }
        defer {center.removeObserver(token)}
        func record(_ label:String){
            print(label,Date(),"key",window.isKeyWindow,"visible",window.occlusionState.contains(.visible),
                  "sheet",window.attachedSheet != nil)
            fflush(stdout)
        }
        window.title="Lens recovery check"
        func wait(_ label:String, _ test:()->Bool) async throws {
            for _ in 0..<300 {
                if test() {return}
                try await Task.sleep(for:.milliseconds(50))
            }
            throw Failure(message:label)
        }
        func ready() async throws {
            try await wait("page loading timed out"){lens.panelState != .loading}
            try require(lens.panelState == .ready,"page failed")
        }
        func js(_ code:String) async throws {
            let ok=try await lens.web.evaluateJavaScript("(()=>{"+code+"})()")
            try require(ok as? Bool == true,code)
        }
        func snapshot(_ name:String) async throws -> Data {
            let image=try await lens.web.takeSnapshot(configuration:nil)
            let png=NSBitmapImageRep(data:image.tiffRepresentation!)!.representation(using:.png,properties:[:])!
            try png.write(to:URL(fileURLWithPath:"checks/recovery-"+name+".png"))
            return png
        }
        let archive="""
            return window.panelHasContent() && !sheet.open && !$('timeline') && !$('log') &&
              $('scope').value==='S35' && $('pastBoard').value==='1' &&
              $('pastRows').querySelectorAll('button').length===10 && journal.records.length===1
            """
        lens.loadPanel()
        try await ready()
        let first=lens.web!
        for _ in 0..<60 {
            if try await lens.web.evaluateJavaScript("$('version').innerText.includes('OCR ready')") as? Bool == true {break}
            try await Task.sleep(for:.milliseconds(50))
        }
        guard try await lens.web.evaluateJavaScript("$('version').innerText.includes('OCR ready')") as? Bool == true else {
            throw Failure(message:"Missing OCR ready status")
        }
        print("Packaged sample passed Vision warm-up and panel showed OCR ready")
        try await js("""
            $('dashboard').click();
            receive(C.readText('Line 15.5\\nKobe Bryant 2005-10 Med Elite Med',roster));
            $('pastView').click();
            $('scope').value='S35';$('scope').onchange();$('newer').click();
            window.recoveryMarker=1;
            return journal.records.length===1 && !journal.warning
            """)
        try await wait("History resize"){first.bounds.width==356}
        try await js(archive)
        if CommandLine.arguments.contains("--idle") {
            window.orderFrontRegardless()
            try await Task.sleep(for:.seconds(1))
            try await js("return document.visibilityState==='visible'")
            let before=try await snapshot("before")
            window.orderOut(nil)
            print(Date(),"Hiding healthy History for at least 252 seconds");fflush(stdout)
            try await Task.sleep(for:.seconds(252))
            window.orderFrontRegardless()
            try await Task.sleep(for:.seconds(1))
            try await js("return document.visibilityState==='visible' && window.recoveryMarker===1")
            try await js(archive)
            let after=try await snapshot("after")
            try require(lens.web === first && before == after && window.attachedSheet == nil,"idle recovery changed the page")
            print(Date(),"Healthy History resumed without a reload. Identical snapshots.")
            window.orderOut(nil)
            return
        }

        guard let menu=NSApp.mainMenu?.items.first(where:{$0.submenu?.title=="Window"})?.submenu,
              let reload=menu.item(withTitle:"Reload Lens Window…"),
              let show=menu.item(withTitle:"Show Lens Window") else {throw Failure(message:"missing Window menu")}
        try require(reload.keyEquivalent=="r" && reload.keyEquivalentModifierMask==[.command,.option],"shortcut")
        menu.performActionForItem(at:menu.index(of:show))
        window.orderFrontRegardless()
        try await Task.sleep(for:.milliseconds(600))
        try require(window.isVisible && window.attachedSheet == nil && lens.web === first,"unnecessary recovery")
        try await js("return window.recoveryMarker===1 && cards.length===1")
        print("Show kept the healthy page and editable board")
        // Inject a real blank DOM while WebKit still responds. No automatic data loss.
        try await js("document.body.replaceChildren();return !window.panelHasContent()")
        if focus {
            record("Healthy window shown before hide")
            window.orderOut(nil)
            try await wait("window did not hide"){!window.occlusionState.contains(.visible)}
            record("Blank window hidden")
            window.makeKeyAndOrderFront(nil)
            try await wait("window did not become visible"){window.occlusionState.contains(.visible)}
            record("Blank window returned")
        } else {
            lens.windowDidBecomeKey(Notification(name:NSWindow.didBecomeKeyNotification,object:window))
        }
        try await wait("missing recovery prompt"){window.attachedSheet != nil}
        record("Cancel blank-page prompt")
        window.endSheet(window.attachedSheet!,returnCode:.alertFirstButtonReturn)
        try await Task.sleep(for:.milliseconds(750))
        try require(lens.web === first && window.attachedSheet == nil,"cancel discarded or re-prompted")
        menu.performActionForItem(at:menu.index(of:reload))
        try await wait("menu did not present a confirmation"){window.attachedSheet != nil}
        record("Accept menu reload")
        window.endSheet(window.attachedSheet!,returnCode:.alertSecondButtonReturn)
        try await wait("reload did not replace view"){lens.web !== first}
        try await ready()
        try await js(archive)
        try await js("return window.recoveryMarker===undefined && !cards.length")
        record("Restored History")
        _ = try await snapshot("restored")
        window.orderOut(nil)
        print("Blank DOM offered recovery. Cancel kept the page. Native reload restored the same S35 round.")
        let second=lens.web!
        try await js("""
            $('scope').value='Local';$('scope').onchange();
            $('pastRows').querySelector('button').click();
            $('showGames').click();
            return !!$('log') && sheet.open && journal.records.length===1
            """)
        // Simulate delegate callbacks without touching any WebKit processes.
        lens.webViewWebContentProcessDidTerminate(second)
        let third=lens.web!
        try require(third !== second,"no replacement after termination")
        lens.webViewWebContentProcessDidTerminate(second)
        lens.webView(second,didFail:nil,withError:CocoaError(.fileReadUnknown))
        try await ready()
        try require(lens.web === third,"stale callback affected replacement")
        let local="""
            return window.panelHasContent() && $('scope').value==='Local' &&
              journal.records.length===1 && selectedBoard===journal.records[0] &&
              $('pastRows').innerText.includes('Kobe Bryant') && !$('log') && !$('timeline') && !sheet.open
            """
        try await js(local)
        lens.webViewWebContentProcessDidTerminate(third)
        try require(lens.panelState == .failed && window.contentView !== third,"retry loop")
        let button=window.contentView?.subviews.first?.subviews.compactMap{$0 as? NSButton}.first
        try require(button?.title=="Reload Lens Window","missing native retry")
        button?.performClick(nil)
        try await ready()
        try await js(local)
        print("Simulated termination restored one saved board with spoilers closed. Stale callbacks ignored. Second termination stopped at native retry.")
        try await js("$('activeView').click();return !historyOpen()")
        lens.loadPanel()
        lens.webView(lens.web,didFailProvisionalNavigation:nil,withError:CocoaError(.fileReadUnknown))
        try require(lens.panelState == .failed,"navigation failure")
        lens.loadPanel()
        try await ready()
        try await js("return !historyOpen() && document.body.classList.contains('launching') && journal.records.length===1")
        print("Provisional failure and retry passed. Leaving History cleared the bookmark.")
    }
}
