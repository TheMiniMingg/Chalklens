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
    var estimate: Double? = nil
    var small: Bool? = nil
    var validReading:Bool {
        guard n>=0, n<=9_007_199_254_740_991, over>=0, over<=n else {return false}
        if let estimate, n<3 || !estimate.isFinite || !(0...1).contains(estimate) {return false}
        if n==0 {return rate==nil}
        return reason==nil && rate==Double(over)/Double(n)
    }
    var displayedH:Int? {
        guard validReading,let rate else {return nil}
        // Match WebKit (100*rate).toFixed(1), including half-tenths.
        // Fused subtraction preserves the side of the decimal midpoint.
        let percent=100*rate, lower=Int(percent*10)
        return lower + ((-Double(lower)-0.5).addingProduct(10,percent) >= 0 ? 1 : 0)
    }
    var identity:String? {card.pid.map {"\($0)/\(card.era)"}}

}

// Apply only after the stream token is verified. Never reuse a prior
// position or score. A scrolling board cannot change its own target.
struct LiveBoard {
    private var round: Int?
    private var line: Double?
    private var hints=[String:LiveCard]()
    private var scores=[String:Int]()
    var bestH:Int? {scores.values.max()}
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
        guard let target=marks.first?.line else {scores.removeAll();return []}
        guard (line == nil || line == target), marks.allSatisfy({$0.line == target}) else {
            scores.removeAll()
            warning="Line changed · verify or reset"
            return []
        }
        var visible=[Mark]()
        let duplicate=Set(Dictionary(grouping:marks.compactMap(\.identity),by:{$0}).filter{$0.value.count>1}.keys)
        for var mark in marks {
            let c=mark.card
            guard let pid=c.pid else {visible.append(mark);continue}
            let key="\(pid)/\(c.era)"
            if let old=hints[key] {
                if c.pace != old.pace || c.defense != old.defense || c.minutes != old.minutes {
                    mark.rate=nil
                    mark.estimate=nil
                    mark.over=0
                    mark.n=0
                    mark.reason="Check hints"
                }
            } else {
                guard hints.count<10 else {warning="Extra card · verify or reset";continue}
                line=target
                hints[key]=c
            }
            if duplicate.contains(key) {
                mark.n=0;mark.over=0;mark.rate=nil;mark.estimate=nil;mark.reason="Check hints"
            }
            scores[key]=mark.displayedH
            visible.append(mark)
        }
        return visible
    }
}

// Lay out a complete labeled history before drawing any number. The width
// between OCR anchors can be much smaller than the width of the card.
@MainActor
struct BadgeLayout {
    let lines: [NSAttributedString]
    let stacked: Bool
    let width, height: CGFloat

    static func make(_ mark: Mark, space: CGFloat, size: CGFloat, color: NSColor) -> BadgeLayout? {
        guard space >= 32 else {return nil}
        func text(_ value:String, _ pt:CGFloat, _ ink:NSColor) -> NSAttributedString {
            NSAttributedString(string:value, attributes:[.foregroundColor:ink,
                .font:NSFont.monospacedDigitSystemFont(ofSize:pt, weight:.bold)])
        }
        func fit(_ value:String, _ caption:String? = nil) -> BadgeLayout? {
            let detail=caption.map {text($0,9,.white)}
            if let detail, ceil(detail.size().width)+6 > space {return nil}
            for pt in Array(stride(from:size, through:9, by:-0.5)) + [CGFloat(9)] {
                let main=text(value,pt,color)
                let lines=[main,detail].compactMap {$0}
                let w=ceil(lines.map {$0.size().width}.max()!)
                let h=lines.reduce(CGFloat(3)) {$0+ceil($1.size().height)}
                if w+6<=space {
                    return BadgeLayout(lines:lines,stacked:false,width:min(space,w+10),height:h)
                }
            }
            return nil
        }
        guard mark.validReading else {return fit("Invalid") ?? fit("—")}
        guard mark.rate != nil, mark.n > 0, (0...mark.n).contains(mark.over) else {
            let fallback=["0 matches":"0 games","History unavailable":"No log","No games":"No data","Check hints":"Hints?"]
            return fit(fallback[mark.reason ?? ""] ?? "Name?") ?? fit("—")
        }
        let fraction="\(mark.over)/\(mark.n)"
        if mark.over>0 && mark.over<mark.n, let value=mark.displayedH,
           let full=fit(String(value/10)+"."+String(value%10)+"%","H "+fraction) {return full}
        if let counted=fit(fraction,"History") ?? fit(fraction,"Hist.") {return counted}
        // Use a labeled vertical fraction when even a compact slash would clip.
        let tag=text("H",9,.white)
        func digit(_ value:Int) -> NSAttributedString {
            NSAttributedString(string:String(value), attributes:[.foregroundColor:color,
                .font:NSFont.monospacedDigitSystemFont(ofSize:9, weight:.medium)])
        }
        let top=digit(mark.over), bottom=digit(mark.n)
        let w=ceil(tag.size().width)+2+ceil(max(top.size().width,bottom.size().width))
        guard w+4<=space else {return nil}
        return BadgeLayout(lines:[tag,top,bottom],stacked:true,width:min(space,w+8),
                           height:ceil(top.size().height)+ceil(bottom.size().height)+6)
    }

