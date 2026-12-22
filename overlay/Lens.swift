import AppKit
import ScreenCaptureKit
import WebKit
import UniformTypeIdentifiers

// One-shot area selections never start a live stream.
@MainActor
final class Lens: NSObject, NSApplicationDelegate, WKScriptMessageHandler, WKNavigationDelegate, NSWindowDelegate {
    private(set) var window: NSWindow!
    private(set) var web: WKWebView!
    private let page: URL
    private let store: WKWebsiteDataStore
    private let canCapture: () -> Bool
    private var bookmark: [String:String]?
    private var lastRetry: TimeInterval?
    private var warned=false
    private var probe: Task<Void,Never>?
    enum PanelState { case loading, ready, failed }
    private(set) var panelState = PanelState.loading
    private var scanning = false
    private var liveStatus: String?
    private var presentation=LivePresentation()
    private var frameGeneration:Int {presentation.generation}
    private var frameRound=0
    private var ladderCall:Task<Void,Never>?
    private var readingCover:NSView?
    private var overlay: Overlay?
    private let area = AreaCapture()
    private lazy var database = DatabaseWindow()
    private var pinned = true
    private var pickerSession: AnyObject?
    private var scorer: Scoring?
    private var session = UUID()
    private var runs=SessionRuns()
    private var record=RunRecord()
    private let historyStore=HistoryStore()
    private let endLog=EndScreenLog()
    // The last end screen count sent to the ladder book.
    private var endSent=0
    private var showingDetails=false
    private var pending: UUID?
    private var queue: ArraySlice<URL> = []
    private var recognized: [[[String: Any]]] = []

