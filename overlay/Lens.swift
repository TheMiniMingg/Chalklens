import AppKit
import ScreenCaptureKit
import WebKit
import UniformTypeIdentifiers

// One-shot area selections never start a live stream.
@MainActor
final class Lens: NSObject, NSApplicationDelegate, WKScriptMessageHandler, WKNavigationDelegate, NSWindowDelegate {
    private var window: NSWindow!
    private var web: WKWebView!
    private var scanning = false
    private var liveStatus: String?
    private var overlay: Overlay?
    private let area = AreaCapture()
    private lazy var database = DatabaseWindow()
    private var pinned = true
    private var pickerSession: AnyObject?
    private var scorer: Scoring?
    private var sample="rs"
    private var session = UUID()
    private var showingDetails=false
    private var pending: UUID?
    private var queue: ArraySlice<URL> = []
    private var recognized: [[[String: Any]]] = []

    func applicationDidFinishLaunching(_ notification: Notification) {
        Reader.prepare()
        let menu = NSMenu()
        let app = menu.addItem(withTitle: "Chalk Lens", action: nil, keyEquivalent: "")
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "Quit Chalk Lens", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        app.submenu = appMenu
        let file = menu.addItem(withTitle: "File", action: nil, keyEquivalent: "")
        let fileMenu = NSMenu(title: "File")
        fileMenu.addItem(withTitle: "Capture Area…", action: #selector(captureArea),
                         keyEquivalent: "r").target = self
        fileMenu.addItem(withTitle: "Browse Database", action: #selector(browseDatabase),
                         keyEquivalent: "d").target = self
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
        let size = NSSize(width: min(screen.width, 358), height: min(274,screen.height-56))
        window = NSWindow(contentRect: NSRect(origin: .zero, size: size),
                          styleMask: [.titled,.resizable,.closable,.miniaturizable],
                          backing: .buffered, defer: false)
        window.delegate = self
        window.title = "Chalk Lens"
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.backgroundColor = web.underPageBackgroundColor
        window.appearance = NSAppearance(named: .darkAqua)
        window.level = pinned ? .floating : .normal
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
        showingDetails=visible
        let screen=(window.screen ?? NSScreen.main!).visibleFrame
        let size=visible ? NSSize(width:356,height:min(558,screen.height-56)) : NSSize(width:358,height:274)
        window.contentMinSize=visible ? NSSize(width:334,height:440) : NSSize(width:340,height:224)
        var frame=window.frameRect(forContentRect:NSRect(origin:.zero,size:size))
        frame.origin.x=max(screen.minX,min(screen.maxX,window.frame.maxX)-frame.width)
        frame.origin.y=max(screen.minY,min(screen.maxY,window.frame.maxY)-frame.height)
        window.setFrame(frame,display:true)
    }

    @objc private func captureArea() {
        guard window.isKeyWindow, !area.active, overlay == nil, pickerSession == nil else {return}
        web.evaluateJavaScript("requestArea()")
    }

    @objc private func browseDatabase() {
        guard !area.active, pickerSession == nil else {return}
        database.show()
        if database.isVisible {window.level = .normal}
    }

    func windowDidBecomeKey(_ notification: Notification) {
        if pickerSession == nil && pinned {window.level = .floating}
    }

    func windowWillClose(_ notification: Notification) {
        if overlay != nil || pickerSession != nil {finishOverlay()}
    }

    private func selectArea() {
        guard !area.active, !scanning, pending == nil, overlay == nil, pickerSession == nil else {
            deliver(["error":"Finish the current read first."])
            return
        }
        guard CGPreflightScreenCaptureAccess() else {
            deliver(["shortcut":true])
            return
        }
        let restoreDatabase = database.isVisible
        if restoreDatabase { database.hide() }
        window.orderOut(nil)
        area.begin { [weak self] outcome in
            guard let self else { return }
            if restoreDatabase { self.database.show() }
            self.window.makeKeyAndOrderFront(nil)
            NSApp.activate(ignoringOtherApps: true)
            switch outcome {
            case .selected(let image):
                self.web.evaluateJavaScript("window.areaSelected()")
                self.decode(image)
            case .noImage:
                if CGPreflightScreenCaptureAccess() {
                    self.deliver(["error":"No image returned. The selection was cancelled or blocked. The board is unchanged."])
                } else {
                    self.deliver(["shortcut":true])
                }
            case .failed(let reason):
                self.deliver(["error":reason])
            }
        }
    }

    @objc private func openScreenshots() {
        guard !area.active else {return}
        guard overlay == nil && pickerSession == nil && !scanning else {return}
        if !showingDetails {web.evaluateJavaScript("details(true)")}
        web.evaluateJavaScript("request('open')")
    }

    func webView(_ view: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let page = Bundle.main.url(forResource: "ChalkLens", withExtension: "html")
        decisionHandler(action.request.url == page && action.targetFrame?.isMainFrame == true ? .allow : .cancel)
    }