    func draw(in rect:NSRect) {
        func drawCentered(_ line:NSAttributedString,_ x:CGFloat,_ y:CGFloat) {
            line.draw(at:NSPoint(x:x-line.size().width/2,y:y))
        }
        if stacked {
            let tag=lines[0], top=lines[1], bottom=lines[2]
            let w=ceil(max(top.size().width,bottom.size().width))
            let x=rect.midX+(ceil(tag.size().width)+2)/2
            drawCentered(tag,rect.midX-(w+2)/2,rect.midY-tag.size().height/2)
            drawCentered(top,x,rect.midY-ceil(top.size().height)-1)
            drawCentered(bottom,x,rect.midY+1)
            NSColor.white.setFill()
            NSRect(x:x-w/2,y:rect.midY,width:w,height:1).fill()
        } else {
            var y=rect.minY+1
            for line in lines {
                drawCentered(line,rect.midX,y)
                y+=ceil(line.size().height)
            }
        }
    }
}

final class BadgeView: NSView {
    override var isFlipped: Bool { true }
    var bestH:Int?
    var emphasize=true { didSet {needsDisplay=true} }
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
            let space = mark.right*bounds.width - mark.left*bounds.width
            let size = min(18, max(10, mark.height * bounds.height * 1.08))
            guard let layout=BadgeLayout.make(mark,space:space,size:size,color:color) else {continue}
            let h=layout.height, w=layout.width
            let rect = NSRect(x:mark.right*bounds.width-w,y:(mark.y*bounds.height-h/2).rounded(),
                              width:w,height:h)
            guard bounds.contains(rect) else {continue}
            let bubble = NSBezierPath(roundedRect:rect,xRadius:min(8,h/2),yRadius:min(8,h/2))
            NSColor(srgbRed:0.057,green:0.106,blue:0.088,alpha:0.98).setFill()
            bubble.fill()
            color.withAlphaComponent(0.68).setStroke()
            bubble.lineWidth=0.8
            if emphasize,let bestH,let h=mark.displayedH, bestH-h<=50, h<=bestH {
                (h==bestH ? NSColor.systemYellow : NSColor.systemTeal).setStroke()
                bubble.lineWidth=2.5
            }
            bubble.stroke()
            layout.draw(in:rect)
        }
    }
}

// One accepted set of marks can expose one set of results in WebKit.
// An animated menu, a failed read or more motion before the next result
// must not restart the shield or supersede its pending acknowledgement.
struct LivePresentation {
    private(set) var generation = 0
    private(set) var exposed = false
    mutating func publish(hasMarks:Bool) {
        if hasMarks {exposed=true}
    }
    mutating func invalidate() -> Int? {
        guard exposed else {return nil}
        exposed=false
        generation+=1
        return generation
    }
    mutating func stop() {exposed=false}
}

