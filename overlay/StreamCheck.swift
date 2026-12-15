// Integration check. Capture only our own synthetic window and exercise the
// real stream, OCR, scoring, and click-through panel without a third-party app.
import AppKit
import ScreenCaptureKit

@available(macOS 14.4, *)
@MainActor final class Check: NSObject, NSApplicationDelegate, NSWindowDelegate {
    private static let log=Bundle.main.bundleURL.deletingLastPathComponent().appendingPathComponent("lens-auto-check.log")
    private static var status=""
    static func note(_ text:String) {
        status+="\(Date()) \(text)\n"
        try? status.write(to:log,atomically:true,encoding:.utf8)
    }
    private var overlay: Overlay?
    private var window = NSWindow(contentRect: NSRect(x:0,y:0,width:340,height:384),
                                  styleMask:[.titled,.closable], backing:.buffered, defer:false)
    private let content = NSImageView()
    private let expected = [[867,883],[741,767],[886,951],[786,723],[904,925]]
    private var lastRead = ""
    private var reads = 0
    private var active = true

    func windowWillClose(_ note: Notification) {
        guard let closing=note.object as? NSWindow,closing===window else {return}
        overlay?.stop()
        NSApp.terminate(nil)
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender:NSApplication) -> Bool {true}

    func applicationDidFinishLaunching(_ note:Notification) {
        window.isReleasedWhenClosed=false
        window.title="Chalk Lens Self Test"
        window.delegate=self
        window.backgroundColor = .black
        window.contentView=content
        content.imageScaling = .scaleAxesIndependently
        window.center()
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps:true)
        let run=NSButton(title:"Run check",target:self,action:#selector(begin(_:)))
        run.frame=NSRect(x:105,y:170,width:130,height:40)
        content.addSubview(run)
        Self.note("Ready")
    }

    @objc private func begin(_ button:NSButton) {
        button.removeFromSuperview()
        Self.note("Test started")
        window.title="Checking the overlay…"
        Task {
            let activity=ProcessInfo.processInfo.beginActivity(options:.userInitiatedAllowingIdleSystemSleep,reason:"Check screen capture")
            defer {ProcessInfo.processInfo.endActivity(activity)}
            do { try await runCheck() }
            catch { window.title="Failed · \(error.localizedDescription)" }
            Self.note(window.title)
            overlay?.stop()
        }
    }

