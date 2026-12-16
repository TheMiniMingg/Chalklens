import AppKit
import ScreenCaptureKit
import VideoToolbox

// Top-left normalized coordinates match Vision's converted text rectangles.
struct LiveCard: Codable {
    let name, pace, defense, minutes: String
    let era: Int
    let pid: Int?
    let ppg: Double?
}

struct Mark: Codable {
    let card: LiveCard
    var reason: String?
    let left, right, y, height: CGFloat
    var rate: Double?
    let line: Double
    var over, n: Int
}

// Apply only after the stream token is verified. Never reuse a prior
// position or score. A scrolling board cannot change its own target.
struct LiveBoard {
    private var round: Int?
    private var line: Double?
    private var hints=[String:LiveCard]()
    private(set) var warning: String?

    mutating func accept(_ marks:[Mark], boxes:[[String:Any]]) -> [Mark] {
        if Reader.hint(for:boxes).hasPrefix("Results") {
            self=LiveBoard()
            return []
        }
        // Only a positively identified round can carry state across frames.
        // A missing header still permits independent scoring of the visible cards.
        switch Reader.round(in:boxes) {
        case .known(let number):
            if round != number {self=LiveBoard()}
            round=number
        case .missing:
            self=LiveBoard()
        case .ambiguous:
            self=LiveBoard()
            warning="Conflicting round labels"
            return []
        }
        warning=nil
        guard let target=marks.first?.line else {return []}
        guard (line == nil || line == target), marks.allSatisfy({$0.line == target}) else {
            warning="Line changed · verify or reset"
            return []
        }
        var visible=[Mark]()
        for var mark in marks {
            let c=mark.card
            guard let pid=c.pid else {visible.append(mark);continue}
            let key="\(pid)/\(c.era)"
            if let old=hints[key] {
                if c.pace != old.pace || c.defense != old.defense || c.minutes != old.minutes {
                    mark.rate=nil
                    mark.over=0
                    mark.n=0
                    mark.reason="Check hints"
                }
            } else {
                guard hints.count<10 else {warning="Extra card · verify or reset";continue}
                line=target
                hints[key]=c
            }
            visible.append(mark)
        }
        return visible
    }
}

final class BadgeView: NSView {
    override var isFlipped: Bool { true }
    var marks: [Mark] = [] { didSet { needsDisplay = true } }
    var hint:String? { didSet {needsDisplay=true} }
    override func draw(_ dirtyRect: NSRect) {
        super.draw(dirtyRect)
        if let hint, marks.isEmpty {
            let style:[NSAttributedString.Key:Any]=[
                .foregroundColor:NSColor(srgbRed:0.75,green:1,blue:0.57,alpha:1),
                .font:NSFont.systemFont(ofSize:11,weight:.medium)]
            let size=(hint as NSString).size(withAttributes:style)
            let rect=NSRect(x:(bounds.width-size.width-18)/2,y:4,width:size.width+18,height:21).integral
            if bounds.contains(rect) {
                NSColor(srgbRed:0.057,green:0.106,blue:0.088,alpha:0.96).setFill()
                NSBezierPath(roundedRect:rect,xRadius:10,yRadius:10).fill()
                (hint as NSString).draw(at:NSPoint(x:rect.minX+9,y:rect.midY-size.height/2),withAttributes:style)
            }
        }
        for mark in marks {
            let edge = mark.n>0 && (mark.over==mark.n || mark.over==0)
            let color = mark.rate == nil ? NSColor.lightGray :
                (mark.n < 10 || edge ? NSColor.systemOrange : NSColor(srgbRed: 0.75, green: 1, blue: 0.57, alpha: 1))
            let fallback=["0 matches":"0 games","History unavailable":"No log","No games":"No data","Check hints":"Hints?"]
            let fraction="\(mark.over)/\(mark.n)"
            let text = mark.rate.map { edge ? fraction : String(format: "≈%.1f%%", 100 * $0) }
                ?? fallback[mark.reason ?? ""] ?? "Name?"
            let space = (mark.right - mark.left) * bounds.width
            guard space >= 32 else { continue }
            var size = min(18, max(10, mark.height * bounds.height * 1.08))
            var style: [NSAttributedString.Key:Any] = [.foregroundColor:color]
            var extent = CGSize.zero
            repeat {
                style[.font] = NSFont.monospacedDigitSystemFont(ofSize:size, weight:.bold)
                extent = (text as NSString).size(withAttributes:style)
                size -= 0.5
            } while extent.width+9 > space && size>=9
            guard extent.width+6 <= space else { continue }
            let count = (edge ? "history" : fraction) as NSString
            let labelStyle: [NSAttributedString.Key: Any] = [
                .foregroundColor: NSColor.white, .font: NSFont.monospacedDigitSystemFont(ofSize:9,weight:.medium)]
            let countSize = count.size(withAttributes:labelStyle)
            let showCount = mark.n > 0 && countSize.width+6 <= space
            let w = min(space,ceil(max(extent.width,showCount ? countSize.width : 0))+11)
            let h = ceil(extent.height)+3 + (showCount ? ceil(countSize.height) : 0)
            let rect = NSRect(x:(mark.right*bounds.width-w).rounded(),y:(mark.y*bounds.height-h/2).rounded(),
                              width:w,height:h)
            guard bounds.contains(rect) else { continue }
            let bubble = NSBezierPath(roundedRect:rect,xRadius:min(8,h/2),yRadius:min(8,h/2))
            NSColor(srgbRed:0.057,green:0.106,blue:0.088,alpha:0.98).setFill()
            bubble.fill()
            color.withAlphaComponent(0.68).setStroke()
            bubble.lineWidth=0.8
            bubble.stroke()
            (text as NSString).draw(at:NSPoint(x:rect.midX-extent.width/2,y:rect.minY+1),withAttributes:style)
            if showCount {
                count.draw(at:NSPoint(x:rect.midX-countSize.width/2,y:rect.maxY-countSize.height-1),withAttributes:labelStyle)
            }
        }
    }
}