// Opt-in local QA only. Fixed event categories, never pixels, OCR strings,
// identities or evaluations. No files. Keep I/O off the capture and main queues.
final class LiveTrace {
    static let active:LiveTrace? = CommandLine.arguments.contains("--lens-live-trace") ? LiveTrace():nil
    private let lock=NSLock()
    private let writer=DispatchQueue(label:"design.minime.chalklens.trace")
    private var remaining=180
    func note(_ tag:String) {
        lock.withLock {
            guard remaining>0 else {return}
            remaining-=1
            let line="Lens \(DispatchTime.now().uptimeNanoseconds/1_000_000)ms \(tag)\n"
            writer.async {try? FileHandle.standardError.write(contentsOf:Data(line.utf8))}
        }
    }
}

// The stream supplies pixels from one application window, with no audio.
private final class Frames: NSObject, SCStreamOutput, SCStreamDelegate {
    let queue = DispatchQueue(label:"design.minime.chalklens.video",qos:.userInitiated)
    private var previous = [UInt8]()
    private var previousSize = CGSize.zero
    // A pixel buffer proves stream activity only. Never infer that the
    // upstream board is current, or renew from a timer or an idle status.
    static let maxGap:Duration = .seconds(15)
    private var previousPixel:ContinuousClock.Instant?
    private let received:(ContinuousClock.Instant)->Void

    // Compare against the last frame submitted for OCR, not the frame just
    // before this one. On this dark board, text and digits are bright. Ignore
    // dark pulses and tiny surface noise but catch even a single changed digit.
    private static let width=216, height=360
    // Suppress redraw only in one OCR-confirmed top-right clock. The
    // previously masked corner also contained instructions and prices.
    private var clock:CGRect?
    func setClock(_ boxes:[[String:Any]],token:Int) {
        let timer=Reader.clock(in:boxes).map { match in
            let box=match.rect
            return CGRect(x:box.minX*CGFloat(Self.width),y:box.minY*CGFloat(Self.height),
                          width:box.width*CGFloat(Self.width),height:box.height*CGFloat(Self.height))
                .insetBy(dx:-2,dy:-2)
        }
        lock.withLock {if token==serial {clock=timer}}
    }
    private static func sameBoard(_ pixels:[UInt8], _ reference:[UInt8],clock:CGRect?) -> Bool {
        guard pixels.count == reference.count else {return false}
        if pixels == reference {return true}
        var differences=0
        for i in pixels.indices {
            let a=pixels[i], b=reference[i]
            if max(a,b)>=90 && abs(Int(a)-Int(b))>=16 {
                if let clock,clock.contains(CGPoint(x:i%width,y:i/width)) {continue}
                differences+=1
                if differences>=3 {return false}
            }
        }
        return true
    }
    // A newer frame can reach the stream queue while the main thread is
    // scoring the previous one. Invalidate its token before copying pixels.
    private let lock=NSLock()
    #if STABILITY_CHECK
    private var buffers=0
    var observed:Int {lock.withLock { buffers }}
    #endif
    private var serial=0
    var stamp: Int { lock.withLock { serial } }
    private let invalidate:(ContinuousClock.Instant)->Void
    private func advance() -> Int {
        let token=lock.withLock { serial+=1;clock=nil;return serial }
        invalidate(.now)
        return token
    }
    private let deliver: (CGImage?, Int) -> Void
    private let ended: (Error) -> Void

    init(received:@escaping (ContinuousClock.Instant)->Void,
         invalidate:@escaping (ContinuousClock.Instant)->Void,
         deliver:@escaping (CGImage?, Int) -> Void, ended:@escaping (Error) -> Void) {
        self.received=received
        self.invalidate=invalidate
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
        acceptImage(image)
    }