    private func runCheck() async throws {
        let resources=Bundle.main.resourceURL!
        let scorer=try Scoring(modelURL:resources.appendingPathComponent("model.cjs"),
                               dataURL:resources.appendingPathComponent("overlay-data.json"))
        typealias Sample=ChalkboardWindow.Candidate
        let target=ChalkboardWindow.bundleID
        let testFrame=window.frame
        let ignore=[
            Sample(id:1,bundle:"design.minime.chalklens",layer:0,onScreen:true,frame:testFrame),
            Sample(id:2,bundle:target,layer:1,onScreen:true,frame:testFrame),
            Sample(id:3,bundle:target,layer:0,onScreen:false,frame:testFrame),
            Sample(id:4,bundle:nil,layer:0,onScreen:true,frame:testFrame)
        ]
        let windowChoice=Sample(id:5,bundle:target,layer:0,onScreen:true,frame:testFrame)
        let smaller=Sample(id:6,bundle:target,layer:0,onScreen:true,frame:CGRect(x:0,y:0,width:220,height:290))
        guard ChalkboardWindow.choose(ignore)==nil,ChalkboardWindow.choose(ignore+[windowChoice,smaller])==5 else {
            window.title="Incorrect window selected";return
        }
        // Exercise a one-shot scan of a stationary window before a live
        // connection, and initialize the same Vision pipeline as Preview.
        content.image=NSImage(contentsOf:resources.appendingPathComponent("page-1.png"))
        try await Task.sleep(nanoseconds:300_000_000)
        var sample:SCWindow?
        for _ in 0..<30 {
            let current=try await SCShareableContent.currentProcess
            sample=ChalkboardWindow.select(current.windows,bundle:Bundle.main.bundleIdentifier!)
            if sample != nil {break}
            try await Task.sleep(nanoseconds:200_000_000)
        }
        guard let test=sample else {window.title="No test window found";return}
        Self.note("Initial snapshot")
        let frozen=try await ChalkboardWindow.capture(test)
        Self.note("Recognizing snapshot")
        let result=try await Reader.read(frozen)
        let initial=try scorer.score(boxes:result,extra:[],sample:"research").marks
        guard initial.compactMap({$0.rate.map{Int(($0*1000).rounded())}})==expected.first else {
            window.title="Initial scan did not match";return
        }
        Self.note("Initial scan passed")
        // Model a focus change without taking the user's focus during the test.
        let live=Overlay(isForeground:{ [weak self] pid in
            pid == ProcessInfo.processInfo.processIdentifier && self?.active == true
        },analyze:{[weak self] boxes in
            self?.reads += 1
            self?.lastRead=boxes.compactMap{$0["t"] as? String}.joined(separator:" ")
            return try scorer.score(boxes:boxes,extra:[],sample:"research").marks
        },exit:{ [weak self] reason in self?.window.title=reason ?? "Stream ended" })
        overlay=live
        var attempts=0
        var seen=Set<CGWindowID>()
        live.follow {
            attempts+=1
            if attempts==1 {return nil} // Simulate starting before Chalkboard.
            let owned=try await SCShareableContent.currentProcess
            let found=ChalkboardWindow.select(owned.windows,bundle:Bundle.main.bundleIdentifier!)
            if let found {seen.insert(found.windowID)}
            return found
        }
        guard let badges=live.panel.contentView as? BadgeView,live.panel.ignoresMouseEvents else {
            window.title="Panel configuration failed";return
        }
        for (index,target) in expected.enumerated() {
            let start=reads
            if index==2 {
                // Replace the actual window and ID while the watcher stays up.
                let old=window
                window=NSWindow(contentRect:NSRect(x:0,y:0,width:340,height:384),
                                styleMask:[.titled,.closable],backing:.buffered,defer:false)
                window.isReleasedWhenClosed=false
                window.title="Reconnecting…"
                window.delegate=self
                window.backgroundColor = .black
                old.contentView=nil
                window.contentView=content
                window.center()
                window.makeKeyAndOrderFront(nil)
                old.close()
            }
            content.image=NSImage(contentsOf:resources.appendingPathComponent("page-\(index+1).png"))
            window.setFrameOrigin(NSPoint(x:window.frame.minX + (index%2==0 ? 12 : -12),y:window.frame.minY))
            var matched=false
            for _ in 0..<200 {
                try await Task.sleep(nanoseconds:100_000_000)
                let rates=badges.marks.compactMap{$0.rate.map{Int(($0*1000).rounded())}}
                if live.panel.isVisible,live.panel.frame.equalTo(window.frame),
                   rates==target,reads>start {
                    matched=true
                    Self.note("Page \(index+1) matched")
                    break
                }
            }
            if !matched {
                window.title="Page \(index+1) · \(live.diagnostic) · \(attempts) searches · \(seen.count) windows · \(reads) reads · \(badges.marks.count) marks · visible \(live.panel.isVisible) · aligned \(live.panel.frame.equalTo(window.frame)) · \(lastRead)"
                return
            }
        }
        guard seen.count==2 else {window.title="Missing replacement window";return}
        // The board's one-shot scan must find the same two cards as the live stream.
        let own=try await SCShareableContent.currentProcess
        guard let source=ChalkboardWindow.select(own.windows,bundle:Bundle.main.bundleIdentifier!),
              Int(source.windowID)==window.windowNumber else {window.title="Scan target missing";return}
        let snapshot=try await ChalkboardWindow.capture(source)
        let boxes=try await Reader.read(snapshot)
        let once=try scorer.score(boxes:boxes,extra:[],sample:"research").marks
        guard once.compactMap({$0.rate.map{Int(($0*1000).rounded())}})==expected.last else {
            window.title="Scan did not match live results";return
        }
        active=false
        try await Task.sleep(nanoseconds:500_000_000)
        guard !live.panel.isVisible else {window.title="Visible in background";return}
        active=true
        try await Task.sleep(nanoseconds:500_000_000)
        guard live.panel.isVisible else {window.title="Failed to restore";return}
        // Vision reads the window title too. Test a results screen with
        // text but no cards, followed by a genuinely empty window.
        for (title,hint) in [("Results","Waiting for line and cards"),("","No text detected")] {
            window.title=title
            content.image=nil
            var cleared=false
            for _ in 0..<40 {
                try await Task.sleep(nanoseconds:100_000_000)
                if live.panel.isVisible, badges.marks.isEmpty, badges.hint == "Lens · " + hint {
                    cleared=true
                    break
                }
            }
            guard cleared else {window.title="Expected " + hint + ", got " + (badges.hint ?? "no status");return}
            Self.note("Status verified · " + hint)
        }
        live.stop()
        let before=attempts
        try await Task.sleep(nanoseconds:1_250_000_000)
        guard before==attempts,!live.panel.isVisible else {window.title="Reconnected after stop";return}
        Self.note("Reconnect, focus, blank window and stop passed")
        if #available(macOS 15.2, *) {
            guard try await checkSelection(scorer:scorer,source:source) else {return}
        }
        window.title="Passed · 10 rates, scan, reconnect, stop"
    }

    // Use a filter for our own window to test the selected-window path
    // without opening the OS picker or capturing another application's UI.
    @available(macOS 15.2, *)
    private func checkSelection(scorer:Scoring,source:SCWindow) async throws -> Bool {
        let filter=SCContentFilter(desktopIndependentWindow:source)
        var status=""
        let selected=Overlay(isForeground:{ $0 == ProcessInfo.processInfo.processIdentifier },
            status:{ message,read in if read {status=message} },
            analyze:{boxes in try scorer.score(boxes:boxes,extra:[],sample:"research").marks},
            exit:{reason in status=reason ?? "Stopped"})
        overlay=selected
        defer {selected.stop()}
        let folder=Bundle.main.bundleURL.deletingLastPathComponent()
        let fixture=folder.appendingPathComponent("lens-replay-test.png")
        let useReplay=FileManager.default.fileExists(atPath:fixture.path)
        var rates=expected[0]
        if useReplay {
            let json=fixture.deletingPathExtension().appendingPathExtension("json")
            rates=try JSONDecoder().decode([Int].self,from:Data(contentsOf:json))
            content.image=NSImage(contentsOf:fixture)
            guard let image=content.image,!rates.isEmpty else {window.title="Invalid replay test";return false}
            window.setContentSize(NSSize(width:source.frame.width,
                height:source.frame.width * image.size.height / image.size.width))
        } else {
            content.image=NSImage(contentsOf:Bundle.main.resourceURL!.appendingPathComponent("page-1.png"))
        }
        let ready=ChalkboardPicker.Selection(filter:filter,id:source.windowID,pid:ProcessInfo.processInfo.processIdentifier,bounds:window.frame)
        // Even continuous background animation must leave a legible board
        // visible. Move a decorative highlight while the real stream runs.
        let pulse=NSView(frame:NSRect(x:0,y:8,width:48,height:12))
        pulse.wantsLayer=true
        content.addSubview(pulse)
        let animation=Task { @MainActor in
            var n=0
            while !Task.isCancelled {
                n=(n+1)%21
                pulse.layer?.backgroundColor=NSColor(white:CGFloat(20+n*3)/255,alpha:1).cgColor
                try? await Task.sleep(nanoseconds:40_000_000)
            }
        }
        defer {animation.cancel();pulse.removeFromSuperview()}
        await selected.followSelected(ready)
        guard let view=selected.panel.contentView as? BadgeView else {return false}
        var stable=0
        for _ in 0..<80 {
            try await Task.sleep(nanoseconds:100_000_000)
            let actual=view.marks.compactMap{$0.rate.map{Int(($0*1000).rounded())}}
            if actual==rates && status.hasPrefix("Connected") && selected.panel.isVisible
                && selected.panel.frame.equalTo(window.frame) && selected.panel.ignoresMouseEvents {
                stable+=1
                if stable < 8 {continue}
                Self.note("Animated window passed · " + (useReplay ? "replay" : "fixture") + " · " + status)
                return true
            }
            stable=0
        }
        window.title="Selected window failed · " + status
        return false
    }
}

@main struct StreamCheck {
    @MainActor static func main() {
        guard #available(macOS 14.4, *) else {return}
        let app=NSApplication.shared
        app.setActivationPolicy(.regular)
        let check=Check()
        app.delegate=check
        withExtendedLifetime(check){app.run()}
    }
}
