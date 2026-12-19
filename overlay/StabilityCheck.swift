// ScreenCaptureKit currentProcess only. No other window is a candidate.
import WebKit
import ScreenCaptureKit
@main struct StabilityCheck {
    struct Failure:Error {let message:String}
    @MainActor static func main() {
        let app=NSApplication.shared
        app.setActivationPolicy(.accessory)
        Task {
            do {try await exercise();exit(0)}
            catch {print("Stream test failed",error,(error as NSError).userInfo);exit(1)}
        }
        app.run()
    }
    @MainActor static func exercise() async throws {
        let mode=CommandLine.arguments.dropFirst().first ?? "round"
        let center=NSWorkspace.shared.notificationCenter
        let token=center.addObserver(forName:NSWorkspace.didActivateApplicationNotification,
                                     object:nil,queue:.main){ notification in
            let active=notification.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication
            let own=active?.processIdentifier==ProcessInfo.processInfo.processIdentifier
            print("Application focus change", own ? "test" : "other", Date());fflush(stdout)
        }
        defer {center.removeObserver(token)}
        print("Starting",mode,Date());fflush(stdout)
        Reader.prepare()
        await Reader.waitForWarmup()
        print("Vision warmed",Reader.ready);fflush(stdout)
        guard Reader.ready else {throw Failure(message:"Vision check failed")}
        let lens=Lens(page:Bundle.main.url(forResource:"ChalkLens",withExtension:"html")!,
                      store:.nonPersistent(),canCapture:{false})
        lens.prepareWindow()
        lens.loadPanel()
        for _ in 0..<450 {
            if lens.panelState != .loading {break}
            try await Task.sleep(for:.milliseconds(50))
        }
        guard lens.panelState == .ready else {throw Failure(message:"web load failed")}
        #if BASE_PROBE
        let requirement="Round 2 CASH OUT 1.25X Next payout 2X Make 2 picks"
        let parsed=Reader.terms(in:[["t":requirement]])
        let blocked=try await lens.web.evaluateJavaScript("Ladder.context('"+requirement+"').changed") as? Bool
        print("18 Make 2 picks, native",parsed,"package blocked",blocked as Any)
        guard parsed["picks"] == nil,blocked==false else {throw Failure(message:"unexpected base")}
        let replay=try await lens.web.evaluateJavaScript(#"""
          (()=>{
            $('dashboard').click();
            const raw=boards[3].cards.map(c=>c.name+' '+c.era+'-'+(c.era+5)+' '+c.pace+' '+c.defense+' '+c.minutes).join('\n');
            window.lensResult({text:'Round 2 CASH OUT 1.25X Next payout 2X Make 2 picks\nLine 15.5\n'+raw});
            if(!$('confirmOffersLabel').hidden)$('confirmOffers').click();
            const result=$('step').textContent;
            $('return').click();
            return result;
          })()
        """#) as? String
        print("18 imported and confirmed two-pick header",replay as Any);fflush(stdout)
        #endif
        let target=NSWindow(contentRect:NSRect(x:70,y:110,width:390,height:440),
                            styleMask:[.borderless],backing:.buffered,defer:false)
        target.backgroundColor = .black
        target.isReleasedWhenClosed=false
        let content=NSImageView()
        content.imageScaling = .scaleAxesIndependently
        target.contentView=content
        let prompts=["plus":"Pick 1+","amp":"Pick 1 & 2","then":"Pick 1 then 2","needed":"Make 1 pick 2 required","two":"Make 2 picks"]
        func draw(_ i:Int,round:Int=2,tick:Int=30,extra:Bool=false) {
            let image=NSImage(size:NSSize(width:576,height:650))
            image.lockFocus()
            let page=NSImage(contentsOf:Bundle.main.url(forResource:"Preview-\(i)",withExtension:"png")!)!
            page.draw(in:NSRect(x:0,y:0,width:576,height:650))
            let attrs:[NSAttributedString.Key:Any]=[.foregroundColor:NSColor.white,
                .font:NSFont.systemFont(ofSize:24,weight:.semibold)]
            #if BASE_PROBE
            let header="Round \(round)"
            #else
            let header="Round \(round)   " + (prompts[mode] ?? "Make 1 pick")
            #endif
            (header as NSString).draw(at:NSPoint(x:30,y:585),withAttributes:attrs)
            ("00:\(tick)" as NSString).draw(at:NSPoint(x:478,y:590),withAttributes:attrs)
            if extra {("2 required" as NSString).draw(at:NSPoint(x:430,y:548),withAttributes:attrs)}
            image.unlockFocus()
            content.image=image
            content.displayIfNeeded()
        }
        draw(1)
        target.orderFrontRegardless()
        let id=CGWindowID(target.windowNumber)
        let live=lens.beginOverlay(liveMode:true)
        print("Synthetic source id",id,"pid",ProcessInfo.processInfo.processIdentifier)
        if mode=="round" {NSApp.activate(ignoringOtherApps:true)}
        let accept=live.accepted
        live.accepted={ marks,boxes in
            print("Accepted",Date(),"terms",Reader.terms(in:boxes),"header",boxes.compactMap{$0["t"] as? String}.prefix(3),"rows",marks.count)
            fflush(stdout)
            accept?(marks,boxes)
        }
        defer {live.stop();target.orderOut(nil);lens.window.orderOut(nil)}
        func locate() async throws -> SCWindow? {
            let own=try await SCShareableContent.currentProcess
            return own.windows.first { $0.windowID==id &&
                $0.owningApplication?.processID==ProcessInfo.processInfo.processIdentifier }
        }
        if mode=="picked" || mode=="picked-away" {
            guard #available(macOS 15.2,*),let window=try await locate() else {
                throw Failure(message:"Selected source unavailable")
            }
            let selection=ChalkboardPicker.Selection(filter:SCContentFilter(desktopIndependentWindow:window),
                id:id,pid:ProcessInfo.processInfo.processIdentifier,bounds:window.frame)
            await live.followSelected(selection)
        } else {
            live.follow {try await locate()}
        }
        let view=lens.web!
        func wait(_ label:String,_ code:String) async throws {
            for _ in 0..<240 {
                try await Task.sleep(for:.milliseconds(100))
                if try await view.evaluateJavaScript(code) as? Bool == true {
                    print(label,live.frameCounts);fflush(stdout);return
                }
            }
            print(try await view.evaluateJavaScript("document.body.innerText") ?? "empty",live.frameCounts)
            throw Failure(message:label)
        }
        try await wait("Visible ready status","$('version').textContent.includes('OCR ready')")
        for i in 1...5 {
            if i>1 {draw(i)}
            try await wait("Accepted page \(i)","!paused&&liveRound===2&&liveCards.length===\(2*i)&&!$('confirmLive').checked")
        }
        if prompts[mode] != nil {
            if mode=="two" {
            try await wait("Vision recognized two picks, verdict blocked on ten offers",
                "livePicks.includes(2)&&$('confirmLiveLabel').hidden&&$('liveStep').innerText.includes('Multiple picks')")
            } else {
                try await wait("Ambiguous instruction blocked","livePicks.includes(-1)&&$('confirmLiveLabel').hidden")
            }
            print(try await view.evaluateJavaScript("$('liveStep').innerText") ?? "")
            _ = try await view.evaluateJavaScript("$('confirmLive').click()")
            try await wait("Cannot force confirmation","!$('confirmLive').checked&&!$('liveStep').innerText.includes('Favors')")
            let image=try await view.takeSnapshot(configuration:nil)
            let rep=NSBitmapImageRep(data:image.tiffRepresentation!)!
            try rep.representation(using:.png,properties:[:])!.write(to:URL(fileURLWithPath:"checks/"+mode+".png"))
            return
        }
        try await wait("10 offers ready","!$('confirmLiveLabel').hidden&&$('liveStep').innerText.includes('Assessed only')")
        // Review by scrolling the actual list past all ten names.
        for i in 0..<10 {
            _ = try await view.evaluateJavaScript("$('liveRows').children[\(i)].scrollIntoView({block:'nearest'})")
            try await Task.sleep(for:.milliseconds(120))
        }
        _ = try await view.evaluateJavaScript("$('confirmLive').click()")
        let confirmed="!paused&&$('confirmLive').checked&&$('liveStep').innerText.includes('Favors climb')"
        try await wait("Confirmed in live controls",confirmed)
        lens.window.makeKeyAndOrderFront(nil)
        try await Task.sleep(for:.milliseconds(350))
        try await wait("Controls focus with unchanged source",confirmed)
        let cleared="!$('confirmLive').checked&&$('liveScenario').hidden&&!$('liveStep').textContent&&!liveCards.length&&$('liveRows').hidden"
        func timed(_ label:String,from start:ContinuousClock.Instant,until code:String,limit:Double) async throws {
            for _ in 0..<1000 {
                if try await view.evaluateJavaScript(code) as? Bool == true {
                    let elapsed=(ContinuousClock.now-start)
                    print(label,"after",elapsed,"source visible",target.isVisible,Date())
                    print(try await view.evaluateJavaScript("[$('summary').textContent,$('notice').textContent,$('liveTitle').textContent]") ?? "missing")
                    fflush(stdout)
                    guard elapsed < .seconds(limit) else {throw Failure(message:"Late "+label)}
                    return
                }
                if ContinuousClock.now-start > .seconds(limit) {break}
                try await Task.sleep(for:.milliseconds(25))
            }
            throw Failure(message:"timeout "+label)
        }
        #if !BASE_PROBE
        if mode=="placeholder" {
            try live.suspendDelivery(true)
            live.injectPlaceholder()
            try await wait("2x2 placeholder cleared the entire batch",cleared+"&&$('reviewLive').disabled")
            try live.suspendDelivery(false)
            for _ in 0..<5 {draw(5);try await Task.sleep(for:.milliseconds(120))}
            try await wait("Recovered from placeholder with only two fresh cards",
                "!$('confirmLive').checked&&liveCards.length===2&&$('liveStep').innerText.includes('Incomplete')")
            return
        }
        #endif
        if ["offscreen","picked-away","hide"].contains(mode) {
            let home=target.frame.origin
            let displays=NSScreen.screens.map(\.frame)
            let right=displays.map(\.maxX).max()!
            let bounds=displays.first!
            func move(_ p:CGPoint) {
                target.setFrameOrigin(p)
                print("Window",target.frame,"displays",displays,"any intersection",displays.contains{$0.intersects(target.frame)})
                fflush(stdout)
            }
            if mode != "hide" {
                move(CGPoint(x:bounds.minX-150,y:home.y))
                try await Task.sleep(for:.milliseconds(650))
                guard try await view.evaluateJavaScript(confirmed) as? Bool==true,
                      displays.contains(where:{$0.intersects(target.frame) && !$0.contains(target.frame)}) else {
                    throw Failure(message:"partly on screen")
                }
                print("Partial display overlap retained confirmation")
            }
            let before=live.frameCounts
            let start=ContinuousClock.now
            if mode=="hide" {target.orderOut(nil)}
            else {
                move(CGPoint(x:right+500,y:home.y))
                guard displays.allSatisfy({!$0.intersects(target.frame)}) else {throw Failure(message:"still overlapping")}
            }
            #if BASE_PROBE
            for _ in 0..<15 {draw(5);try await Task.sleep(for:.milliseconds(130))}
            let after=live.frameCounts
            let retained=try await view.evaluateJavaScript(confirmed) as? Bool == true
            print("18 offscreen buffers/revisions",before,after,"retained confirmed verdict",retained)
            guard retained,after.0>before.0 else {throw Failure(message:"18 failed to reproduce")}
            #else
            try await timed("Source loss",from:start,until:cleared+"&&$('reviewLive').disabled",limit:2)
            for _ in 0..<17 {
                draw(5)
                try await Task.sleep(for:.milliseconds(125))
                guard try await view.evaluateJavaScript(cleared) as? Bool==true,!live.panel.isVisible else {
                    throw Failure(message:"published while away")
                }
            }
            print("Empty through two watcher cycles during continued redraw",before,live.frameCounts)
            if mode=="hide" {target.orderFrontRegardless()} else {move(home)}
            if mode=="picked-away" {
                try await wait("Picker closed permanently",cleared+"&&mode!=='live'")
                return
            }
            try await wait("Returned with only two fresh offers", "liveCards.length===2&&recent.size===2&&!$('confirmLive').checked&&$('liveStep').innerText.includes('Incomplete')")
            for i in 1...4 {
                draw(i)
                try await wait("Fresh rescan page \(i)", "liveCards.length===\(2*(i+1))&&!$('confirmLive').checked&&!$('liveStep').innerText.includes('Favors')")
            }
            try await wait("Rescanned all ten, needs fresh confirmation","$('liveStep').innerText.includes('Assessed only')")
            _ = try await view.evaluateJavaScript("$('confirmLive').click()")
            try await wait("Fresh reconfirmation",confirmed)
            #endif
            return
        }
        if ["close","picked","disconnect"].contains(mode) {
            let start=ContinuousClock.now
            if mode=="disconnect" {target.orderOut(nil)} else {target.close()}
            try await timed(mode+" cleared all live state",from:start,until:cleared,limit:2)
            try await Task.sleep(for:.milliseconds(1250))
            guard !target.isVisible,try await view.evaluateJavaScript(cleared) as? Bool==true else {
                throw Failure(message:"decision restored after source loss")
            }
            print("Still clear after 1.25s")
            return
        }
        if mode=="stall" {
            let start=ContinuousClock.now,before=live.frameCounts
            let cover=NSWindow(contentRect:target.frame.insetBy(dx:-4,dy:-4),styleMask:[.borderless],backing:.buffered,defer:false)
            cover.isReleasedWhenClosed=false
            cover.backgroundColor = .darkGray
            cover.isOpaque=true
            cover.orderFrontRegardless()
            defer {cover.orderOut(nil)}
            var covered=false
            var i=0
            repeat {
                draw(5)
                try await Task.sleep(for:.milliseconds(300))
                i+=1
                if !target.occlusionState.contains(.visible) && target.isVisible {covered=true}
                if i==14 {cover.orderOut(nil)}
                guard try await view.evaluateJavaScript(confirmed) as? Bool == true else {
                    throw Failure(message:"confirmation lost during identical redraws")
                }
            } while ContinuousClock.now-start < .seconds(18)
            let after=live.frameCounts
            print("Unchanged pixels with fresh buffers for",ContinuousClock.now-start,
                  "frames/revisions",before,after,"occlusion observed",covered,"confirmed",Date())
            guard covered,after.0>=before.0+15,after.1==before.1,
                  try await view.evaluateJavaScript("document.body.innerText.includes('frozen board')") as? Bool==true else {
                throw Failure(message:"missing frozen or covered evidence")
            }
            try live.suspendDelivery(true)
            try await Task.sleep(for:.milliseconds(125))
            guard let last=live.lastImage else {throw Failure(message:"missing last frame")}
            let snapshot=live.frameCounts
            print("Delivery suspended with source still open",Date());fflush(stdout)
            while ContinuousClock.now-last < .seconds(14.8) {
                draw(5)
                try await Task.sleep(for:.milliseconds(200))
                if ContinuousClock.now-last < .seconds(14.8), try await view.evaluateJavaScript(confirmed) as? Bool != true {
                    throw Failure(message:"expired early")
                }
            }
            try await timed("Silence cleared all live state",from:last,
                until:cleared+"&&$('summary').innerText.includes('Stream stale')",limit:15.6)
            guard target.isVisible,live.frameCounts==snapshot,live.panel.isVisible==false else {
                throw Failure(message:"expected open stalled source and hidden badges")
            }
            try live.suspendDelivery(false)
            for _ in 0..<5 {draw(5);try await Task.sleep(for:.milliseconds(100))}
            try await wait("Identical pixels after stall, two cards only",
                "!$('confirmLive').checked&&liveCards.length===2&&$('liveStep').innerText.includes('Incomplete')")
            return
        }
        let before=live.frameCounts
        for i in 1...30 {
            draw(5,tick:i<=10 ? 30 : 40-i)
            try await Task.sleep(for:.milliseconds(190))
            guard try await view.evaluateJavaScript(confirmed) as? Bool == true else {
                throw Failure(message:"lost confirmation on redraw \(i), frames \(live.frameCounts)")
            }
        }
        let after=live.frameCounts
        guard after.0>before.0 && after.1==before.1 else {throw Failure(message:"redraw evidence \(before) to \(after)")}
        print("10 repeated redraws, 20 countdown redraws, buffers/changes",before,after)
        print("Live row count, scroll height, viewport height",try await view.evaluateJavaScript(
            "[$('liveRows').children.length,$('liveRows').scrollHeight,$('liveRows').clientHeight]") ?? "no metrics")
        let image=try await view.takeSnapshot(configuration:nil)
        let rep=NSBitmapImageRep(data:image.tiffRepresentation!)!
        try rep.representation(using:.png,properties:[:])!.write(to:URL(fileURLWithPath:"checks/stream-confirmed.png"))
        func changed(_ name:String,_ update:()->Void) async throws {
            let revision=live.frameCounts.1
            let start=ContinuousClock.now
            print("Before",name,"marks",live.badgeCount,"panel",live.panel.isVisible,"source",id)
            guard live.badgeCount==2,try await view.evaluateJavaScript(confirmed) as? Bool==true else {throw Failure(message:"missing precondition")}
            update()
            for _ in 0..<200 {
                try await Task.sleep(for:.milliseconds(3))
                guard live.frameCounts.1>revision,let detected=live.detected,detected>=start,let cleared=live.clearedAt else {continue}
                let hidden=try await view.evaluateJavaScript("paused&&!$('confirmLive').checked&&!$('liveStep').textContent&&$('liveRows').hidden&&$('reviewLive').disabled") as? Bool
                if hidden==true && live.badgeCount==0 && !live.panel.isVisible {
                    let done=ContinuousClock.now
                    print("Clear sample",name,"draw to detection",detected-start,"detected to native",cleared-detected,"detected to both",done-detected,"draw to both",done-start)
                    fflush(stdout)
                    guard done-detected < .milliseconds(100) else {throw Failure(message:"late invalidation")}
                    return
                }
            }
            throw Failure(message:"old marks or advice persisted")
        }
        if mode=="mask" {
            try await changed("outside clock inside old mask"){draw(5,extra:true)}
            try await wait("New restriction in old mask blocked","!paused&&livePicks.includes(-1)&&$('confirmLiveLabel').hidden")
            return
        }
        try await changed("same round new page"){draw(2)}
        try await wait("Fresh page awaits confirmation","!paused&&!$('confirmLive').checked&&$('liveStep').innerText.includes('Assessed only')")
        _ = try await view.evaluateJavaScript("$('confirmLive').click()")
        try await wait("New page reconfirmed",confirmed)
        let cover=NSWindow(contentRect:target.frame.insetBy(dx:-4,dy:-4),styleMask:[.borderless],backing:.buffered,defer:false)
        cover.isReleasedWhenClosed=false
        cover.backgroundColor = .darkGray
        cover.isOpaque=true
        cover.orderFrontRegardless()
        defer {cover.orderOut(nil)}
        try await Task.sleep(for:.milliseconds(500))
        guard !target.occlusionState.contains(.visible),target.isVisible else {throw Failure(message:"not covered")}
        try await changed("covered R2 to R3"){draw(2,round:3)}
        try await wait("Round change invalidated decision","!$('confirmLive').checked&&!$('liveStep').innerText.includes('Favors')")
        try await wait("New round incomplete","liveRound===3&&liveCards.length===2&&$('liveStep').innerText.includes('Incomplete')")
        cover.orderOut(nil)
        for i in [1,3,4,5] {
            let n=[1:4,3:6,4:8,5:10][i]!
            draw(i,round:3)
            try await wait("R3 fresh \(i)","!paused&&liveRound===3&&liveCards.length===\(n)&&!$('confirmLive').checked")
        }
        _ = try await view.evaluateJavaScript("$('confirmLive').click()")
        try await wait("R3 fresh threshold and confirmation",confirmed+"&&$('liveStep').textContent.includes('61.5%')")
        try await changed("uncovered R3 to R4"){draw(5,round:4)}
        try await wait("R4 two only","!paused&&liveRound===4&&liveCards.length===2&&!$('confirmLive').checked&&$('confirmLiveLabel').hidden&&$('liveStep').innerText.includes('Incomplete · H 2/10 · no comparison')")
        print("ScreenCaptureKit, Vision, scoring, panel, scrolling, confirmation and new round passed")
    }
}