    // Window creation or a transition can produce placeholder surfaces.
    // These are below Vision's minimum size and supply no freshness.
    static func usable(_ image:CGImage) -> Bool {image.width>2 && image.height>2}
    func acceptImage(_ image:CGImage) {
        guard Self.usable(image) else {previous=[];deliver(nil,advance());return}
        let w=Self.width,h=Self.height
        var thumb=[UInt8](repeating:0,count:w*h)
        thumb.withUnsafeMutableBytes { bytes in
            let ctx=CGContext(data:bytes.baseAddress,width:w,height:h,bitsPerComponent:8,bytesPerRow:w,
                              space:CGColorSpaceCreateDeviceGray(),bitmapInfo:0)
            ctx?.interpolationQuality = .low
            ctx?.draw(image,in:CGRect(x:0,y:0,width:w,height:h))

        }
        let size=CGSize(width:image.width,height:image.height)
        #if STABILITY_CHECK
        lock.withLock {buffers+=1}
        #endif
        let now=ContinuousClock.now
        if let previousPixel, now-previousPixel >= Self.maxGap {previous=[]}
        previousPixel=now
        received(now)
        let timer=lock.withLock {clock}
        if size==previousSize && Self.sameBoard(thumb,previous,clock:timer) {
            if let trace=LiveTrace.active,timer != nil,!Self.sameBoard(thumb,previous,clock:nil) {
                trace.note("clock-only suppressed token=\(stamp)")
            }
            return
        }
        let token=advance()
        if let trace=LiveTrace.active {
            let reason=previous.isEmpty ? "start/gap" : (size==previousSize ? "pixels":"resize")
            var bands=[0,0,0,0]
            if previous.count==thumb.count {
                for k in thumb.indices {
                    guard max(thumb[k],previous[k])>=90,abs(Int(thumb[k])-Int(previous[k]))>=16 else {continue}
                    let y=k/w
                    bands[y<65 ? (k%w>=147 ? 0:1):(y<180 ? 2:3)]+=1
                }
            }
            trace.note("change token=\(token) reason=\(reason) clockMask=\(timer != nil) pixelCounts=\(bands)")
        }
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
    #if STABILITY_CHECK
    var frameCounts:(Int,Int) {(frames?.observed ?? 0,frames?.stamp ?? 0)}
    var lastImage:ContinuousClock.Instant? {lastPixel}
    func injectPlaceholder() {
        guard let frames else {return}
        frames.queue.async {
            let ctx=CGContext(data:nil,width:2,height:2,bitsPerComponent:8,bytesPerRow:0,
                space:CGColorSpaceCreateDeviceRGB(),bitmapInfo:CGImageAlphaInfo.premultipliedLast.rawValue)!
            frames.acceptImage(ctx.makeImage()!)
        }
    }
    func suspendDelivery(_ suspend:Bool) throws {
        guard let stream, let frames else {throw CocoaError(.fileNoSuchFile)}
        if suspend {try stream.removeStreamOutput(frames,type:.screen)}
        else {try stream.addStreamOutput(frames,type:.screen,sampleHandlerQueue:frames.queue)}
    }
    #endif
    private var lastPixel:ContinuousClock.Instant?
    private var waitingForCards=false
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
    private var clockRecovery: Task<Void,Never>?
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
    var invalidated:(()->Void)?
    var interrupted:(()->Void)?
    #if STABILITY_CHECK
    private(set) var detected:ContinuousClock.Instant?
    private(set) var clearedAt:ContinuousClock.Instant?
    var badgeCount:Int {view.marks.count}
    #endif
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
                        if let window, ChalkboardWindow.visibleFrame(id:window.windowID,
                            owner:window.owningApplication?.processID) != nil {try await self.start(window)}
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

    // Pending operations have separate deadlines. A healthy stream can
    // deliver unchanged pixels without scheduling another OCR operation.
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
        lastPixel=nil
        targetID=nil
        owner=nil
        if let stream {Task {try? await stream.stopCapture()}}
        stream=nil
        frames=nil
        board=LiveBoard()
        invalidated?()
        changed(nil)
        interrupted?()
        accepted?([],[])
        waiting()
    }

    @available(macOS 15.2, *)
    func followSelected(_ choice: ChalkboardPicker.Selection) async {
        guard !stopped, watcher == nil, stream == nil else {return}
        isPickedWindow=true
        do {
            try await start(choice.filter, id:choice.id, pid:choice.pid)
        } catch {
            if !stopped && !handleStop(error) {exit("Could not start the shared window. " + error.localizedDescription)}
        }
    }

