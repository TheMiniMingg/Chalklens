// Integration check. Capture only our own synthetic window and exercise the
// real stream, OCR, scoring, and click-through panel without a third-party app.
import AppKit
import ScreenCaptureKit

@available(macOS 14.4, *)
@MainActor final class Check: NSObject, NSApplicationDelegate, NSWindowDelegate {
    private static let log=FileManager.default.temporaryDirectory.appendingPathComponent("lens-auto-check.log")
    private static var status=""
    static func note(_ text:String) {
        status+="\(Date()) \(text)\n"
        try? status.write(to:log,atomically:true,encoding:.utf8)
    }
    private var overlay: Overlay?
    private var window = NSWindow(contentRect: NSRect(x:0,y:0,width:340,height:384),
                                  styleMask:[.titled,.closable], backing:.buffered, defer:false)
    private let content = NSImageView()
    // 733 = Sam Cassell 11/15 after the 2000-05 minutes fix (was 11/14).
    private let expected = [[895,882],[875,733],[944,897],[800,833],[875,903]]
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
        // Exercise the same result path as a crosshair capture, without
        // requesting desktop access or sending input to the user's apps.
        let first=resources.appendingPathComponent("page-1.png")
        guard case .selected(let selected) = AreaCapture.result(first,status:0),
              case .failed = AreaCapture.result(first,status:1),
              case .noImage = AreaCapture.result(resources.appendingPathComponent("absent.png"),status:0),
              let captured=selected.cgImage(forProposedRect:nil,context:nil,hints:nil) else {
            window.title="Area result handling failed"; return
        }
        let scorer=try Scoring(modelURL:resources.appendingPathComponent("model.cjs"),
                               dataURL:resources.appendingPathComponent("overlay-data.json"))
        guard try await checkClippedName(scorer) else {return}
        let areaMarks=try scorer.score(boxes:await Reader.read(captured),extra:[],sample:"rs").marks
        guard areaMarks.map({$0.over}) == [34,30], areaMarks.map({$0.n}) == [38,34] else {
            window.title="Area OCR counts failed";return
        }
        Self.note("Area image, no image, failure and matched counts passed")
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
        let initial=try scorer.score(boxes:result,extra:[],sample:"rs").marks
        guard initial.map({$0.n}) == [38,34], initial.map({$0.over}) == [34,30],
              initial.allSatisfy({$0.line == 15.5}),
              initial.compactMap({$0.rate.map{Int(($0*1000).rounded())}})==expected.first else {
            window.title="Initial scan did not match";return
        }
        Self.note("Initial scan passed")
        // Model a focus change without taking the user's focus during the test.
        var delayNext=false, delaying=false, stalePublished=false
        let live=Overlay(isForeground:{ [weak self] pid in
            pid == ProcessInfo.processInfo.processIdentifier && self?.active == true
        },analyze:{[weak self] boxes in
            self?.reads += 1
            self?.lastRead=boxes.compactMap{$0["t"] as? String}.joined(separator:" ")
            if delayNext {
                delayNext=false
                delaying=true
                try await Task.sleep(for:.milliseconds(550))
                delaying=false
            }
            return try scorer.score(boxes:boxes,extra:[],sample:"rs").marks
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
            if index==1 {
                // Make a newer page arrive while an older score is pending.
                // The intervening page must never reach the live list.
                live.accepted={ marks,_ in
                    if marks.contains(where:{$0.card.name=="Joel Embiid"}) {stalePublished=true}
                }
                delayNext=true
                content.image=NSImage(contentsOf:resources.appendingPathComponent("page-5.png"))
                for _ in 0..<150 {
                    if delaying {break}
                    try await Task.sleep(for:.milliseconds(40))
                }
                guard delaying,badges.marks.isEmpty else {window.title="Stale badges during read";return}
            }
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
            if index==1 {
                guard !stalePublished else {window.title="Stale page published";return}
                live.accepted=nil
                Self.note("Interrupted page discarded before drawing and publishing")
                live.resetBoard()
                guard badges.marks.isEmpty else {window.title="Reset retained marks";return}
                for _ in 0..<60 {
                    if !badges.marks.isEmpty {break}
                    try await Task.sleep(for:.milliseconds(100))
                }
                guard badges.marks.compactMap({$0.rate.map{Int(($0*1000).rounded())}})==target else {
                    window.title="Static board reset failed";return
                }
                Self.note("Static board reread after reset")
            }
        }
        guard seen.count==2 else {window.title="Missing replacement window";return}
        // The board's one-shot scan must find the same two cards as the live stream.
        let own=try await SCShareableContent.currentProcess
        guard let source=ChalkboardWindow.select(own.windows,bundle:Bundle.main.bundleIdentifier!),
              Int(source.windowID)==window.windowNumber else {window.title="Scan target missing";return}
        let snapshot=try await ChalkboardWindow.capture(source)
        let boxes=try await Reader.read(snapshot)
        let once=try scorer.score(boxes:boxes,extra:[],sample:"rs").marks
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
        for (title,hint) in [("Results","Results · waiting for next board"),("","Waiting for cards")] {
            window.title=title
            content.image=nil
            var cleared=false
            for _ in 0..<40 {
                try await Task.sleep(nanoseconds:100_000_000)
                if !live.panel.isVisible, badges.marks.isEmpty, badges.hint == nil, live.diagnostic == hint {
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

    // Recreate the reported text, without shipping screenshots. The line is
    // a test input for Giannis. Only Kobe's original line was documented.
    private func checkClippedName(_ scorer:Scoring) async throws -> Bool {
        let canvas=NSImage(size:NSSize(width:576,height:650))
        canvas.lockFocus()
        NSColor.black.setFill()
        NSRect(x:0,y:0,width:576,height:650).fill()
        func label(_ s:String,_ x:Int,_ y:Int,_ size:CGFloat=19) {
            (s as NSString).draw(at:NSPoint(x:x,y:650-y),withAttributes:[
                .font:NSFont.systemFont(ofSize:size,weight:.semibold),.foregroundColor:NSColor.white])
        }
        label("Line to beat",228,115,21)
        label("15.5 pts",224,175,30)
        for (i,name) in ["Kobe Bryant","Giannis Antetokou..."].enumerated() {
            let x=35+274*i
            label(name,x,381,21)
            label(i==0 ? "2005 - 2010" : "2015 - 2020",x,412)
            label("Pace",x,456)
            label(i==0 ? "Med" : "Slow",x+151,456)
            label("Opp Def",x,498)
            label("Elite",x+151,498)
            label("Minutes",x,540)
            label(i==0 ? "Med" : "High",x+151,540)
        }
        canvas.unlockFocus()
        guard let image=canvas.cgImage(forProposedRect:nil,context:nil,hints:nil) else {return false}
        let boxes=try await Reader.read(image)
        let scored=try scorer.score(boxes:boxes,extra:[],sample:"rs").marks
        guard scored.map({$0.card.pid}) == [977,203507], scored.map({$0.n}) == [13,37],
              scored.map({$0.over}) == [13,29], scored[0].right<0.5, scored[1].left>0.5 else {
            Self.note("Case OCR: " + boxes.compactMap{$0["t"] as? String}.joined(separator:" "))
            window.title="Clipped name or case counts failed";return false
        }
        func frame(_ round:Int) -> [[String:Any]] { [["t":"Round \(round) for 5.5x"]] }
        func target(_ line:Double) -> Mark {
            let m=scored[0]
            return Mark(card:m.card, reason:nil,left:m.left,right:m.right,y:m.y,height:m.height,
                        rate:m.rate,line:line,over:m.over,n:m.n)
        }
        var board=LiveBoard()
        guard board.accept([target(27.5)],boxes:frame(7)).count==1,
              board.accept([target(21.5)],boxes:frame(7)).isEmpty,board.warning != nil,
              board.accept([target(27.5)],boxes:frame(7)).count==1,
              board.accept([target(21.5)],boxes:frame(8)).count==1,
              board.accept(scored,boxes:[["t":"GAME OVER"]]).isEmpty,
              board.accept(scored,boxes:frame(1)).count==2 else {
            window.title="Line or round reset failed";return false
        }
        let misread=boxes.map { b -> [String:Any] in
            var b=b
            if b["t"] as? String == "Elite" && (b["x"] as? CGFloat ?? 1)<0.5 {b["t"]="Weak"}
            return b
        }
        let conflict=try scorer.score(boxes:misread,extra:[],sample:"rs").marks
        let safe=board.accept(conflict,boxes:frame(1))
        guard safe.count==2,safe[0].rate==nil,safe[0].reason=="Check hints",safe[1].n==37,
              board.accept(scored,boxes:frame(1)).first?.n==13 else {
            window.title="Hint conflict check failed";return false
        }
        // Feed the same recognized cards through the production parser and
        // round state, changing only the OCR fragments under test.
        let body=boxes.filter { (($0["y"] as? CGFloat) ?? 0)>0.4 }
        let payout=body+[["t":"Line to beat 2X","x":0.39,"y":0.1,"w":0.22,"h":0.04]]
        let falseLine=try scorer.score(boxes:payout,extra:[],sample:"rs").marks
        var scroll=LiveBoard()
        let missingHeader=[[String:Any]]()
        guard falseLine.isEmpty, scroll.accept(falseLine,boxes:frame(1)).isEmpty,
              scroll.accept(scored,boxes:frame(1)).count==2,
              scroll.accept([conflict[0]],boxes:missingHeader).first?.rate != nil,
              scroll.accept([scored[0]],boxes:missingHeader).first?.rate != nil,
              scroll.accept([conflict[0]],boxes:frame(2)).first?.rate != nil,
              scroll.accept(scored,boxes:frame(2)+frame(3)).isEmpty,
              scroll.accept(scored,boxes:[["t":"Round ?"]]).isEmpty,
              scroll.accept(scored,boxes:frame(3)).count==2,
              scroll.accept(scored,boxes:[["t":"Results"]]).isEmpty,
              scroll.accept(conflict,boxes:frame(3)).first?.rate != nil else {
            window.title="Payout or missing round carried stale state"; return false
        }
        Self.note("Rejected payout and mixed headers, isolated same-line rounds")
        Self.note("Clipped Giannis, Kobe, line and hint conflicts passed")
        return true
    }

    // Use a filter for our own window to test the selected-window path
    // without opening the OS picker or capturing another application's UI.
    @available(macOS 15.2, *)
    private func checkSelection(scorer:Scoring,source:SCWindow) async throws -> Bool {
        let filter=SCContentFilter(desktopIndependentWindow:source)
        var status=""
        let selected=Overlay(isForeground:{ $0 == ProcessInfo.processInfo.processIdentifier },
            status:{ message,read in if read {status=message} },
            analyze:{boxes in try scorer.score(boxes:boxes,extra:[],sample:"rs").marks},
            exit:{reason in status=reason ?? "Stopped"})
        overlay=selected
        defer {selected.stop()}
        let folder=Bundle.main.resourceURL!
        let fixture=folder.appendingPathComponent("lens-replay-test.png")
        let useReplay=FileManager.default.fileExists(atPath:fixture.path) && FileManager.default.fileExists(atPath:fixture.deletingPathExtension().appendingPathExtension("matched.json").path)
        var rates=expected[0]
        if useReplay {
            let json=fixture.deletingPathExtension().appendingPathExtension("matched.json")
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