// The stream supplies pixels from one application window, with no audio.
private final class Frames: NSObject, SCStreamOutput, SCStreamDelegate {
    let queue = DispatchQueue(label:"design.minime.chalklens.video",qos:.userInitiated)
    private var previous = [UInt8]()
    private var previousSize = CGSize.zero

    // Compare against the last frame submitted for OCR, not the frame just
    // before this one. On this dark board, text and digits are bright. Ignore
    // dark pulses and tiny surface noise but catch even a single changed digit.
    private static func sameBoard(_ pixels:[UInt8], _ reference:[UInt8]) -> Bool {
        guard pixels.count == reference.count else {return false}
        if pixels == reference {return true}
        var differences=0
        for i in pixels.indices {
            let a=pixels[i], b=reference[i]
            if max(a,b)>=90 && abs(Int(a)-Int(b))>=16 {
                differences+=1
                if differences>=3 {return false}
            }
        }
        return true
    }
    // A newer frame can reach the stream queue while the main thread is
    // scoring the previous one. Invalidate its token before copying pixels.
    private let lock=NSLock()
    private var serial=0
    var stamp: Int { lock.withLock { serial } }
    private func advance() -> Int { lock.withLock { serial+=1; return serial } }
    private let deliver: (CGImage?, Int) -> Void
    private let ended: (Error) -> Void

    init(deliver:@escaping (CGImage?, Int) -> Void, ended:@escaping (Error) -> Void) {
        self.deliver=deliver
        self.ended=ended
    }

    func stream(_ stream:SCStream, didStopWithError error:Error) { ended(error) }