    private func start(_ window:SCWindow) async throws {
        try await start(SCContentFilter(desktopIndependentWindow:window), id:window.windowID,
                        pid:window.owningApplication?.processID)
    }

    private func start(_ filter:SCContentFilter, id:CGWindowID, pid:pid_t?) async throws {
        guard let source=ChalkboardWindow.visibleFrame(id:id,owner:pid) else {disconnect();return}
        let current=UUID()
        connection=current
        targetID=id
        owner=source.pid
        watch("Chalkboard sent no readable frames. Bring it to the front and reconnect.")
        report("Found Chalkboard. Waiting for the first frame…",false)
        item?.button?.title="◼ Lens · Connecting"
        item?.button?.toolTip="Click to stop historical rates"
        let cfg=SCStreamConfiguration()
        let scale=min(3,max(2,CGFloat(filter.pointPixelScale)))
        cfg.width=max(3,Int(source.frame.width*scale))
        cfg.height=max(3,Int(source.frame.height*scale))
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
        waitingForCards=false
        let sink=Frames(received:{ [weak self] instant in
            DispatchQueue.main.async {
                guard let self,!self.stopped,self.connection==current else {return}
                self.expireIfSilent(at:instant)
                self.lastPixel=instant
            }
        },invalidate:{ [weak self] instant in
            // Enqueue before copying a full-resolution image. Never wait
            // for debounce, Vision, scoring, or a change of status text.
            DispatchQueue.main.async {
                guard let self,!self.stopped,self.connection==current else {return}
                self.revision+=1
                self.latest=nil
                self.view.marks=[]
                self.view.hint=nil
                if self.panel.isVisible {self.panel.orderOut(nil)}
                self.invalidated?()
                #if STABILITY_CHECK
                self.detected=instant
                self.clearedAt = .now
                #endif
            }
        },deliver:{ [weak self] image,token in
            DispatchQueue.main.async {
                guard let self,!self.stopped,self.connection==current,self.frames?.stamp==token else {return}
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
        guard !stopped,connection==current else {return}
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
            guard Frames.usable(seed) else {self.changed(nil);return}
            self.lastPixel = .now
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
        let tick=Timer(timeInterval:0.10,repeats:true){[weak self] _ in
            Task { @MainActor in self?.position() }
        }
        timer=tick
        RunLoop.main.add(tick,forMode:.common)
        position()
    }

    // Check on the position timer, before publication, and when a buffer
    // arrives after a gap (including wake). Never carry the old batch into
    // a resumed stream, even if the pixels are identical.
    private func expireIfSilent(at now:ContinuousClock.Instant = .now) {
        guard let lastPixel, now-lastPixel >= Frames.maxGap else {return}
        self.lastPixel=nil
        revision+=1
        latest=nil
        board=LiveBoard()
        view.marks=[]
        view.hint=nil
        panel.orderOut(nil)
        invalidated?()
        interrupted?()
        accepted?([],[])
        waitingForCards=false
        report("Stream stale · no image for 15s · reset or rescan",false)
        item?.button?.title="◼ Lens · Stale"
    }

    private func position() {
        guard !stopped else {return}
        let frame:NSRect
        if let demo {
            guard demo.isVisible else {exit(nil); return}
            return
        } else {
            guard let id=targetID else {return}
            expireIfSilent()
            // Check source loss even while newer frames queue or a different
            // app has focus. Covering the window alone leaves it connected.
            guard let source=ChalkboardWindow.visibleFrame(id:id,owner:owner) else {disconnect();return}
            if submitted != frames?.stamp || !isForeground(source.pid) {
                if panel.isVisible {panel.orderOut(nil)}
                return
            }
            frame=source.frame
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
        // Hide the badges immediately. Idle status lives in the controls.
        view.marks=[]
        view.hint=nil
        if panel.isVisible {panel.orderOut(nil)}
        if demo == nil && targetID != nil {
            if image == nil {
                waitingForCards=false
                item?.button?.title="◼ Lens · Paused"
                report("Waiting for a readable frame from Chalkboard.",false)
            } else if !waitingForCards {
                waitingForCards=true
                item?.button?.title="◼ Lens · Connected"
                report("Connected · Waiting for cards",false)
            }
        }
        if image == nil, targetID != nil {
            board=LiveBoard()
            interrupted?()
            accepted?([],[])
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
                    if let frames=self.frames {
                        guard token==frames.stamp, key==self.revision else {continue}
                        // Do not wait for the scoring model or on-demand lookup.
                        // Clock-only ticks can otherwise cancel that very lookup.
                        frames.setClock(boxes,token:token)
                    }
                    var marks=try await self.analyze(boxes)
                    let acceptedBoxes:[[String:Any]]
                    // A static board may never send a second frame. Re-read
                    // the SAME pixels once at a larger scale if Vision missed
                    // the line or hints. No new capture or permission request.
                    if self.demo == nil, marks.isEmpty, key==self.revision,
                       Reader.hint(for:boxes)=="Show names, years and all hints",
                       let enlarged=await Reader.magnifiedRead(frame),key==self.revision,
                       !self.stopped, link==self.connection {
                        acceptedBoxes=Reader.retryEvidence(boxes,enlarged)
                        self.frames?.setClock(acceptedBoxes,token:token)
                        marks=try await self.analyze(enlarged)
                    } else {acceptedBoxes=boxes}
                    guard !self.stopped,link==self.connection else {continue}
                    self.clearTimeout()
                    if self.latest == nil && key != self.revision && self.targetID != nil && self.view.hint == nil {
                        self.watch("Chalkboard stopped sending readable frames. Bring it to the front and reconnect.")
                    }
                    // No overlay or message from superseded recognition.
                    guard key==self.revision else {continue}
                    guard self.frames == nil || self.frames?.stamp == token else {continue}
                    self.expireIfSilent()
                    guard key==self.revision else {continue}
                    if self.demo == nil {
                        // The window can move while Vision or scoring runs.
                        guard let id=self.targetID,ChalkboardWindow.visibleFrame(id:id,owner:self.owner) != nil
                            else {self.disconnect();continue}
                        marks=self.board.accept(marks,boxes:acceptedBoxes)
                        if !marks.isEmpty,Reader.clock(in:acceptedBoxes)==nil,
                           let frames=self.frames,self.clockRecovery==nil {
                            // Only a confirmed board can request the small fallback.
                            // Do not delay showing it or queue multiple crop reads.
                            self.clockRecovery=Task { [weak self,weak frames] in
                                defer {self?.clockRecovery=nil}
                                guard let evidence=await Reader.isolatedClock(frame,whole:acceptedBoxes),
                                      let self,!self.stopped,self.connection==link,self.revision==key,
                                      let frames,frames.stamp==token else {return}
                                frames.setClock(evidence,token:token)
                                LiveTrace.active?.note("isolated clock token=\(token)")
                            }
                        }
                    }
                    self.view.hint=nil
                    self.view.bestH=self.demo == nil ? self.board.bestH : marks.compactMap(\.displayedH).max()
                    self.view.marks=marks
                    if self.demo == nil {
                        if self.board.warning?.hasPrefix("Extra card")==true {
                            self.accepted?([],[])
                        } else {
                            self.accepted?(marks,acceptedBoxes)
                        }
                        let count=marks.compactMap { $0.rate }.count
                        if marks.isEmpty {
                            let hint=Reader.hint(for:acceptedBoxes)
                            // Ordinary idle frames share one quiet state. Keep result
                            // receipts and warnings available in the controls.
                            self.showHint(self.board.warning ?? (hint.hasPrefix("Results") ? hint : "Waiting for cards"))
                        } else {
                            self.waitingForCards=false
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
        // A source with no marks should never acquire a floating window
        // just because OCR completed. Keep status in Lens itself.
        view.hint=nil
        if panel.isVisible {panel.orderOut(nil)}
        #if STREAM_CHECK
        diagnostic=hint
        #endif
        let state="Connected · " + hint
        report(state,false)
        item?.button?.title="◼ Lens · Connected"
        panel.title="Chalk Lens · " + state
    }

    func emphasizeHistory(_ on:Bool) {view.emphasize=on}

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