    func webView(_ view: WKWebView, didFinish navigation: WKNavigation!) {
        let version=Bundle.main.object(forInfoDictionaryKey:"CFBundleShortVersionString") as? String ?? ""
        var available=false
        if #available(macOS 15.2, *) { available=true }
        view.callAsyncJavaScript("window.configureLens(version,available,canCapture)",
                                 arguments:["version":version,"available":available,
                                            "canCapture":CGPreflightScreenCaptureAccess()],
                                 in:nil,in:.page,completionHandler:nil)
        Task {
            await Reader.waitForWarmup()
            _ = try? await view.evaluateJavaScript(Reader.ready ? "window.readerReady(true)" : "window.readerReady(false)")
        }
    }

    // During preview the main window is hidden. Closing the sample must
    // return to the launcher, not terminate the application.
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        overlay == nil && pickerSession == nil && !area.active
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, let body = message.body as? [String:Any],
              let action = body["action"] as? String else {return}
        switch action {
        case "area": selectArea()
        case "database": browseDatabase()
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
            pinned = body["value"] as? Bool == true
            window.level = pinned ? .floating : .normal
        case "details":
            setDetails(body["value"] as? Bool == true)
        case "preview":
            guard overlay == nil && pickerSession == nil else {return}
            sample = body["sample"] as? String ?? "rs"
            let pages=(1...5).compactMap { index -> Overlay.PreviewPage? in
                guard let url=Bundle.main.url(forResource:"Preview-\(index)",withExtension:"png"),
                      let image=NSImage(contentsOf:url),
                      let data=try? Data(contentsOf:url.deletingPathExtension().appendingPathExtension("json")),
                      let boxes=try? JSONSerialization.jsonObject(with:data) as? [[String:Any]]
                else {return nil}
                return (image,boxes)
            }
            guard pages.count==5 else {finishOverlay("Preview unavailable.");return}
            beginOverlay().preview(pages)
        case "settings":
            if let url=URL(string:"x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture") {
                NSWorkspace.shared.open(url)
            }
        case "stopOverlay":
            if liveStatus != nil || pickerSession != nil {finishOverlay()}
        case "resetBoard":
            if liveStatus != nil {overlay?.resetBoard()}
        case "hideControls":
            guard liveStatus != nil else {return}
            window.orderOut(nil)
            focusChalkboard()
        case "attach","choose":
            guard overlay == nil && pickerSession == nil && !scanning else {return}
            sample=body["sample"] as? String ?? "rs"
            if action == "choose", #available(macOS 15.2, *) {
                chooseWindow()
            } else {showLive()}
        case "cancelRead":
            if pending != nil {
                pending=nil
                deliver(["cancelled":true])
            }
        case "open":
            let panel = NSOpenPanel()
            panel.allowedContentTypes = [.image]
            panel.allowsMultipleSelection = true
            panel.message = "Choose up to 10 screenshots of the same board, in board order."
            panel.beginSheetModal(for:window) { reply in
                guard reply == .OK else {self.deliver(["cancelled":true]);return}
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

    // The helper receives only integer player IDs and era starts. It reads the
    // pinned bundled snapshot and returns only verified game logs.
    nonisolated private static func history(_ helper:URL,_ argument:String) async -> [[String:Any]] {
        let root=helper.deletingLastPathComponent()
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

    private func focusChalkboard() {
        guard let app=NSRunningApplication.runningApplications(withBundleIdentifier:ChalkboardWindow.bundleID)
            .first(where:{!$0.isTerminated}) else {return}
        app.unhide()
        if NSApp.isActive {NSApp.yieldActivation(to:app)}
        app.activate(options:[])
    }

    // Show live controls until a frame actually arrives. Reopening the
    // app should let the user inspect the session without stopping it.
    private func updateLive(_ message:String, read:Bool) {
        guard overlay != nil else {return}
        if message != liveStatus {
            liveStatus=message
            web.callAsyncJavaScript("window.overlayStatus(statusText)",
                                    arguments:["statusText":message],in:nil,in:.page,completionHandler:nil)
        }
    }

    private func publish(_ marks:[Mark], boxes:[[String:Any]]) {
        // No raw OCR text, pixels or history are copied to the live list.
        let round=Reader.round(in:boxes)
        let reset=Reader.hint(for:boxes).hasPrefix("Results")
        guard let data=try? JSONEncoder().encode(marks),
              let rows=try? JSONSerialization.jsonObject(with:data) else {return}
        web.callAsyncJavaScript("window.liveFrame(rows,number,reset)",
            arguments:["rows":rows,"number":round ?? 0,"reset":reset],
            in:nil,in:.page,completionHandler:nil)
    }

    @available(macOS 15.2, *)
    private func chooseWindow() {
        guard pickerSession == nil else {return}
        guard NSRunningApplication.runningApplications(withBundleIdentifier:ChalkboardWindow.bundleID)
                .contains(where:{!$0.isTerminated}) else {
            finishOverlay("Open Chalkboard first, then click Live overlay.")
            return
        }
        let picker=ChalkboardPicker()
        pickerSession=picker
        web.evaluateJavaScript("window.choosingWindow()")
        // Keep the launcher alive and let macOS manage focus during selection.
        window.level = .normal
        picker.present { [weak self, weak picker] choice, error in
            guard let self, let picker, self.pickerSession === picker else {return}
            self.window.level = self.pinned ? .floating : .normal
            guard let choice else {self.finishOverlay(error);return}
            let live=self.beginOverlay(liveMode:true)
            self.focusChalkboard()
            Task {await live.followSelected(choice)}
        }
    }

    private func closePicker() {
        if #available(macOS 15.2, *) { (pickerSession as? ChalkboardPicker)?.close() }
        pickerSession=nil
    }

    private func showLive() {
        guard overlay==nil && !showingDetails else {return}
        guard NSRunningApplication.runningApplications(withBundleIdentifier:ChalkboardWindow.bundleID)
                .contains(where:{!$0.isTerminated}) else {
            finishOverlay("Open Chalkboard first, then click Live overlay.")
            return
        }
        guard CGPreflightScreenCaptureAccess() else {
            finishOverlay(ChalkboardWindow.accessMessage)
            return
        }
        let live=beginOverlay(liveMode:true)
        focusChalkboard()
        live.follow { try await ChalkboardWindow.locate() }
    }

    private func beginOverlay(liveMode:Bool=false) -> Overlay {
        session=UUID()
        let key=session
        let live=Overlay(status:{ [weak self] message, read in
            guard liveMode, let self, self.session == key else {return}
            self.updateLive(message,read:read)
        },analyze:{ [weak self] boxes in
            guard let self,self.session==key else {return []}
            return try await self.probabilities(boxes)
        },exit:{ [weak self] reason in
            guard let self,self.session==key else {return}
            self.finishOverlay(reason)
        })
        overlay=live
        if liveMode {
            // Keep a compact running list at the edge of the screen. Users
            // can hide it independently of the click-through badges.
            live.accepted = { [weak self] marks,boxes in
                guard let self, self.session == key else {return}
                self.publish(marks,boxes:boxes)
            }
            setDetails(true)
            let screen=(window.screen ?? NSScreen.main!).visibleFrame
            var frame=window.frame
            let height=min(730,screen.height-28)
            frame.origin.y=max(screen.minY,frame.maxY-height)
            frame.size.height=height
            window.setFrame(frame,display:true)
            window.level = pinned ? .floating : .normal
            window.orderFrontRegardless()
            updateLive("Connecting to Chalkboard…",read:false)
        } else { window.orderOut(nil) }
        return live
    }

    private func finishOverlay(_ reason:String?=nil) {
        session=UUID()
        overlay?.stop()
        overlay=nil
        closePicker()
        scorer=nil
        if liveStatus != nil {setDetails(false)}
        liveStatus=nil
        window.level = pinned ? .floating : .normal
        var choose=false
        let denied=reason == ChalkboardWindow.accessMessage
        if #available(macOS 15.2, *) {choose=denied}
        let message=choose ? "Auto capture is unavailable. Choose one window for this session, or paste a screenshot." : (reason ?? "")
        web.callAsyncJavaScript("window.overlayEnded(notice,needsAccess,choose)",
                                arguments:["notice":message,"needsAccess":denied && !choose,"choose":choose],
                                in:nil,in:.page,completionHandler:nil)
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps:true)
    }

    func applicationShouldHandleReopen(_ sender:NSApplication,hasVisibleWindows flag:Bool) -> Bool {
        if area.active {return false}
        if !window.isVisible && overlay == nil && pickerSession == nil {
            window.makeKeyAndOrderFront(nil)
            return false
        }
        if liveStatus != nil || pickerSession != nil {
            window.makeKeyAndOrderFront(nil)
            return false
        }
        if let overlay {overlay.bringPreviewForward();return false}
        return true
    }
    func applicationWillTerminate(_ notification:Notification) {
        area.cancel()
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
        if Reader.preparing {
            let key=UUID()
            pending=key
            web.evaluateJavaScript("window.waitingForReader()")
            DispatchQueue.main.asyncAfter(deadline:.now()+180) { [weak self] in
                guard let self, self.pending==key else {return}
                self.pending=nil
                self.deliver(["error":"Text recognition did not start. Add the cards manually."])
            }
            Task {
                await Reader.waitForWarmup()
                guard pending==key else {return}
                pending=nil
                read(image)
            }
            return
        }
        let token = UUID()
        pending = token
        let count = recognized.count + 1
        web.evaluateJavaScript("message('Reading screenshot \(count) of \(count + queue.count)…')")
        DispatchQueue.main.asyncAfter(deadline:.now()+12) { [weak self] in
            guard let self, self.pending == token else {return}
            self.pending = nil
            self.deliver(["error":"Recognition timed out. Try a crop or enter the card manually."])
        }
        Task {
            do {
                let boxes=try await Reader.read(image)
                guard pending == token else {return}
                pending=nil
                recognized.append(boxes)
                readNextFile()
            } catch {
                guard pending == token else {return}
                pending=nil
                deliver(["error":"Text recognition failed. Try again or enter the card manually."])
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