    func stream(_ stream:SCStream, didOutputSampleBuffer buffer:CMSampleBuffer, of type:SCStreamOutputType) {
        guard type == .screen, buffer.isValid,
              let frames=CMSampleBufferGetSampleAttachmentsArray(buffer,createIfNecessary:false) as? [[SCStreamFrameInfo:Any]],
              let raw=frames.first?[.status] as? Int, let status=SCFrameStatus(rawValue:raw) else {return}
        if status == .idle {return}
        // A stationary board may only send a .started frame followed by idle.
        guard status == .complete || status == .started, let pixels=buffer.imageBuffer else {
            previous=[]; deliver(nil,advance()); return
        }
        var image: CGImage?
        guard VTCreateCGImageFromCVPixelBuffer(pixels,options:nil,imageOut:&image)==noErr, let image else {
            previous=[]; deliver(nil,advance()); return
        }
        // Ignore the countdown in the top-right corner. A card, line or scroll
        // change invalidates the old badges before starting another OCR pass.
        let w=216,h=360
        var thumb=[UInt8](repeating:0,count:w*h)
        thumb.withUnsafeMutableBytes { bytes in
            let ctx=CGContext(data:bytes.baseAddress,width:w,height:h,bitsPerComponent:8,bytesPerRow:w,
                              space:CGColorSpaceCreateDeviceGray(),bitmapInfo:0)
            ctx?.interpolationQuality = .low
            ctx?.draw(image,in:CGRect(x:0,y:0,width:w,height:h))
            ctx?.setFillColor(gray:0,alpha:1)
            ctx?.fill(CGRect(x:150,y:294,width:66,height:66))
        }
        let size=CGSize(width:image.width,height:image.height)
        if size==previousSize && Self.sameBoard(thumb,previous) {return}
        let token=advance()
        // A captured CGImage may still reference a reusable stream surface.
        // Detach changed frames before passing them to the slower Vision queue.
        guard let context=CGContext(data:nil,width:image.width,height:image.height,
                                    bitsPerComponent:8,bytesPerRow:0,space:CGColorSpaceCreateDeviceRGB(),
                                    bitmapInfo:CGImageAlphaInfo.premultipliedLast.rawValue) else {
            previous=[]; deliver(nil,advance()); return
        }
        context.draw(image,in:CGRect(x:0,y:0,width:image.width,height:image.height))
        guard let copy=context.makeImage() else {previous=[];deliver(nil,advance());return}
        previous=thumb
        previousSize=size
        deliver(copy,token)
    }
}

@MainActor
final class Overlay {
    typealias Read = ([[String:Any]]) async throws -> [Mark]
    let panel = NSPanel(contentRect:.zero,styleMask:[.borderless,.nonactivatingPanel],
                        backing:.buffered,defer:false)
    private let view=BadgeView()
    private var stream: SCStream?
    private var frames: Frames?
    private var timer: Timer?
    private var watcher: Task<Void,Never>?
    private var activity: NSObjectProtocol?
    private var initialRead: Task<Void,Never>?
    private var snapshot: (() async throws -> CGImage)?
    private var timeout: Task<Void,Never>?
    private var connection=UUID()
    private var revision=0
    private var submitted=0
    private var worker: Task<Void,Never>?
    private var latest: CGImage?
    private var stopped=false
    private var board=LiveBoard()
    #if STREAM_CHECK
    private(set) var diagnostic="waiting" {
        didSet {Check.note(diagnostic)}
    }
    #endif
    // Publish only frames that survived the revision/connection checks.
    var accepted: (([Mark], [[String:Any]]) -> Void)?
    private let report: (String,Bool) -> Void
    private let analyze: Read
    private let isForeground: (pid_t) -> Bool
    private let exit: (String?) -> Void
    private var isPickedWindow=false
    private var targetID:CGWindowID?
    private var owner:pid_t?
    private var demo: NSWindow?
    typealias PreviewPage = (image:NSImage, boxes:[[String:Any]])
    private var pages=[PreviewPage]()
    private var page=0
    private let sample=NSImageView()
    private let pageLabel=NSTextField(labelWithString:"")
    private var pageButtons=[NSButton]()
    private var item: NSStatusItem?

    init(isForeground:@escaping (pid_t) -> Bool = { NSWorkspace.shared.frontmostApplication?.processIdentifier == $0 },
         status:@escaping (String,Bool) -> Void = {_,_ in},
         analyze:@escaping Read, exit:@escaping (String?) -> Void) {
        self.report=status
        self.isForeground=isForeground
        self.analyze=analyze
        self.exit=exit
        panel.contentView=view
        panel.level = .floating
        panel.isOpaque=false
        panel.backgroundColor = .clear
        panel.hasShadow=false
        panel.ignoresMouseEvents=true
        panel.hidesOnDeactivate=false
        panel.collectionBehavior=[.canJoinAllSpaces,.fullScreenAuxiliary,.ignoresCycle]
        panel.isReleasedWhenClosed=false
        let item=NSStatusBar.system.statusItem(withLength:NSStatusItem.variableLength)
        item.button?.title="◼ Lens"
        item.button?.toolTip="Click to stop historical rates"
        item.button?.target=self
        item.button?.action = #selector(done)
        self.item=item
    }
    @objc private func done() { exit(nil) }

