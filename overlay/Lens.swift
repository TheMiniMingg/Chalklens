import AppKit
import ScreenCaptureKit
import WebKit
import UniformTypeIdentifiers

// Live and one-shot reads use the same automatic Chalkboard window lookup.
@MainActor
final class Lens: NSObject, NSApplicationDelegate, WKScriptMessageHandler, WKNavigationDelegate {
    private var window: NSWindow!
    private var web: WKWebView!
    private var scanning = false
    private var accessWait: Task<Void,Never>?
    private var overlay: Overlay?
    private var pickerSession: AnyObject?
    private var scorer: Scoring?
    private var sample="research"
    private var session = UUID()
    private var showingDetails=false
    private var pending: UUID?
    private var queue: ArraySlice<URL> = []
    private var recognized: [[[String: Any]]] = []

    func applicationDidFinishLaunching(_ notification: Notification) {
        let menu = NSMenu()
        let app = menu.addItem(withTitle: "Chalk Lens", action: nil, keyEquivalent: "")
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "Quit Chalk Lens", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        app.submenu = appMenu
        let file = menu.addItem(withTitle: "File", action: nil, keyEquivalent: "")
        let fileMenu = NSMenu(title: "File")
        let open = fileMenu.addItem(withTitle: "Open Screenshots…", action: #selector(openScreenshots), keyEquivalent: "o")
        open.target = self
        file.submenu = fileMenu
        let edit = menu.addItem(withTitle: "Edit", action: nil, keyEquivalent: "")
        let editMenu = NSMenu(title: "Edit")
        for (title,key,action) in [("Undo","z","undo:"),("Cut","x","cut:"),("Copy","c","copy:"),
                                   ("Paste","v","paste:"),("Select All","a","selectAll:")] {
            editMenu.addItem(withTitle: title, action: Selector(action), keyEquivalent: key)
        }
        edit.submenu = editMenu
        let win = menu.addItem(withTitle: "Window", action: nil, keyEquivalent: "")
        let winMenu = NSMenu(title: "Window")
        winMenu.addItem(withTitle: "Minimize", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        winMenu.addItem(withTitle: "Close", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        win.submenu = winMenu
        NSApp.mainMenu = menu

        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.userContentController.add(self, name: "lens")
        web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = self
        web.underPageBackgroundColor = NSColor(calibratedRed: 16/255, green: 20/255, blue: 22/255, alpha: 1)
        let screen = NSScreen.main!.visibleFrame
        let size = NSSize(width: min(screen.width, 358), height: min(240,screen.height-56))
        window = NSWindow(contentRect: NSRect(origin: .zero, size: size),
                          styleMask: [.titled,.resizable,.closable,.miniaturizable],
                          backing: .buffered, defer: false)
        window.title = "Chalk Lens"
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.backgroundColor = web.underPageBackgroundColor
        window.appearance = NSAppearance(named: .darkAqua)
        window.level = .floating
        window.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        window.contentMinSize = NSSize(width: 340,height: 224)
        window.isReleasedWhenClosed = false
        window.contentView = web
        window.setFrameTopLeftPoint(NSPoint(x:screen.maxX-size.width-12, y:screen.maxY-12))
        window.setFrameAutosaveName("ChalkLensOverlayStart")
        // The last saved frame may belong to the taller ten-player board.
        setDetails(false)
        // A display may have been removed or the prior frame left off screen.
        if let target = window.screen?.visibleFrame ?? NSScreen.main?.visibleFrame,
           !target.contains(window.frame) {
            var frame = window.frame
            frame.size.width = min(target.width, frame.width)
            frame.size.height = min(target.height, frame.height)
            frame.origin.x = min(max(frame.minX, target.minX), target.maxX-frame.width)
            frame.origin.y = min(max(frame.minY, target.minY), target.maxY-frame.height)
            window.setFrame(frame, display: false)
        }
        let page = Bundle.main.url(forResource: "ChalkLens", withExtension: "html")!
        web.loadFileURL(page, allowingReadAccessTo: page)
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    private func setDetails(_ visible:Bool) {
        if visible {cancelAccessWait()}
        showingDetails=visible
        let screen=(window.screen ?? NSScreen.main!).visibleFrame
        let size=visible ? NSSize(width:356,height:min(558,screen.height-56)) : NSSize(width:358,height:240)
        window.contentMinSize=visible ? NSSize(width:334,height:440) : NSSize(width:340,height:224)
        var frame=window.frameRect(forContentRect:NSRect(origin:.zero,size:size))
        frame.origin.x=max(screen.minX,min(screen.maxX,window.frame.maxX)-frame.width)
        frame.origin.y=max(screen.minY,min(screen.maxY,window.frame.maxY)-frame.height)
        window.setFrame(frame,display:true)
    }

    @objc private func openScreenshots() {
        guard overlay == nil && !scanning else {return}
        if !showingDetails {web.evaluateJavaScript("details(true)")}
        web.evaluateJavaScript("request('open')")
    }

    func webView(_ view: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let page = Bundle.main.url(forResource: "ChalkLens", withExtension: "html")
        decisionHandler(action.request.url == page && action.targetFrame?.isMainFrame == true ? .allow : .cancel)
    }

    // During preview the main window is hidden. Closing the sample must
    // return to the launcher, not terminate the application.
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        overlay == nil && pickerSession == nil
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, let body = message.body as? [String:Any],
              let action = body["action"] as? String else {return}
        switch action {
        case "history":
            guard let keys = body["value"] as? [[Int]], (1...10).contains(keys.count),
                  keys.allSatisfy({$0.count == 2}),
                  let data = try? JSONEncoder().encode(keys),
                  let argument = String(data: data, encoding: .utf8),
                  let helper = Bundle.main.url(forResource:"history", withExtension:"py") else {
                deliver(["history":[]]); return
            }
            Task {
                let entries=await Self.history(helper,argument)
                deliver(["history":entries])
            }
        case "pin":
            window.level = (body["value"] as? Bool == true) ? .floating : .normal
        case "details":
            setDetails(body["value"] as? Bool == true)
        case "preview":
            cancelAccessWait()
            sample = body["sample"] as? String ?? "research"
            let pages=(1...5).compactMap { index -> NSImage? in
                guard let url=Bundle.main.url(forResource:"Preview-\(index)",withExtension:"png") else {return nil}
                return NSImage(contentsOf:url)
            }
            guard !pages.isEmpty else {finishOverlay("Preview unavailable.");return}
            beginOverlay().preview(pages)
        case "settings":
            if let url=URL(string:"x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture") {
                NSWorkspace.shared.open(url)
            }
        case "cancelAccess":
            cancelAccessWait()
            web.evaluateJavaScript("window.overlayEnded()")
        case "scan","attach":
            guard overlay==nil && !scanning && accessWait==nil else {return}
            let live = action == "attach"
            if live {sample=body["sample"] as? String ?? "research"}
            if live, #available(macOS 15.2, *), !CGPreflightScreenCaptureAccess() {
                chooseWindow()
                return
            }
            guard ChalkboardWindow.requestAccess() else {
                if live {waitForAccess()}
                else {deliver(["error":ChalkboardWindow.accessMessage,"screenAccess":true])}
                return
            }
            if live {showLive()} else {scanBoard()}
        case "open":
            let panel = NSOpenPanel()
            panel.allowedContentTypes = [.image]
            panel.allowsMultipleSelection = true
            panel.message = "Choose up to 10 screenshots of the same board, in board order."
            panel.beginSheetModal(for:window) { reply in
                guard reply == .OK else {self.deliver([:]);return}
                guard (1...10).contains(panel.urls.count) else {
                    self.deliver(["error":"Open one to ten screenshots from a single board."]);return
                }
                self.queue = panel.urls[...]
                self.readNextFile()
            }
        case "paste":
            let paste = NSPasteboard.general
            if let image = NSImage(pasteboard: paste) {
                decode(image)
            } else if let text = paste.string(forType: .string) {
                deliver(["text":String(text.prefix(12000))])
            } else {
                deliver(["error":"Copy a screenshot or card text first."])
            }
        case "image":
            guard let value = body["value"] as? String, let raw = Data(base64Encoded: value),
                  let image = NSImage(data: raw) else {
                deliver(["error":"Could not open this screenshot."]); return
            }
            decode(image)
        default: break
        }
    }

    // One image at a time keeps decoded pixels out of the batch buffer.
    // Only send the board to the panel after every file has been processed.
    private func readNextFile() {
        guard let url = queue.popFirst() else {
            deliver(["pages":recognized])
            return
        }
        guard let image = NSImage(contentsOf:url) else {
            deliver(["error":"Could not open image \(recognized.count + 1). Your board is unchanged."])
            return
        }
        decode(image)
    }

    // The helper receives only integer player IDs and era starts. It reads a
    // pinned local Git snapshot and returns only verified game logs.
    nonisolated private static func history(_ helper:URL,_ argument:String) async -> [[String:Any]] {
        let root=Bundle.main.bundleURL.deletingLastPathComponent().deletingLastPathComponent()
        return await Task.detached(priority:.userInitiated) {
            let task=Process()
            let pipe=Pipe()
            task.executableURL=URL(fileURLWithPath:"/usr/bin/python3")
            task.arguments=["-I",helper.path,argument]
            task.currentDirectoryURL=root
            task.standardOutput=pipe
            task.standardError=FileHandle.nullDevice
            do {
                try task.run()
                let data=pipe.fileHandleForReading.readDataToEndOfFile()
                task.waitUntilExit()
                guard task.terminationStatus==0 else {return []}
                return try JSONSerialization.jsonObject(with:data) as? [[String:Any]] ?? []
            } catch {return []}
        }.value
    }

    private func probabilities(_ boxes:[[String:Any]]) async throws -> [Mark] {
        if scorer == nil, let model=Bundle.main.url(forResource:"model",withExtension:"cjs"),
           let data=Bundle.main.url(forResource:"overlay-data",withExtension:"json") {
            scorer=try Scoring(modelURL:model,dataURL:data)
        }
        guard let scorer else {throw CocoaError(.fileReadUnknown)}
        var result=try scorer.score(boxes:boxes,extra:[],sample:sample)
        let keys=result.missing
        if (1...10).contains(keys.count),keys.allSatisfy({$0.count==2}),
           let helper=Bundle.main.url(forResource:"history",withExtension:"py") {
            let argument=String(decoding:try JSONEncoder().encode(keys),as:UTF8.self)
            let extra=await Self.history(helper,argument)
            if !extra.isEmpty && !Task.isCancelled {
                result=try scorer.score(boxes:boxes,extra:extra,sample:sample)
            }
        }
        return result.marks
    }

    private func cancelAccessWait() {
        accessWait?.cancel()
        accessWait=nil
    }

    // macOS can return from the request before the user has finished in
    // Settings. Continue that same request without asking for a window.
    private func waitForAccess() {
        web.evaluateJavaScript("window.waitForAccess()")
        accessWait=Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds:1_000_000_000)
                guard !Task.isCancelled,let self else {return}
                if CGPreflightScreenCaptureAccess() {
                    self.accessWait=nil
                    self.showLive()
                    return
                }
            }
        }
    }

    @available(macOS 15.2, *)
    private func chooseWindow() {
        guard pickerSession == nil else {return}
        guard let app=NSRunningApplication.runningApplications(withBundleIdentifier:ChalkboardWindow.bundleID)
                .first(where:{!$0.isTerminated}) else {
            finishOverlay("Open Chalkboard first, then click Show overlay.")
            return
        }
        let picker=ChalkboardPicker()
        pickerSession=picker
        web.evaluateJavaScript("document.getElementById('notice').textContent='Choose Chalkboard in the macOS picker.'")
        // Keep a visible launcher until the system returns a window.
        // Ordering out the last window while the picker opens can end the app.
        window.level = .normal
        app.unhide()
        NSApp.yieldActivation(to:app)
        app.activate(options:[])
        picker.present { [weak self, weak picker] choice, error in
            guard let self, let picker, self.pickerSession === picker else {return}
            self.window.level = .floating
            guard let choice else {self.finishOverlay(error);return}
            app.activate(options:[])
            let live=self.beginOverlay()
            Task {await live.followSelected(choice)}
        }
    }

    private func closePicker() {
        if #available(macOS 15.2, *) { (pickerSession as? ChalkboardPicker)?.close() }
        pickerSession=nil
    }

    private func showLive() {
        guard overlay==nil && !showingDetails else {return}
        // Only return focus on initial launch. A later reconnect should
        // never interrupt work in a different app.
        if NSApp.isActive,let app=NSRunningApplication.runningApplications(
            withBundleIdentifier:ChalkboardWindow.bundleID).first {
            NSApp.yieldActivation(to:app)
            app.activate(options:[])
        }
        beginOverlay().follow {try await ChalkboardWindow.locate()}
    }

    private func beginOverlay() -> Overlay {
        session=UUID()
        let key=session
        let live=Overlay(analyze:{ [weak self] boxes in
            guard let self,self.session==key else {return []}
            return try await self.probabilities(boxes)
        },exit:{ [weak self] reason in
            guard let self,self.session==key else {return}
            self.finishOverlay(reason)
        })
        overlay=live
        window.orderOut(nil)
        return live
    }

    private func finishOverlay(_ reason:String?=nil) {
        session=UUID()
        overlay?.stop()
        overlay=nil
        closePicker()
        scorer=nil
        web.callAsyncJavaScript("window.overlayEnded(notice,needsAccess)",
                                arguments:["notice":reason ?? "","needsAccess":reason == ChalkboardWindow.accessMessage],
                                in:nil,in:.page,completionHandler:nil)
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps:true)
    }

    func applicationShouldHandleReopen(_ sender:NSApplication,hasVisibleWindows flag:Bool) -> Bool {
        if overlay != nil {finishOverlay();return false}
        return true
    }
    func applicationWillTerminate(_ notification:Notification) {
        cancelAccessWait()
        overlay?.stop()
        closePicker()
    }

    private func deliver(_ result: [String:Any]) {
        queue = []
        recognized = []
        guard let data = try? JSONSerialization.data(withJSONObject:result),
              let json = String(data:data,encoding:.utf8) else {
            web.evaluateJavaScript("window.lensResult({error:'Could not read that image.'})")
            return
        }
        web.evaluateJavaScript("window.lensResult(" + json + ")") { [weak self] _, error in
            if error != nil {
                self?.web.evaluateJavaScript("window.lensResult({error:'Check this screenshot and try again.'})")
            }
        }
    }

    private func decode(_ image: NSImage) {
        guard let frame = image.cgImage(forProposedRect: nil, context:nil, hints:nil) else {
            deliver(["error":"Cannot decode this image. Try a PNG."]);return
        }
        read(frame)
    }

    private func read(_ image: CGImage) {
        let token = UUID()
        pending = token
        let count = recognized.count + 1
        web.evaluateJavaScript("message('Reading screenshot \(count) of \(count + queue.count)…')")
        DispatchQueue.main.asyncAfter(deadline:.now()+12) { [weak self] in
            guard let self, self.pending == token else {return}
            self.pending = nil
            self.deliver(["error":"Recognition timed out. Try a crop or enter the card manually."])
        }
        DispatchQueue.global(qos:.userInitiated).async {
            do {
                let boxes = try Reader.recognize(image)
                DispatchQueue.main.async {
                    guard self.pending == token else {return}
                    self.pending = nil
                    self.recognized.append(boxes)
                    self.readNextFile()
                }
            } catch {
                DispatchQueue.main.async {
                    guard self.pending == token else {return}
                    self.pending = nil
                    self.deliver(["error":"Text recognition failed. Try a clearer screenshot."])
                }
            }
        }
    }

    private func scanBoard() {
        scanning=true
        Task {
            defer {scanning=false}
            do {
                guard let target=try await ChalkboardWindow.locate() else {
                    deliver(["error":"Open the Chalkboard app and keep its window visible, then scan again."])
                    return
                }
                read(try await ChalkboardWindow.capture(target))
            } catch {
                if error is ChalkboardWindow.AccessError || (error as? SCStreamError)?.code == .userDeclined {
                    deliver(["error":ChalkboardWindow.accessMessage,"screenAccess":true])
                } else {
                    deliver(["error":"Could not read Chalkboard. Try again or paste a screenshot."])
                }
            }
        }
    }
}

@main
struct Launcher {
    @MainActor static func main() {
        let app = NSApplication.shared
        let controller = Lens()
        app.setActivationPolicy(.regular)
        app.delegate = controller
        withExtendedLifetime(controller) {app.run()}
    }
}