    init(page:URL, store:WKWebsiteDataStore, canCapture:@escaping () -> Bool) {
        self.page=page
        self.store=store
        self.canCapture=canCapture
        super.init()
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        Reader.prepare()
        prepareWindow()
        window.setFrameAutosaveName("ChalkLensOverlayStart")
        setDetails(false)
        fitOnScreen()
        loadPanel()
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    func prepareWindow() {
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
        winMenu.addItem(withTitle:"Show Lens Window",action:#selector(showLens),keyEquivalent:"").target=self
        let reload=winMenu.addItem(withTitle:"Reload Lens Window…",action:#selector(confirmReload),keyEquivalent:"r")
        reload.keyEquivalentModifierMask=[.command,.option]
        reload.target=self
        winMenu.addItem(.separator())
        winMenu.addItem(withTitle: "Minimize", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        winMenu.addItem(withTitle: "Close", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        win.submenu = winMenu
        NSApp.mainMenu = menu

        let screen = NSScreen.main!.visibleFrame
        let size = NSSize(width: min(screen.width, 358), height: min(274,screen.height-56))
        window = NSWindow(contentRect: NSRect(origin: .zero, size: size),
                          styleMask: [.titled,.resizable,.closable,.miniaturizable],
                          backing: .buffered, defer: false)
        window.delegate = self
        window.title = "Chalk Lens"
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.backgroundColor = NSColor(calibratedRed:16/255,green:20/255,blue:22/255,alpha:1)
        window.appearance = NSAppearance(named: .darkAqua)
        window.level = pinned ? .floating : .normal
        window.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        window.contentMinSize = NSSize(width: 340,height: 224)
        window.isReleasedWhenClosed = false
        window.setFrameTopLeftPoint(NSPoint(x:screen.maxX-size.width-12, y:screen.maxY-12))
    }

    private func fitOnScreen() {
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
    }

    @objc private func showLens() {
        guard !area.active else {return}
        if window.isMiniaturized {window.deminiaturize(nil)}
        fitOnScreen()
        window.makeKeyAndOrderFront(nil)
        checkPanel()
    }

    @objc private func confirmReload() {
        guard !area.active, window.attachedSheet == nil else {return}
        showLens()
        let current=web
        let alert=NSAlert()
        alert.messageText="Reload the Lens window?"
        alert.informativeText="Saved evaluations stay in History. Runs stay until you quit Lens and the win-rate record stays after that. Reloading stops any overlay or import and clears unsaved edits, session-only boards and open details."
        alert.addButton(withTitle:"Cancel")
        alert.addButton(withTitle:"Reload")
        alert.beginSheetModal(for:window) { [weak self] answer in
            guard let self, answer == .alertSecondButtonReturn, self.web === current else {return}
            self.loadPanel()
        }
    }

    // Visibility changes can be ordinary AppKit occlusion or a minimize.
    // Never discard a live page just because it was idle or slow to respond.
    func windowDidChangeOcclusionState(_ notification:Notification) { checkPanel() }
    func windowDidDeminiaturize(_ notification:Notification) { checkPanel() }
    private func checkPanel() {
        probe?.cancel()
        guard panelState == .ready, window.isVisible, !window.isMiniaturized else {return}
        web.needsDisplay=true
        probe=Task { [weak self, weak view=web] in
            try? await Task.sleep(for:.milliseconds(350))
            guard !Task.isCancelled, let self, let view, self.web === view,
                  self.window.occlusionState.contains(.visible), self.overlay == nil,
                  self.pickerSession == nil, !self.area.active, self.pending == nil else {return}
            let result=try? await view.evaluateJavaScript("window.panelHasContent?.() === true")
            guard !Task.isCancelled, self.web === view, self.panelState == .ready,
                  self.window.isVisible, self.window.attachedSheet == nil,
                  let healthy=result as? Bool else {return}
            if healthy {self.warned=false;return}
            guard !self.warned else {return}
            self.warned=true
            self.confirmReload()
        }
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
        guard panelState == .ready, window.isKeyWindow, !area.active, overlay == nil, pickerSession == nil else {return}
        web.evaluateJavaScript("requestArea()")
    }

    @objc private func browseDatabase() {
        guard !area.active, pickerSession == nil else {return}
        database.show()
        if database.isVisible {window.level = .normal}
    }

    func windowDidBecomeKey(_ notification: Notification) {
        if pickerSession == nil && pinned {window.level = .floating}
        checkPanel()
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
        area.begin { [weak self, weak view=web] outcome in
            guard let self else { return }
            if restoreDatabase { self.database.show() }
            self.window.makeKeyAndOrderFront(nil)
            NSApp.activate(ignoringOtherApps: true)
            guard self.web === view, self.panelState == .ready else {return}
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
        guard panelState == .ready, overlay == nil && pickerSession == nil && !scanning else {return}
        if !showingDetails {web.evaluateJavaScript("details(true)")}
        web.evaluateJavaScript("request('open')")
    }

    // Replace only the local page. Old bridge messages, pending reads and
    // callbacks must never reach the replacement or restart a capture.
    private func detachPanel() {
        probe?.cancel()
        web?.navigationDelegate=nil
        web?.configuration.userContentController.removeScriptMessageHandler(forName:"lens")
        web?.stopLoading()
        pending=nil
        queue=[]
        recognized=[]
        if overlay != nil || pickerSession != nil {
            stopSession()
            if !window.isVisible && !window.isMiniaturized {window.orderFront(nil)}
        }
        if bookmark == nil && showingDetails {setDetails(false)}
    }

    @objc func loadPanel() {
        detachPanel()
        panelState = .loading
        warned=false
        let config=WKWebViewConfiguration()
        config.websiteDataStore=store
        config.userContentController.add(self,name:"lens")
        // Saved History, read from its files each time the page loads.
        config.userContentController.addUserScript(WKUserScript(source:historyStore.pageScript(),
            injectionTime:.atDocumentStart,forMainFrameOnly:true))
        let view=WKWebView(frame:window.contentView?.bounds ?? .zero,configuration:config)
        web=view
        view.navigationDelegate=self
        view.underPageBackgroundColor=window.backgroundColor
        window.contentView=view
        view.loadFileURL(page,allowingReadAccessTo:page)
        DispatchQueue.main.asyncAfter(deadline:.now()+30) { [weak self, weak view] in
            guard let self, let view, self.web === view, self.panelState == .loading else {return}
            self.showLoadFailure()
        }
    }

    private func showLoadFailure() {
        panelState = .failed
        detachPanel()
        let host=NSView(frame:window.contentView?.bounds ?? .zero)
        let label=NSTextField(wrappingLabelWithString:"Lens couldn’t open the local page. Saved history has been left in place.")
        label.alignment = .center
        let retry=NSButton(title:"Reload Lens Window",target:self,action:#selector(loadPanel))
        let stack=NSStackView(views:[label,retry])
        stack.orientation = .vertical
        stack.spacing=14
        stack.translatesAutoresizingMaskIntoConstraints=false
        host.addSubview(stack)
        NSLayoutConstraint.activate([stack.centerXAnchor.constraint(equalTo:host.centerXAnchor),
                                     stack.centerYAnchor.constraint(equalTo:host.centerYAnchor),
                                     label.widthAnchor.constraint(equalToConstant:268)])
        window.contentView=host
    }

    func webViewWebContentProcessDidTerminate(_ view:WKWebView) {
        guard view === web, panelState != .failed else {return}
        // One automatic restart per minute, only for a confirmed process exit.
        let now=ProcessInfo.processInfo.systemUptime
        if let lastRetry, now-lastRetry < 60 {showLoadFailure();return}
        lastRetry=now
        loadPanel()
    }

    func webView(_ view:WKWebView, didFail navigation:WKNavigation!, withError error:Error) {
        if view === web && panelState == .loading {showLoadFailure()}
    }

    func webView(_ view:WKWebView, didFailProvisionalNavigation navigation:WKNavigation!, withError error:Error) {
        if view === web && panelState == .loading {showLoadFailure()}
    }

    func webView(_ view: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        decisionHandler(view === web && panelState == .loading && action.request.url == page &&
                        action.targetFrame?.isMainFrame == true ? .allow : .cancel)
    }

    func webView(_ view: WKWebView, didFinish navigation: WKNavigation!) {
        guard view === web, panelState == .loading else {return}
        let version=Bundle.main.object(forInfoDictionaryKey:"CFBundleShortVersionString") as? String ?? ""
        var available=false
        if #available(macOS 15.2, *) {available=true}
        let args:[String:Any]=["version":version,"available":available,"canCapture":canCapture(),
                               "bookmark":bookmark as Any? ?? NSNull(),"keepPinned":pinned]
        Task {
            let ready=try? await view.callAsyncJavaScript("""
                window.configureLens(version,available,canCapture);
                window.restorePanel(bookmark,keepPinned);
                return window.panelHasContent();
                """,arguments:args,in:nil,contentWorld:.page)
            guard view === web, panelState == .loading else {return}
            guard ready as? Bool == true else {showLoadFailure();return}
            panelState = .ready
            sendRuns()
            await Reader.waitForWarmup()
            guard view === web, panelState == .ready else {return}
            _ = try? await view.evaluateJavaScript(Reader.ready ? "window.readerReady(true)" : "window.readerReady(false)")
        }
    }

    // During preview the main window is hidden. Closing the sample must
    // return to the launcher, not terminate the application.
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        overlay == nil && pickerSession == nil && !area.active
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.webView === web, message.frameInfo.isMainFrame, let body = message.body as? [String:Any],
              let action = body["action"] as? String else {return}
        // History is opened (and the WebKit copy brought over) while the page loads.
        guard panelState == .ready || panelState == .loading && action == "historyStore" else {return}
        switch action {
        case "historyStore":
            guard let op=body["op"] as? String else {return}
            if op == "imported" {historyStore.markImported();return}
            guard let key=body["key"] as? String else {return}
            if op == "remove" {historyStore.remove(key,after:body["after"] as? String);return}
            guard op == "set",let value=body["value"] as? String else {return}
            historyStore.set(key,value) { [weak self, weak view=web] ok in
                guard !ok,let self,let view,view === self.web else {return}
                view.callAsyncJavaScript("window.historyWriteFailed?.(key)",arguments:["key":key],in:nil,in:.page,completionHandler:nil)
            }
        case "runs":
            // A reset changes the list only once the record file has been reset too:
            // a newer Lens's file is left alone, and so are this launch's counts.
            var trial=runs
            var accepted=trial.apply(body)
            if accepted,body["op"] as? String == "reset",!record.reset() {accepted=false}
            if accepted {runs=trial}
            sendRuns(accepted:accepted)
        case "bookmark":
            bookmark=body["value"] as? [String:String]
        case "area": selectArea()
        case "database": browseDatabase()
        case "history", "replay":
            let token=body["token"] as? String ?? ""
            func sendHistory(_ entries:[[String:Any]]) {
                if action == "history" { deliver(["history":entries]);return }
                web.callAsyncJavaScript("window.replayReady(id,entries)",arguments:["id":token,"entries":entries],in:nil,in:.page,completionHandler:nil)
            }
            guard let keys = body["value"] as? [[Int]], (1...10).contains(keys.count),
                  keys.allSatisfy({$0.count == 2}),
                  let data = try? JSONEncoder().encode(keys),
                  let argument = String(data: data, encoding: .utf8),
                  let helper = Bundle.main.url(forResource:"history", withExtension:"py") else {
                sendHistory([]); return
            }
            Task { [weak view=web] in
                let entries=await Self.history(helper,argument)
                guard view === web, panelState == .ready else {return}
                sendHistory(entries)
            }
        case "ladder":
            // The ladder book stores normalized card fields, picks and outcomes
            // in a SQLite file shared by every Lens build. No images or OCR text.
            guard let token=body["token"] as? String, let value=body["value"] as? [String:Any],
                  JSONSerialization.isValidJSONObject(value),
                  let input=try? JSONSerialization.data(withJSONObject:value),
                  let helper=Bundle.main.url(forResource:"ladder_book", withExtension:"py") else {return}
            // One helper at a time, in the order the panel asked. A reply can
            // then never describe the book as it was before an earlier call.
            let before=ladderCall
            ladderCall=Task { [weak view=web] in
                await before?.value
                let reply=await Self.ladder(helper,input)
                guard view === web, panelState == .ready else {return}
                web.callAsyncJavaScript("window.ladderReply(id,reply)",arguments:["id":token,"reply":reply],
                                        in:nil,in:.page,completionHandler:nil)
            }
        case "bookMarks":
            // Exact ladder-book answers for the frame just sent to the panel.
            // An empty answer always takes the tag down, whatever frame it is for.
            // Otherwise an older generation, another round or a cleared frame is stale.
            if (body["cards"] as? [Any])?.isEmpty != false {overlay?.forgetSolved();return}
            guard liveStatus != nil, presentation.exposed,
                  body["generation"] as? Int == frameGeneration,
                  let round=body["round"] as? Int, (1...8).contains(round), round==frameRound,
                  let line=body["line"] as? Double,
                  let cards=Self.liveCards(body["cards"]), let board=Self.liveCards(body["board"]) else {return}
            overlay?.showSolved(cards,of:board,round:round,line:line)
        case "flashCard":
            // 1.14.3: a card clicked in the live panel blinks its badge on the
            // game. Only while this frame's marks are on screen.
            guard liveStatus != nil, presentation.exposed,
                  let value=body["card"] as? [String:Any],
                  let card=Self.liveCards([value])?.first else {return}
            overlay?.flash(card)
        case "cashTip":
            // 1.14.4: the panel's cash-out tip, drawn on the game too (next to
            // the line to beat). The panel sends it with this frame's generation,
            // round and line, or with no title to take it down. Anything else,
            // or a stale frame, takes it down. quiet: "Under the need" (1.14.4).
            guard let title=body["title"] as? String,!title.isEmpty else {overlay?.cashTip(nil);return}
            guard liveStatus != nil, presentation.exposed,
                  body["generation"] as? Int == frameGeneration,
                  let round=body["round"] as? Int, (2...8).contains(round), round==frameRound,
                  let line=body["line"] as? Double, line.isFinite,
                  let detail=body["detail"] as? String,
                  title.count<=40, detail.count<=60 else {overlay?.cashTip(nil);return}
            overlay?.cashTip(BadgeView.CashTip(title:title,detail:detail,round:round,line:line,quiet:body["quiet"] as? Bool == true))
        case "pin":
            pinned = body["value"] as? Bool == true
            window.level = pinned ? .floating : .normal
        case "details":
            setDetails(body["value"] as? Bool == true)
        case "preview":
            guard overlay == nil && pickerSession == nil else {return}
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
        case "badgeEmphasis":
            overlay?.emphasizeHistory(body["value"] as? Bool == true)
        case "resetBoard":
            if liveStatus != nil {overlay?.resetBoard()}
        case "hideControls":
            guard liveStatus != nil else {return}
            window.orderOut(nil)
            focusChalkboard()
        case "attach","choose":
            guard panelState == .ready, overlay == nil && pickerSession == nil && !scanning else {return}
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
            panel.beginSheetModal(for:window) { [weak view=web] reply in
                guard self.web === view, self.panelState == .ready else {return}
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

    private static func liveCards(_ value:Any?) -> [LiveCard]? {
        guard let value=value as? [[String:Any]], value.count<=10,
              let data=try? JSONSerialization.data(withJSONObject:value) else {return nil}
        return try? JSONDecoder().decode([LiveCard].self,from:data)
    }

    nonisolated private static func ladder(_ helper:URL,_ input:Data) async -> [String:Any] {
        return await Task.detached(priority:.userInitiated) {
            let task=Process()
            let output=Pipe(), stdin=Pipe()
            task.executableURL=URL(fileURLWithPath:"/usr/bin/python3")
            task.arguments=["-I",helper.path]
            task.currentDirectoryURL=helper.deletingLastPathComponent()
            task.standardInput=stdin
            task.standardOutput=output
            task.standardError=FileHandle.nullDevice
            do {
                try task.run()
                stdin.fileHandleForWriting.write(input)
                try? stdin.fileHandleForWriting.close()
                let data=output.fileHandleForReading.readDataToEndOfFile()
                task.waitUntilExit()
                guard task.terminationStatus==0 else {return ["error":"Ladder book unavailable."]}
                return try JSONSerialization.jsonObject(with:data) as? [String:Any] ?? ["error":"Ladder book unavailable."]
            } catch {return ["error":"Ladder book unavailable."]}
        }.value
    }

    private func probabilities(_ boxes:[[String:Any]]) async throws -> [Mark] {
        if scorer == nil, let model=Bundle.main.url(forResource:"model",withExtension:"cjs"),
           let data=Bundle.main.url(forResource:"overlay-data",withExtension:"json") {
            let made=try Scoring(modelURL:model,dataURL:data)
            // The badges show the panel's Typical, so its code must be here.
            guard made.typical else {throw CocoaError(.fileReadUnknown)}
            scorer=made
        }
        guard let scorer else {throw CocoaError(.fileReadUnknown)}
        // The round on these same boxes, as publish() reads it for the panel.
        // Without one there is no Typical, and the badges keep H.
        let round:Int
        if case .known(let number)=Reader.round(in:boxes) {round=number} else {round=0}
        // The editable board's sample belongs to manual review only.
        var result=try scorer.score(boxes:boxes,extra:[],sample:"rs",round:round)
        let keys=result.missing
        if (1...10).contains(keys.count),keys.allSatisfy({$0.count==2}),
           let helper=Bundle.main.url(forResource:"history",withExtension:"py") {
            let argument=String(decoding:try JSONEncoder().encode(keys),as:UTF8.self)
            let key=session
            let extra=await Self.history(helper,argument)
            guard key == session else {return []}
            if !extra.isEmpty && !Task.isCancelled {
                // Journal evidence only. Keep the editable roster independent.
                web.callAsyncJavaScript("window.lensArchive(entries)",arguments:["entries":extra],
                    in:nil,in:.page,completionHandler:nil)
                result=try scorer.score(boxes:boxes,extra:extra,sample:"rs",round:round)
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

    // Block stale clicks and cover the old verdict while WebKit applies
    // the clear. An earlier acknowledgement cannot uncover a newer frame.
    private func invalidateFrame() {
        guard let generation=presentation.invalidate() else {return}
        overlay?.cashTip(nil)
        let key=session
        LiveTrace.active?.note("clear gen=\(generation) visible=\(window.isVisible)")
        if readingCover==nil,window.isVisible {
            // In Live the fixed, non-scrolling first 36 points hold only the
            // top bar: the round, the status, Runs and the ⋯ menu (1.14.3).
            // The strip, the cards and the live Math dialog start below it
            // in panel.css.
            var area=web.bounds
            let strip=min(36,area.height)
            area.size.height-=strip
            if web.isFlipped {area.origin.y+=strip}
            let cover=NSView(frame:area)
            cover.autoresizingMask=[.width,.height]
            cover.wantsLayer=true
            cover.layer?.backgroundColor=window.backgroundColor.cgColor
            web.addSubview(cover)
            readingCover=cover
        }
        web.callAsyncJavaScript("""
            window.invalidateLive(generation)
            if(!document.hidden)await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))
            """,arguments:["generation":generation],in:nil,in:.page) { [weak self] result in
                guard let self,self.session==key,self.frameGeneration==generation else {return}
                guard case .success=result else {self.finishOverlay("Capture changed. Reconnect to rescan.");return}
                self.readingCover?.removeFromSuperview()
                self.readingCover=nil
                LiveTrace.active?.note("clear acknowledged gen=\(generation)")
        }
    }

    private func sendRuns(accepted:Bool?=nil) {
        // Saved on every change, with or without the panel, so a result
        // counts even if Lens quits before the window shows it.
        let saved=record.update(runs.state.rows)
        guard panelState == .ready,
              let data=try? JSONEncoder().encode(runs.state),
              let snapshot=try? JSONSerialization.jsonObject(with:data) else {return}
        web.callAsyncJavaScript("window.sessionRuns(snapshot,link,accepted,record)", arguments:[
            "snapshot":snapshot,"link":runs.canLink,"accepted":accepted as Any? ?? NSNull(),"record":saved
        ],in:nil,in:.page,completionHandler:nil)
    }

    private func interruptRuns() {
        LiveTrace.active?.note("source interrupted")
        let revision=runs.state.revision
        runs.interrupt()
        if runs.state.revision != revision {sendRuns()}
        sendEnd()
    }

    // Each end screen Lens counted goes to the ladder book as well, whatever the
    // run list made of it: rounds won, cashed out or not, the payout.
    private func sendEnd() {
        guard let end=runs.lastEnd,end.serial != endSent else {return}
        endSent=end.serial
        LiveTrace.active?.note("end screen \(end.screen) won=\(end.won) cashed=\(end.cashed) payout=\(end.payout)")
        web.callAsyncJavaScript("window.Book?.ended?.(end)",arguments:["end":["screen":end.screen,"won":end.won,
            "cashed":end.cashed,"payout":end.payout,"free":end.free]],in:nil,in:.page,completionHandler:nil)
    }

    // What Lens read on a result or end screen, and what the run list did, for the end-screen log.
    // glimpse: read from a frame a newer one replaced (1.14.4, see Overlay.glimpsed).
    private func logScreen(_ boxes:[[String:Any]],glimpse:Bool=false,held:Bool=false) {
        guard EndScreenLog.relevant(boxes) else {return}
        let opt={ (v:Int?) -> Any in v.map { $0 as Any } ?? NSNull() }
        var read:[String:Any]=["mode":runs.state.mode.rawValue,"reason":runs.state.reason,"rows":runs.state.rows.count,
                               "unsettled":runs.unsettled,"readings":runs.readingsSeen]
        if glimpse {read["glimpse"]=true}
        if held {read["held"]=true}
        if let end=SessionRuns.summary(boxes) {
            var summary:[String:Any]=["won":end.won,"payout":end.payout,"cashedOut":end.cashedOut]
            if end.winner {summary["winner"]=true}
            if end.free {summary["free"]=true}
            read["summary"]=summary
        }
        if let n=GameScreens.cleared(boxes) {read["cleared"]=n}
        if let n=GameScreens.clearedBehind(boxes) {read["clearedBehind"]=n}
        if let event=SessionRuns.event(boxes,offer:false) {
            read["event"]=["round":opt(event.round),"basis":event.basis.rawValue,"outcome":event.outcome.rawValue,"won":opt(event.won)]
        }
        if let last=runs.state.rows.last {
            read["last"]=["round":opt(last.round),"outcome":last.outcome.rawValue,"won":opt(last.won),"basis":last.basis.rawValue]
        }
        if let end=runs.lastEnd {read["counted"]=["screen":end.screen,"won":end.won,"cashed":end.cashed,"payout":end.payout,"serial":end.serial]}
        if let pick=GameScreens.pick(boxes) {read["pick"]=pick}
        if let winners=GameScreens.winners(boxes) {read["winners"]=winners}
        let rows=GameScreens.ladder(boxes)
        if !rows.isEmpty {read["ladder"]=rows}
        endLog.note(boxes,read)
    }

    private func publish(_ marks:[Mark], boxes:[[String:Any]]) {
        // No raw OCR text, pixels or history are copied to the live list.
        let round:Int
        if case .known(let number)=Reader.round(in:boxes) {round=number} else {round=0}
        let reset=Reader.hint(for:boxes).hasPrefix("Results")
        guard let data=try? JSONEncoder().encode(marks),
              let rows=try? JSONSerialization.jsonObject(with:data) else {
            web.evaluateJavaScript("window.liveFrame([],0,true)")
            return
        }
        presentation.publish(hasMarks:!marks.isEmpty)
        frameRound=reset ? 0 : round
        overlay?.keepSolved(round:frameRound)
        let terms=Reader.terms(in:boxes)
        bookResults(boxes)
        if let trace=LiveTrace.active {
            let counts=Set(terms["picks"] ?? []).sorted().map{String(Int($0))}.joined(separator:",")
            trace.note("publish gen=\(frameGeneration) marked=\(!marks.isEmpty) clock=\(Reader.clock(in:boxes) != nil) picks=[\(counts)] retry=\(boxes.last?["priorTerms"] != nil)")
        }
        web.callAsyncJavaScript("window.liveFrame(rows,number,reset,terms,generation,top)",
            arguments:["generation":frameGeneration,"rows":rows,"number":round,"reset":reset,"terms":terms,
                       "top":Reader.top(in:boxes)],
            in:nil,in:.page,completionHandler:nil)
    }

    // The game's own result screens go to the ladder book: the pick card, See
    // who won, the ladder on a round cleared and on the end screen. A retried
    // read never does. The Game Over summary ends the book's live run, so the
    // next game's boards are never joined onto a lost one.
    private func bookResults(_ boxes:[[String:Any]]) {
        let end=SessionRuns.summary(boxes)
        if end != nil {web.evaluateJavaScript("window.Book?.gameOver?.()")}
        guard boxes.last?["priorTerms"] == nil else {return}
        for info in [GameScreens.pick(boxes),GameScreens.winners(boxes)].compactMap({ $0 }) {
            web.callAsyncJavaScript("window.Book?.screen?.(info)",arguments:["info":info],in:nil,in:.page,completionHandler:nil)
        }
        // 1.14.5 (round-label audit B, S2): a banner one round behind the round at
        // the top proves that top round passed (GameScreens.clearedBehind). Its
        // ladder may be behind too, so none is sent, as for ROUND 0 CLEARED.
        let behind=end == nil ? GameScreens.clearedBehind(boxes) : nil
        if let round=behind {
            web.callAsyncJavaScript("window.Book?.cleared?.(info)",arguments:["info":["round":round,"behind":true,"ladder":[Any]()]],
                                    in:nil,in:.page,completionHandler:nil)
        }
        let cleared=end == nil && behind == nil ? GameScreens.cleared(boxes) : nil
        // 1.14.5: ROUND 0 CLEARED, the game's off-by-one after R1 (GameScreens.clearedZero).
        if end == nil && cleared == nil && behind == nil && GameScreens.clearedZero(boxes) {
            web.callAsyncJavaScript("window.Book?.cleared?.(info)",arguments:["info":["round":0,"ladder":[Any]()]],
                                    in:nil,in:.page,completionHandler:nil)
        }
        guard end != nil || cleared != nil else {return}
        let rows=GameScreens.ladder(boxes)
        guard !rows.isEmpty else {return}
        if let round=cleared {
            web.callAsyncJavaScript("window.Book?.cleared?.(info)",arguments:["info":["round":round,"ladder":rows]],
                                    in:nil,in:.page,completionHandler:nil)
        } else {
            web.callAsyncJavaScript("window.Book?.ladder?.(rows)",arguments:["rows":rows],in:nil,in:.page,completionHandler:nil)
        }
    }

    // A frame Overlay accepted (marks, or none on a result screen), or a result
    // screen glimpsed from a superseded frame. A glimpse changes nothing on
    // screen: no live cards, no badges, no board for the book.
    // held (1.14.5): a frame Overlay held for a misread line. Like a glimpse it
    // never reaches the panel, but Runs and the End screens log see it as before.
    private func take(_ marks:[Mark],_ boxes:[[String:Any]],glimpse:Bool=false,held:Bool=false) {
        if glimpse || held {bookResults(boxes)} else {publish(marks,boxes:boxes)}
        if !glimpse && !marks.isEmpty {overlay?.placeTip(GameScreens.tipSpot(boxes).map {BadgeView.TipSpot(area:$0.area,cover:$0.cover)})}
        // Only the live path after Overlay verifies the source, revision
        // and frame token. Empty marks can still carry a receipt.
        let revision=runs.state.revision
        runs.observe(boxes,offer:!glimpse && marks.contains { $0.identity != nil })
        if runs.state.revision != revision {sendRuns()}
        sendEnd()
        logScreen(boxes,glimpse:glimpse,held:held)
        // Lens reads a still screen once. The latest Game Over reading
        // counts after a second with no new one (not a lone paid reading under GAME OVER).
        if runs.unsettled {
            let mark=runs.readingsSeen,key=session
            DispatchQueue.main.asyncAfter(deadline:.now()+1.2) { [weak self] in
                guard let self,self.session==key else {return}
                let revision=self.runs.state.revision
                self.runs.settle(after:mark)
                if self.runs.state.revision != revision {self.sendRuns()}
                self.sendEnd()
            }
        }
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

    func beginOverlay(liveMode:Bool=false) -> Overlay {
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
            live.invalidated = { [weak self] in
                guard let self,self.session==key else {return}
                self.invalidateFrame()
            }
            live.interrupted = { [weak self] in
                guard let self,self.session==key else {return}
                self.interruptRuns()
            }
            live.accepted = { [weak self] marks,boxes in
                guard let self, self.session == key else {return}
                self.take(marks,boxes)
            }
            live.glimpsed = { [weak self] boxes in
                guard let self, self.session == key, GameScreens.result(boxes) else {return}
                self.take([],boxes,glimpse:true)
            }
            live.held = { [weak self] boxes in
                guard let self, self.session == key else {return}
                self.take([],boxes,held:true)
            }
            // A reloaded WebKit document starts at generation zero.
            web.callAsyncJavaScript("window.invalidateLive(generation)",arguments:["generation":frameGeneration],
                                   in:nil,in:.page,completionHandler:nil)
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

    private func stopSession() {
        presentation.stop()
        readingCover?.removeFromSuperview()
        readingCover=nil
        session=UUID()
        overlay?.stop()
        overlay=nil
        closePicker()
        scorer=nil
        if liveStatus != nil {interruptRuns();setDetails(false)}
        liveStatus=nil
        window.level = pinned ? .floating : .normal
    }

    private func finishOverlay(_ reason:String?=nil) {
        stopSession()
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
        if overlay == nil && pickerSession == nil {
            showLens()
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
        // A Game Over read only once, or a MISSED card, still counts when Lens quits on it.
        if runs.unsettled || runs.missPending {
            let revision=runs.state.revision
            runs.quit()
            if runs.state.revision != revision {sendRuns()}
        }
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
        web.evaluateJavaScript("window.lensResult(" + json + ")") { [weak self, weak view=web] _, error in
            if error != nil, let view, self?.web === view {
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