    // Re-discover the window only while disconnected. While attached the
    // position timer consults just that window's ID.
    func follow(_ locate:@escaping () async throws -> SCWindow?) {
        guard watcher==nil && !stopped else {return}
        waiting()
        watcher=Task { [weak self] in
            var failures=0
            while !Task.isCancelled {
                guard let self,!self.stopped else {return}
                if self.stream == nil {
                    do {
                        self.watch("Window search timed out. Try again or select a window manually.")
                        let window=try await locate()
                        self.clearTimeout()
                        guard !self.stopped && !Task.isCancelled else {return}
                        if let window {try await self.start(window)}
                        failures=0
                    } catch {
                        guard !self.stopped && !Task.isCancelled else {return}
                        if self.handleStop(error) {return}
                        self.disconnect()
                        failures+=1
                        if failures>=4 {
                            self.exit("Could not connect to Chalkboard. Reopen the app and try again.")
                            return
                        }
                    }
                }
                try? await Task.sleep(nanoseconds:1_000_000_000)
            }
        }
    }

    private func waiting() {
        report("Waiting for a visible Chalkboard window.",false)
        item?.button?.title="◼ Lens · Waiting"
        item?.button?.toolTip="Open Chalkboard to connect. Click to stop waiting."
    }

    private func handleStop(_ error:Error) -> Bool {
        // macOS Stop Sharing and permission revocation must end the session.
        let code=(error as? SCStreamError)?.code
        if code == .userStopped {
            exit(nil)
            return true
        }
        if error is ChalkboardWindow.AccessError || code == .userDeclined {
            exit(ChalkboardWindow.accessMessage)
            return true
        }
        return false
    }

    private func endActivity() {
        if let activity {ProcessInfo.processInfo.endActivity(activity)}
        activity=nil
    }

    // An idle window only sends one frame. Time out a pending operation,
    // never an already-read board that happens to be stationary.
    private func watch(_ reason:String, seconds:Int=15) {
        timeout?.cancel()
        timeout=Task { [weak self] in
            try? await Task.sleep(for:.seconds(seconds))
            guard !Task.isCancelled, let self, !self.stopped else {return}
            self.exit(reason)
        }
    }

    private func clearTimeout() {
        timeout?.cancel()
        timeout=nil
    }

    private func disconnect() {
        clearTimeout()
        if isPickedWindow {
            exit("Chalkboard sharing ended. Show the overlay again to reconnect.")
            return
        }
        endActivity()
        connection=UUID()
        initialRead?.cancel()
        initialRead=nil
        snapshot=nil
        timer?.invalidate()
        timer=nil
        targetID=nil
        owner=nil
        if let stream {Task {try? await stream.stopCapture()}}
        stream=nil
        frames=nil
        board=LiveBoard()
        changed(nil)
        accepted?([],[])
        waiting()
    }

    @available(macOS 15.2, *)
    func followSelected(_ choice: ChalkboardPicker.Selection) async {
        guard !stopped, watcher == nil, stream == nil else {return}
        isPickedWindow=true
        do {
            try await start(choice.filter, id:choice.id, pid:choice.pid, frame:choice.bounds)
        } catch {
            if !stopped && !handleStop(error) {exit("Could not start the shared window. " + error.localizedDescription)}
        }
    }

    private func start(_ window:SCWindow) async throws {
        try await start(SCContentFilter(desktopIndependentWindow:window), id:window.windowID,
                        pid:window.owningApplication?.processID, frame:window.frame)
    }

    private func start(_ filter:SCContentFilter, id:CGWindowID, pid:pid_t?, frame:CGRect) async throws {
        let current=UUID()
        connection=current
        targetID=id
        owner=pid
        watch("Chalkboard sent no readable frames. Bring it to the front and reconnect.")
        report("Found Chalkboard. Waiting for the first frame…",false)
        item?.button?.title="◼ Lens · Connecting"
        item?.button?.toolTip="Click to stop historical rates"
        let cfg=SCStreamConfiguration()
        let scale=min(3,max(2,CGFloat(filter.pointPixelScale)))
        cfg.width=max(2,Int(frame.width*scale))
        cfg.height=max(2,Int(frame.height*scale))
        cfg.preservesAspectRatio=false
        cfg.scalesToFit=true
        cfg.showsCursor=false
        cfg.ignoreShadowsSingleWindow=true
        cfg.ignoreGlobalClipSingleWindow=true
        cfg.capturesAudio=false
        cfg.pixelFormat=kCVPixelFormatType_32BGRA
        cfg.minimumFrameInterval=CMTime(value:1,timescale:24)
        cfg.queueDepth=4
        submitted=0
        let sink=Frames(deliver:{ [weak self] image,token in
            DispatchQueue.main.async {
                guard let self,self.connection==current else {return}
                self.submitted=token
                self.changed(image)
            }
        },ended:{ [weak self] error in
            Task { @MainActor in
                guard let self,!self.stopped,self.connection==current else {return}
                if !self.handleStop(error) {self.disconnect()}
            }
        })
        self.frames=sink
        let stream=SCStream(filter:filter,configuration:cfg,delegate:sink)
        self.stream=stream
        try stream.addStreamOutput(sink,type:.screen,sampleHandlerQueue:sink.queue)
        try await stream.startCapture()
        guard !stopped,connection==current else {try? await stream.stopCapture();return}
        // Lens has no visible key window while the target is in front.
        // Keep the OCR loop responsive without preventing Mac sleep.
        activity=ProcessInfo.processInfo.beginActivity(options:.userInitiatedAllowingIdleSystemSleep,
                                                       reason:"Show player estimates while Chalkboard is visible")
        track()
        // Some windows are already idle when the stream starts. Seed just
        // that window once, and discard the result if newer pixels arrived.
        snapshot={try await SCScreenshotManager.captureImage(contentFilter:filter,configuration:cfg)}
        guard current==connection,worker==nil,view.marks.isEmpty else {return}
        readIfIdle(after:650_000_000)
    }

    private func readIfIdle(after delay:UInt64) {
        guard let snapshot else {return}
        initialRead?.cancel()
        let first=revision,current=connection,token=submitted
        initialRead=Task { [weak self] in
            try? await Task.sleep(nanoseconds:delay)
            guard let self,!Task.isCancelled,current==self.connection,self.revision==first else {return}
            let seed=try? await snapshot()
            guard !Task.isCancelled,current==self.connection,self.revision==first,
                  self.frames?.stamp==token,let seed else {return}
            self.changed(seed)
        }
    }

    // The bundled samples have known labels. Live frames always use Vision.
    func preview(_ images:[PreviewPage]) {
        guard let image=images.first?.image else {return}
        pages=images
        let size=NSSize(width:380,height:380*image.size.height/image.size.width)
        let bounds=NSRect(x:0,y:0,width:size.width,height:size.height+44)
        let win=NSWindow(contentRect:bounds,styleMask:[.titled,.closable],
                         backing:.buffered,defer:false)
        win.appearance=NSAppearance(named:.darkAqua)
        win.isReleasedWhenClosed=false
        let host=NSView(frame:bounds)
        sample.frame=NSRect(origin:NSPoint(x:0,y:44),size:size)
        sample.imageScaling = .scaleAxesIndependently
        host.addSubview(sample)
        panel.contentView=nil
        view.frame=sample.frame
        host.addSubview(view)
        pageLabel.frame=NSRect(x:115,y:13,width:150,height:18)
        pageLabel.alignment = .center
        pageLabel.textColor = .secondaryLabelColor
        host.addSubview(pageLabel)
        for step in [-1,1] {
            let button=NSButton(title:step<0 ? "Previous" : "Next",target:self,action:#selector(turnPage(_:)))
            button.frame=NSRect(x:step<0 ? 10 : size.width-110,y:6,width:100,height:32)
            button.tag=step
            button.keyEquivalent=step<0 ? "\u{f702}" : "\u{f703}"
            button.keyEquivalentModifierMask=[]
            host.addSubview(button)
            pageButtons.append(button)
        }
        win.contentView=host
        win.center()
        win.makeKeyAndOrderFront(nil)
        demo=win
        track()
        showPage(0)
    }

    func bringPreviewForward() {demo?.makeKeyAndOrderFront(nil)}

    @objc private func turnPage(_ button:NSButton) {showPage(page+button.tag)}

    private func showPage(_ index:Int) {
        guard !stopped, pages.indices.contains(index) else {return}
        page=index
        let image=pages[index].image
        demo?.title="Chalk Lens · Reading sample…"
        sample.image=image
        pageLabel.stringValue="Sample \(index+1) of \(pages.count)"
        for button in pageButtons {button.isEnabled=pages.indices.contains(index+button.tag)}
        changed(image.cgImage(forProposedRect:nil,context:nil,hints:nil))
    }

    private func track() {
        timer=Timer.scheduledTimer(withTimeInterval:0.10,repeats:true){[weak self] _ in
            Task { @MainActor in self?.position() }
        }
        position()
    }

    private func position() {
        guard !stopped else {return}
        let frame:NSRect
        if let demo {
            guard demo.isVisible else {exit(nil); return}
            return
        } else {
            guard let id=targetID else {return}
            if let frames, submitted != frames.stamp {
                if panel.isVisible {panel.orderOut(nil)}
                return
            }
            guard let top=NSScreen.screens.first?.frame.maxY,
                  let rows=CGWindowListCopyWindowInfo(.optionIncludingWindow,id) as? [[String:Any]],
                  let info=rows.first, let rect=info[kCGWindowBounds as String] as? NSDictionary,
                  let r=CGRect(dictionaryRepresentation:rect) else {disconnect();return}
            let pid=(info[kCGWindowOwnerPID as String] as? NSNumber)?.int32Value ?? owner
            if let owner,pid != owner {disconnect();return}
            // An ordered-out window can survive after the app opens a
            // replacement. Release it so the new window can be found.
            if isPickedWindow && info[kCGWindowIsOnscreen as String] as? Bool != true {
                panel.orderOut(nil)
                return
            }
            guard let pid, pid>0, info[kCGWindowIsOnscreen as String] as? Bool == true else {
                disconnect()
                return
            }
            guard isForeground(pid) else {
                if panel.isVisible {panel.orderOut(nil)}
                return
            }
            frame=NSRect(x:r.minX,y:top-r.maxY,width:r.width,height:r.height)
        }
        guard !view.marks.isEmpty || view.hint != nil else {if panel.isVisible {panel.orderOut(nil)};return}
        if frame != panel.frame {panel.setFrame(frame,display:true)}
        if !panel.isVisible {
            view.displayIfNeeded()
            panel.orderFrontRegardless()
        }
    }

    private func changed(_ image:CGImage?) {
        guard !stopped else {return}
        revision+=1
        latest=image
        #if STREAM_CHECK
        diagnostic="frame \(revision) · \(image?.width ?? 0) px"
        #endif
        // Never leave percentages over a changed board. A non-numeric
        // status can stay visible while the next frame is being processed.
        view.marks=[]
        view.hint=nil
        if panel.isVisible && view.hint == nil {panel.orderOut(nil)}
        if demo == nil && targetID != nil && view.hint == nil {
            if image == nil {
                item?.button?.title="◼ Lens · Paused"
                report("Waiting for a readable frame from Chalkboard.",false)
            } else {
                item?.button?.title="◼ Lens · Reading"
                report("Connected · Reading Chalkboard…",false)
            }
        }
        if image == nil, targetID != nil, timeout == nil {
            watch("Chalkboard stopped sending readable frames. Bring it to the front and reconnect.")
        }
        if worker != nil || image == nil {return}
        worker=Task { [weak self] in
            guard let self else {return}
            defer {self.worker=nil}
            while !self.stopped, self.latest != nil {
                // Sample the newest frame after the delay. Restarting a
                // debounce on every update starved Vision on animated screens.
                try? await Task.sleep(nanoseconds:75_000_000)
                if self.demo == nil && Reader.preparing && !self.stopped {
                    self.watch("Text recognition did not start. Use Open board for manual entry.",seconds:180)
                    self.showHint("Starting text recognition…")
                    self.position()
                    let original=self.connection
                    await Reader.waitForWarmup()
                    guard !self.stopped else {return}
                    guard self.connection==original else {continue}
                    self.clearTimeout()
                    if self.latest==nil {
                        self.watch("No readable frame. Bring Chalkboard to the front and reconnect.")
                    }
                }
                guard !self.stopped, let frame=self.latest else {continue}
                let key=self.revision, link=self.connection, token=self.submitted
                self.latest=nil
                do {
                    #if STREAM_CHECK
                    self.diagnostic="reading frame \(key)"
                    #endif
                    self.watch("Reading the cards timed out. Try again or open a screenshot in Open board.")
                    let boxes:[[String:Any]]
                    if self.demo != nil {
                        boxes=self.pages[self.page].boxes
                    } else {
                        boxes=try await Reader.read(frame)
                    }
                    #if STREAM_CHECK
                    self.diagnostic="read \(boxes.count) boxes on frame \(key)"
                    #endif
                    guard !self.stopped,link==self.connection else {continue}
                    self.demo?.title="Chalk Lens · Calculating…"
                    if let frames=self.frames, token != frames.stamp {continue}
                    var marks=try await self.analyze(boxes)
                    var acceptedBoxes=boxes
                    // A static board may never send a second frame. Re-read
                    // the SAME pixels once at a larger scale if Vision missed
                    // the line or hints. No new capture or permission request.
                    if self.demo == nil, marks.isEmpty, key==self.revision,
                       Reader.hint(for:boxes)=="Show names, years and all hints",
                       let enlarged=await Reader.magnifiedRead(frame),key==self.revision,
                       !self.stopped, link==self.connection {
                        marks=try await self.analyze(enlarged)
                        acceptedBoxes=enlarged
                    }
                    guard !self.stopped,link==self.connection else {continue}
                    self.clearTimeout()
                    if self.latest == nil && key != self.revision && self.targetID != nil && self.view.hint == nil {
                        self.watch("Chalkboard stopped sending readable frames. Bring it to the front and reconnect.")
                    }
                    // If another substantially different frame arrived during
                    // recognition, only a status is safe. Never reuse scores.
                    if key != self.revision {
                        guard self.demo == nil, self.latest != nil else {continue}
                        let hint=marks.isEmpty ? (boxes.isEmpty ? "No text detected" : "Waiting for line and cards")
                                              : "Waiting for steady cards"
                        self.showHint(hint)
                        self.position()
                        continue
                    }
                    guard self.frames == nil || self.frames?.stamp == token else {continue}
                    if self.demo == nil {marks=self.board.accept(marks,boxes:acceptedBoxes)}
                    self.view.hint=nil
                    self.view.marks=marks
                    if self.demo == nil {
                        self.accepted?(marks,acceptedBoxes)
                        let count=marks.compactMap { $0.rate }.count
                        if marks.isEmpty {
                            self.showHint(self.board.warning ?? Reader.hint(for:acceptedBoxes))
                        } else {
                            let line = String(format:"%g",marks[0].line)
                            let state=count==0 ? "Connected · Check the cards below" :
                                "Connected · " + String(count) + (count==1 ? " rate" : " rates") + " over " + line
                            self.report(self.board.warning.map{"Connected · " + $0} ?? state,count>0)
                            self.item?.button?.title = count > 0 ? "◼ Lens · >" + line : "◼ Lens · Connected"
                            self.panel.title = "Chalk Lens · " + state
                        }
                    }
                    self.demo?.title=marks.isEmpty ? "Chalk Lens · No complete sample cards" : "Chalk Lens · Sample"
                    self.item?.button?.toolTip=marks.isEmpty ? "No complete cards and line visible. Click to stop." : "Click to stop historical rates"
                    self.position()
                } catch {
                    if key==self.revision && !self.stopped {
                        self.exit("Could not read the image. " + error.localizedDescription)
                    }
                }
            }
        }
    }
    private func showHint(_ hint:String) {
        let label="Lens · " + hint
        if view.hint != label {view.hint=label}
        let state="Connected · " + hint
        report(state,false)
        item?.button?.title="◼ Lens · Connected"
        panel.title="Chalk Lens · " + state
    }

    func resetBoard() {
        board=LiveBoard()
        // Invalidate any in-flight read along with the old badges.
        revision+=1
        latest=nil
        view.marks=[]
        showHint("Scroll to read the board")
        position()
        readIfIdle(after:100_000_000)
    }

    func stop() {
        guard !stopped else {return}
        stopped=true
        clearTimeout()
        endActivity()
        initialRead?.cancel()
        initialRead=nil
        snapshot=nil
        watcher?.cancel()
        watcher=nil
        connection=UUID()
        revision+=1
        latest=nil
        view.marks=[]
        view.hint=nil
        timer?.invalidate()
        worker?.cancel()
        if let stream {Task {try? await stream.stopCapture()}}
        stream=nil;frames=nil
        if let item {NSStatusBar.system.removeStatusItem(item)}
        item=nil
        demo?.close()
        panel.orderOut(nil)
    }
}
