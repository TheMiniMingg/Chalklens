// Synthetic observations only. No NSApplication, Vision requests or WebKit.
// The win-rate record writes only to a temporary folder.
import Foundation

@main struct SessionRunsCheck {
    static func main() throws {
        var log=SessionRuns()
        var assertions=0
        func expect(_ ok:Bool,_ line:Int = #line) {
            assertions+=1
            if !ok {print("FAIL at",line,log.state);exit(1)}
        }
        func see(_ text:String,_ offer:Bool=false) {
            log.observe(text.split(separator:" ").map{["t":String($0)]},offer:offer)
        }
        func board(_ n:Int) {see("Round \(n) Line to beat 11.5 Pick 1 Cash Out 2x Synthetic",true)}
        func act(_ op:String,_ index:Int = -1,_ round:Int=0,_ outcome:String="unknown",_ follow:Bool=false) -> Bool {
            log.apply(["op":op,"index":index,"round":round,"outcome":outcome,"follow":follow,"revision":log.state.revision])
        }
        let empty=log.state
        let noise=["","Round 1","Round 3 Winners","Current payout","Cash Out 2X","Cash Out $50","Play again",
                   "Just missed","Round 2 Results","Game in progress","Players cleared","Skip to 4th quarter",
                   "If you lost Round 3","You lost?","You lost Round 0","Round 9 You lost","Round 2 Round 3 You lost",
                   "You lost Round 2.5","You cashed out and you lost","Not cashed out","You cashed out yesterday",
                   "Confirm cash out","Cash-out available","Cash out now","You have not cashed out",
                   "History You lost Round 2","Lost","You lost connection","Round 4 Cleared?","You won"]
        for t in noise {see(t);expect(log.state==empty)}
        see("Round 2 Round 1",true)
        see("Round 2 Winners",true)
        see("Round 2 You lost",true)
        see("You cashed out after Round 4",true)
        log.observe(Reader.retryEvidence([["t":"Round 3"]],[["t":"Round 2"]]),offer:true)
        expect(log.state==empty)
        print("PASS unrelated, conditional, conflicting, malformed and mixed screens")
        board(1)
        expect(log.state.rows.isEmpty && log.state.pending?.basis == .offer)
        let initial=log.state
        for _ in 0..<100 {board(1);see("Round 1 Results");see("")}
        expect(log.state==initial)
        see("Round 1 Game in progress")
        expect(log.state.rows.count==1 && log.state.rows[0].basis == .played)
        see("Round 1 Cleared!")
        board(1)
        expect(log.state.rows.last?.basis == .cleared)
        board(2)
        board(3)
        let before=log.state
        for _ in 0..<100 {board(3);see("Cash out 2x");see("Just missed");see("Round 3 Winners")}
        expect(log.state==before)
        see("Game Over! You lost Round 3. Play Again")
        expect(log.state.rows[0].outcome == .lost && log.state.rows[0].round==3 && !log.state.rows[0].partial)
        let first=log.state
        for _ in 0..<100 {see("Round 3 Lost");see("Game over");see("You lost")}
        expect(log.state==first)
        for n in 1...8 {board(n)}
        see("You cashed out after Round 7 for $250.00")
        expect(log.state.rows.count==2 && log.state.rows.last?.outcome == .cashed && log.state.rows.last?.round==7)
        let paired=log.state
        for _ in 0..<100 {see("YOU CASHED OUT AFTER ROUND 7");see("Results");see("Play Again")}
        expect(log.state==paired)
        let encoded=try JSONEncoder().encode(paired)
        expect(!String(decoding:encoded,as:UTF8.self).contains("Synthetic"))
        if CommandLine.arguments.contains("--snapshot") {print(String(decoding:encoded,as:UTF8.self))}
        print("PASS two runs, split boxes, progression, duplicate boards, receipts and unlabeled repeats")
        log=SessionRuns()
        expect(log.state==empty)
        board(6)
        expect(log.state.rows[0].partial && log.state.rows[0].basis == .offer)
        see("Round 6 You cashed out!")
        expect(log.state.rows[0].outcome == .cashed && log.state.rows[0].round==nil && log.state.rows[0].lastRound==6)
        see("Cashed out at Round 5")
        expect(log.state.rows[0].round==5)
        see("You lost Round 5")
        expect(log.state.rows.count==1 && log.state.rows[0].outcome == .unknown && log.state.mode == .review)
        expect(act("edit",0,5,"cashed"))
        see("You lost Round 5")
        expect(log.state.rows[0].outcome == .cashed)
        log=SessionRuns()
        see("You lost Round 2")
        expect(log.state.rows.isEmpty && log.state.pending?.partial==true)
        expect(act("new"))
        see("You lost Round 2")
        expect(log.state.rows.count==1 && log.state.rows[0].confirmed)
        print("PASS fresh launch, partial startup, conflicting signals, standalone receipt and manual protection")
        log=SessionRuns()
        board(1);board(2);board(4)
        expect(log.state.rows[0].partial)
        see("Game over")
        expect(log.state.rows[0].outcome == .unknown && log.state.rows[0].lastRound==4)
        board(1);board(2)
        expect(log.state.rows.count==2)
        board(1)
        expect(log.state.mode == .review && log.state.rows.count==2 && !log.canLink)
        expect(log.state.rows.last?.outcome == .unknown && log.state.rows.last?.partial==true)
        expect(act("new"))
        expect(log.state.rows.count==3)
        let active=log.state
        log.interrupt()
        let stopped=log.state
        expect(stopped.mode == .review && stopped.rows[2].partial)
        log.interrupt()
        expect(log.state==stopped)
        board(1)
        expect(log.state.rows.count==3 && log.canLink)
        expect(!log.apply(["op":"remove","index":2,"revision":active.revision]))
        expect(act("link",2))
        expect(log.state.rows.count==3 && log.state.mode == .tracking)
        log.interrupt()
        see("You lost Round 2")
        expect(log.state.rows[2].outcome == .unknown && log.canLink)
        expect(act("link",2))
        expect(log.state.rows[2].outcome == .lost && log.state.rows[2].partial)
        log.interrupt();board(2)
        expect(log.state.rows.count==3 && !log.canLink)
        expect(act("new"))
        expect(log.state.rows.count==4)
        print("PASS unknown end, skipped round, backwards round, interruptions, reconnect and explicit linking")
        expect(!act("edit",4,2,"lost"))
        expect(!act("add",-1,9,"lost"))
        expect(!act("remove",-1))
        expect(!act("add",-1,-1))
        expect(!act("edit",0,1,"missed"))
        expect(!act("edit",0,1,"unknown",true))
        expect(!act("edit",3,1,"cashed",true))
        expect(!act("link") && !act("new"))
        expect(act("edit",0,3,"lost"))
        expect(act("edit",3,0,"unknown",true))
        board(3)
        expect(log.state.rows[3].round==3)
        expect(act("add",-1,7,"cashed"))
        expect(log.state.rows[4].confirmed && log.state.rows[4].outcome == .cashed && log.state.rows[3].partial)
        expect(act("remove",0))
        expect(log.state.rows.count==4 && log.state.rows[3].round==7)
        expect(act("remove",3))
        see("You cashed out after Round 7")
        expect(log.state.rows.count==3)
        print("PASS stale command, range and enum validation, adding, editing, following and removing")
        // Repeating a single event, even with a capture gap, must never add a run.
        for n in 1...8 {
            for marker in ["You lost Round \(n)","Cashed out after Round \(n)","Game over","Round \(n) Cleared"] {
                log=SessionRuns()
                board(n);see(marker)
                let count=log.state.rows.count
                for _ in 0..<10 {see(marker)}
                expect(log.state.rows.count==count)
                log.interrupt()
                for _ in 0..<10 {board(n);see(marker)}
                expect(log.state.rows.count==count)
            }
        }
        log=SessionRuns()
        board(3)
        func boxes(_ parts:[String]) {log.observe(parts.map{["t":$0]},offer:false)}
        boxes(["History","You lost","Play again"])
        boxes(["Game over","You lost","Cashed out","Play again"])
        boxes(["If","You lost","Play again"])
        boxes(["You lost","connection","Play again"])
        boxes(["You cashed out","yesterday","Game over"])
        log.observe(Reader.retryEvidence([["t":"Line to beat"]],[["t":"You lost Round 3"]]),offer:false)
        expect(log.state.rows.last?.outcome == .unknown)
        boxes(["Game over","You lost Round 3","14 pts","Play again"])
        expect(log.state.rows.last?.outcome == .lost)
        log.interrupt()
        board(3)
        expect(act("skip"))
        board(3);see("You lost Round 3")
        expect(log.state.rows.count==1 && log.state.pending==nil)
        board(1);board(2)
        boxes(["Cashed out after Round 1","$6.25","Play again"])
        expect(log.state.rows.count==2 && log.state.rows.last?.outcome == .cashed)
        log=SessionRuns()
        see("You lost Round 3")
        log.interrupt()
        expect(log.state.pending?.round==3 && log.state.rows.isEmpty)
        expect(act("new"))
        board(1);see("You lost")
        expect(log.state.rows.count==1 && log.state.mode == .review)
        print("PASS two-part receipts, mixed screens, skipped readings, pending stop and partial duplicate")

        // The game's Game Over summary, laid out as Vision read frame 01496 of the
        // Dec 15 recording 604032, zeros read as the letter O.
        func summary(_ won:String,_ payout:String,header:String="GAME OVER",payoutLabel:String="Payout",
                     payoutY:Double=0.295,end:Bool=true) -> [[String:Any]] {
            var b:[[String:Any]]=[
                ["t":"Chalkboard","x":0.291,"y":0.017,"w":0.261,"h":0.020],
                ["t":"LOBBY","x":0.073,"y":0.116,"w":0.110,"h":0.020],
                ["t":"$8.85","x":0.788,"y":0.117,"w":0.092,"h":0.019],
                ["t":won,"x":0.135,"y":0.295,"w":0.120,"h":0.030],
                ["t":payout,"x":0.469,"y":payoutY,"w":0.070,"h":0.030],
                ["t":"60","x":0.778,"y":0.295,"w":0.050,"h":0.030],
                ["t":"Rounds won","x":0.100,"y":0.334,"w":0.170,"h":0.020],
                ["t":payoutLabel,"x":0.444,"y":0.334,"w":0.100,"h":0.020],
                ["t":"Points scored","x":0.701,"y":0.334,"w":0.200,"h":0.020],
                ["t":"R1","x":0.104,"y":0.820,"w":0.030,"h":0.020],
                ["t":"1.25X","x":0.191,"y":0.816,"w":0.060,"h":0.020]]
            if !header.isEmpty {b.append(["t":header,"x":0.250,"y":0.198,"w":0.500,"h":0.060])}
            if end {b.append(["t":"PLAY AGAIN • FREE","x":0.337,"y":0.932,"w":0.300,"h":0.030])}
            return b
        }
        func read(_ boxes:[[String:Any]]) -> String {
            guard let r=SessionRuns.summary(boxes) else {return "none"}
            return "\(r.won)/\(r.payout)"
        }
        expect(read(summary("0OF8","$O"))=="0/0.0")
        expect(read(summary("10F 8","$0"))=="1/0.0")
        expect(read(summary("7 OF 8","$0"))=="7/0.0")
        expect(read(summary("3OF8","$6.25"))=="3/6.25")
        expect(read(summary("8 of 8","$100.00"))=="8/100.0")
        expect(read(summary("2OF8","$O",header:""))=="2/0.0")
        expect(read(summary("2OF8","$O",header:"",end:false))=="none")
        expect(read(summary("2OF8","$O",payoutLabel:"Points"))=="none")
        expect(read(summary("2OF8","$O",payoutY:0.12))=="none")
        expect(read(summary("2OF8","1.25X"))=="none")
        expect(read(summary("9OF8","$O"))=="none")
        expect(read(summary("OOF8","$O.OO"))=="0/0.0")
        expect(read(summary("IOF8","$12.5"))=="1/12.5")
        expect(read(summary("lOF 8","$1,250.00"))=="1/1250.0")
        expect(read(summary("5OF8","$1 250"))=="5/1250.0")
        expect(read(summary("4OF8","$6,25"))=="4/6.25")
        expect(read(summary("2OF8","$O")+[["t":"Payout","x":0.444,"y":0.6,"w":0.1,"h":0.02]])=="none")
        expect(read(summary("2OF8","$O").map { var b=$0;b.removeValue(forKey:"w");return b })=="none")
        print("PASS Game Over summary: rounds won and payout on their labels, balance and reveal frames ignored")

        // The real cash-out screen, laid out as in the user's screenshot of Dec 19
        // (726x1170): CASHED OUT over the same tiles, the ladder below, no PLAY AGAIN.
        func cashScreen(_ won:String,_ payout:String,title:String="CASHED OUT") -> [[String:Any]] {
            func box(_ t:String,_ x:Double,_ y:Double,_ w:Double,_ h:Double) -> [String:Any] {
                ["t":t,"x":x/726,"y":y/1170,"w":w/726,"h":h/1170]
            }
            var b=[box("LOBBY",100,88,72,24),box("$471.28",556,88,99,25),
                   box(won,99,342,82,31),box(payout,322,342,92,31),box("158",571,342,49,31),
                   box("Rounds won",72,392,135,25),box("Payout",331,392,75,25),box("Points scored",523,392,147,25)]
            let rungs=[(8,"100X","$500"),(7,"50X","$250"),(6,"20X","$100"),(5,"10X","$50"),
                       (4,"5.5X","$27.50"),(3,"3.25X","$16.25"),(2,"2X","$10"),(1,"1.25X","$6.25")]
            for (i,rung) in rungs.enumerated() {
                let y=512.0+81*Double(i)
                b+=[box("R\(rung.0)",72,y,27,22),box(rung.1,138,y-4,60,30),box(rung.2,600,y-4,68,30)]
                b.append(rung.0>4 ? box("1 pick",249,y,60,22):box(["","Bryant","K. Martin","A. Davis","S. Gilgeous-A..."][rung.0],360,y,160,22))
            }
            if !title.isEmpty {b.append(box(title,165,200,407,72))}
            return b
        }
        expect(SessionRuns.summary(cashScreen("4 OF 8","$27.50")).map { "\($0.won)/\($0.payout)/\($0.cashedOut)" }=="4/27.5/true")
        expect(read(cashScreen("4OF8","$27.5O"))=="4/27.5")
        expect(read(cashScreen("4 OF 8","$27.50",title:"CASHEDOUT"))=="4/27.5")
        expect(read(cashScreen("4 OF 8","$O"))=="none")
        expect(read(cashScreen("4 OF 8","$27.50",title:""))=="none")
        expect(read(cashScreen("4 OF 8","$27.50",title:"CASH OUT"))=="none")
        expect(SessionRuns.summary(summary("2OF8","$O")).map { $0.cashedOut }==false)
        print("PASS cash-out summary: CASHED OUT title, payout on its label, ladder amounts ignored")

        // A changing Game Over screen gives several readings; one counts once the
        // next agrees. A still screen gives one, which counts as the latest.
        func glance(_ won:String,_ payout:String) {log.observe(summary(won,payout),offer:false)}
        func end(_ won:String,_ payout:String) {glance(won,payout);glance(won,payout)}
        // The real cash-out screen read on two frames (1.14.3: GAME OVER never pays below 8 of 8).
        func cashEnd(_ won:String,_ payout:String) {for _ in 0..<2 {log.observe(cashScreen(won,payout),offer:false)}}
        func header(_ n:Int) {see("Round \(n)")}
        log=SessionRuns()
        board(1)
        for _ in 0..<5 {end("0OF8","$O")}
        expect(log.state.rows.count==1 && log.state.rows[0].outcome == .lost && log.state.rows[0].round==1 &&
               log.state.rows[0].won==0 && !log.state.rows[0].partial && log.state.mode == .ended)
        board(1)
        for _ in 0..<5 {end("00F8","$0")}
        expect(log.state.rows.count==2 && log.state.rows[1].outcome == .lost && log.state.mode == .ended)
        board(1);board(2);board(3);board(4)
        // Under GAME OVER an amount is the $0 misread: the loss stands (1.14.3).
        end("3OF8","$O");end("3OF8","$6.25");end("3 OF 8","$6.25");end("3OF8","$O")
        expect(log.state.rows.count==3 && log.state.rows[2].outcome == .lost && log.state.rows[2].round==4 &&
               log.state.rows[2].won==3 && log.state.mode == .ended)
        for n in 1...8 {board(n)}
        end("8 OF 8","$100.00")
        expect(log.state.rows.count==4 && log.state.rows[3].outcome == .cashed && log.state.rows[3].round==8)
        board(1);board(2);board(3)
        end("1OF8","$O")
        expect(log.state.rows.count==5 && log.state.rows[4].outcome == .unknown && log.state.mode == .review)
        end("1OF8","$O")
        board(1)
        expect(log.state.mode == .ready && log.state.pending?.round==1 && log.state.rows[4].partial)
        print("PASS repeated R1 losses, paid misreads under GAME OVER, all 8 won and a backwards summary")
        // "3 OF 8" read as "8 OF 8" with the $0 read as "$6.25": all 8 won counts
        // only once the run reached R8, so the $0 before it settles the loss.
        log=SessionRuns()
        board(1);board(2);board(3);board(4)
        end("8 OF 8","$6.25");log.settle()
        expect(log.state.rows.count==1 && log.state.rows[0].outcome == .unknown && log.state.mode == .tracking)
        glance("3OF8","$O");end("8 OF 8","$6.25");log.settle()
        expect(log.state.rows.count==1 && log.state.rows[0].outcome == .lost && log.state.rows[0].round==4 &&
               log.state.rows[0].won==3 && log.state.mode == .ended)
        board(1);board(2);board(3)
        log.observe(summary("8 OF 8","$500",header:""),offer:false);log.observe(summary("8 OF 8","$500",header:""),offer:false)
        expect(log.state.rows.count==2 && log.state.rows[1].outcome == .unknown)
        for n in 4...8 {board(n)}
        log.observe(summary("8 OF 8","$500",header:""),offer:false);log.observe(summary("8 OF 8","$500",header:""),offer:false)
        expect(log.state.rows.count==2 && log.state.rows[1].outcome == .cashed && log.state.rows[1].won==8)
        print("PASS all 8 won outside CASHED OUT counts only after R8 was reached")
        log=SessionRuns()
        // The CASHED OUT screen: its $0 frame is no reading, then the payout counts.
        board(1);board(2);board(3);board(4)
        log.observe(cashScreen("3 OF 8","$O"),offer:false);log.observe(cashScreen("3 OF 8","$O"),offer:false)
        expect(log.state.rows.count==1 && log.state.rows[0].outcome == .unknown)
        log.observe(cashScreen("3 OF 8","$16.25"),offer:false);log.observe(cashScreen("3 OF 8","$16.25"),offer:false)
        expect(log.state.rows.count==1 && log.state.rows[0].outcome == .cashed && log.state.rows[0].round==3 &&
               log.state.rows[0].won==3 && log.state.mode == .ended)
        // An untitled $0 that counted, then CASHED OUT on the same screen: the payout upgrades it.
        board(1);board(2)
        log.observe(summary("1OF8","$O",header:""),offer:false);log.observe(summary("1OF8","$O",header:""),offer:false)
        expect(log.state.rows.count==2 && log.state.rows[1].outcome == .lost)
        log.observe(cashScreen("1 OF 8","$6.25"),offer:false);log.observe(cashScreen("1 OF 8","$6.25"),offer:false)
        expect(log.state.rows.count==2 && log.state.rows[1].outcome == .cashed && log.state.rows[1].round==1)
        print("PASS a CASHED OUT payout counts after its $0 frame and upgrades an untitled $0")

        // Live started on a Game Over: that result stays out, the next runs count.
        log=SessionRuns()
        for _ in 0..<3 {end("2OF8","$O")}
        expect(log.state.rows.isEmpty && log.state.mode == .review && log.state.pending?.round==3)
        for _ in 0..<5 {board(1);end("0OF8","$O")}
        expect(log.state.rows.count==5 && RunRecord.tally(log.state.rows)==RunRecord.Tally(won:0,lost:5))
        // Stop overlay or a reconnect on a counted Game Over: nothing was open,
        // so no review, and the same summary read again counts nothing.
        let counted=log.state
        log.interrupt()
        expect(log.state==counted)
        for _ in 0..<3 {end("0OF8","$O")}
        expect(log.state.mode == .ended && log.state.pending==nil && log.state.rows.count==5)
        board(1);board(2);end("1OF8","$O")
        expect(log.state.rows.count==6 && log.state.rows[5].outcome == .lost && log.state.rows[5].round==2 &&
               log.state.mode == .ended)
        // An interrupt mid-run: the game's summary of that run settles it.
        board(1);board(2);board(3)
        log.interrupt()
        board(3)
        expect(log.state.mode == .review && log.canLink)
        end("2OF8","$O")
        expect(log.state.rows.count==7 && log.state.rows[6].outcome == .lost && log.state.rows[6].round==3 &&
               log.state.rows[6].partial && log.state.mode == .ended)
        board(1);board(2);board(3)
        log.interrupt()
        cashEnd("2 OF 8","$10")
        expect(log.state.rows.count==8 && log.state.rows[7].outcome == .cashed && log.state.rows[7].round==2 &&
               log.state.mode == .ended)
        // A summary that cannot be the open run's waits, and the next R1 moves on.
        board(1);board(2);board(3)
        log.interrupt()
        end("0OF8","$O")
        expect(log.state.rows.count==9 && log.state.rows[8].outcome == .unknown && log.state.mode == .review &&
               log.state.pending?.round==1)
        board(1)
        expect(log.state.rows.count==9 && log.state.mode == .ready && log.state.rows[8].partial &&
               log.state.pending?.basis == .offer)
        print("PASS start on Game Over, interrupts on a summary and mid-run, a new R1 after an open run")

        // After a break with nothing open, another summary is not that run's:
        // it waits for a check, and the next R1 moves on. Waiting for an R1
        // stays waiting through a break.
        log=SessionRuns()
        board(1);board(2);end("1OF8","$O")
        expect(log.state.rows.count==1 && log.state.mode == .ended)
        log.interrupt()
        end("2OF8","$O")
        expect(log.state.mode == .review && log.state.rows.count==1 && log.state.pending?.round==3)
        board(1)
        expect(log.state.mode == .ready && log.state.rows.count==1)
        board(2);end("1OF8","$O")
        expect(log.state.rows.count==2 && log.state.rows[1].round==2 && log.state.mode == .ended)
        log.interrupt();header(1);end("1OF8","$O")
        expect(log.state.mode == .review && log.state.rows.count==2)
        expect(act("skip"))
        let waiting=log.state
        log.interrupt()
        expect(log.state==waiting && log.state.mode == .waiting)
        board(1);board(2);end("1OF8","$O")
        expect(log.state.rows.count==3 && RunRecord.tally(log.state.rows)==RunRecord.Tally(won:0,lost:3))
        // A break while only an R1 offer is staged keeps it: the R2 board starts the run.
        board(1)
        let staged=log.state
        log.interrupt()
        expect(log.state==staged && log.state.mode == .ready && log.state.pending?.round==1)
        board(2);end("1OF8","$O")
        expect(log.state.rows.count==4 && log.state.rows[3].round==2 && log.state.mode == .ended)
        print("PASS breaks with nothing open: no review, same summary ignored, another one checked, a staged R1 kept")

        // Under GAME OVER nothing is paid below 8 of 8, so an amount read there is
        // the $0 misread and reads as the loss: one frame, different ones, or the
        // same amount twice ("$6" then "$6" counted a cash-out in 1.14.2).
        log=SessionRuns()
        board(1);board(2);board(3)
        glance("2OF8","$O")
        expect(log.state.rows[0].outcome == .unknown && log.unsettled)
        glance("2OF8","$8")
        expect(log.state.rows[0].outcome == .lost && log.state.rows[0].round==3 && log.state.mode == .ended)
        for amount in ["$8","$6","$6","$9","$0.75","$0.75","$12.50"] {glance("2OF8",amount)}
        log.settle(after:log.readingsSeen);log.settle()
        expect(log.state.rows.count==1 && log.state.rows[0].outcome == .lost && log.state.rows[0].round==3)
        expect(log.lastEnd?.cashed == false && log.lastEnd?.payout == 0 && log.lastEnd?.serial == 1)
        // Read only as paid from the first frame on: still the loss, and R1 too.
        board(1);board(2)
        end("1OF8","$6");end("1OF8","$6")
        expect(log.state.rows.count==2 && log.state.rows[1].outcome == .lost && log.state.rows[1].round==2)
        board(1)
        glance("0OF8","$9")
        log.settle(after:log.readingsSeen)
        expect(log.state.rows.count==3 && log.state.rows[2].outcome == .lost && log.state.rows[2].round==1)
        expect(RunRecord.tally(log.state.rows)==RunRecord.Tally(won:0,lost:3))
        print("PASS paid amounts under GAME OVER are the $0 misread: the run is lost")

        // With the title unread (PLAY AGAIN in view, which only GAME OVER shows),
        // a paid amount never counts, on one frame or many; the $0 before it does.
        func bare(_ won:String,_ payout:String) {log.observe(summary(won,payout,header:""),offer:false)}
        log=SessionRuns()
        board(1);board(2);board(3)
        bare("2OF8","$O")
        expect(log.state.rows[0].outcome == .unknown && log.unsettled)
        bare("2OF8","$8")
        // The lone $8 waits; the $0 before it would count after a quiet second.
        expect(log.state.rows[0].outcome == .unknown && log.unsettled)
        bare("2OF8","$O")
        expect(log.state.rows[0].outcome == .unknown)
        bare("2OF8","$O")
        expect(log.state.rows[0].outcome == .lost && log.state.rows[0].round==3 && log.state.mode == .ended)
        bare("2OF8","$8");bare("2OF8","$O");bare("2OF8","$8");bare("2OF8","$O")
        expect(log.state.rows[0].outcome == .lost && RunRecord.tally(log.state.rows)==RunRecord.Tally(won:0,lost:1))
        // A lone $8 as the latest reading counts neither after a quiet second nor on leaving.
        bare("2OF8","$8")
        log.settle(after:log.readingsSeen)
        board(1)
        expect(log.state.rows.count==1 && log.state.rows[0].outcome == .lost && log.state.mode == .ready)
        // Paid readings, different or the same, change nothing.
        board(2)
        bare("1OF8","$O");bare("1OF8","$O")
        expect(log.state.rows.count==2 && log.state.rows[1].outcome == .lost && log.state.rows[1].round==2)
        bare("1OF8","$9")
        expect(log.state.rows[1].outcome == .lost)
        bare("1OF8","$6")
        expect(log.state.rows[1].outcome == .lost && !log.unsettled)
        bare("1OF8","$0.75");bare("1OF8","$0.75");bare("1OF8","$0.75")
        log.settle(after:log.readingsSeen)
        expect(log.state.rows[1].outcome == .lost && log.state.rows[1].round==2 && !log.unsettled)
        // A first frame misread to another digit loses to the frames that agree.
        board(1);board(2);board(3)
        glance("3OF8","$O")
        for _ in 0..<5 {glance("2OF8","$O")}
        expect(log.state.rows.count==3 && log.state.rows[2].outcome == .lost && log.state.rows[2].round==3 &&
               log.state.rows[2].won==2)
        // Frames with no reading in between change nothing.
        board(1)
        glance("0OF8","$O");log.observe([["t":"GAMEDVEB"]],offer:false);glance("0OF8","$O")
        expect(log.state.rows.count==4 && log.state.rows[3].outcome == .lost && log.state.rows[3].round==1)
        // A still screen is read once: leaving it for the next board settles that reading.
        board(1)
        glance("0OF8","$O")
        expect(log.unsettled && log.state.rows.count==4 && log.state.pending?.round==1)
        board(1)
        expect(log.state.rows.count==5 && log.state.rows[4].outcome == .lost && log.state.rows[4].round==1 &&
               log.state.mode == .ready && log.state.pending?.round==1)
        // So does Live stopping on it; the same screen read after the break adds nothing.
        board(2)
        glance("1OF8","$O")
        log.interrupt()
        expect(log.state.rows.count==6 && log.state.rows[5].outcome == .lost && log.state.rows[5].round==2 &&
               log.state.mode == .ended)
        glance("1OF8","$O");board(1)
        expect(log.state.rows.count==6 && log.state.mode == .ready)
        // A still screen whose only reading is an untitled paid amount leaves the run open.
        board(2)
        bare("1OF8","$8")
        board(1)
        expect(log.state.rows.count==7 && log.state.rows[6].outcome == .unknown)
        expect(RunRecord.tally(log.state.rows)==RunRecord.Tally(won:0,lost:6))
        print("PASS untitled paid readings never count; a still screen settles when left")

        // Lens settles the latest reading after a quiet second. Later frames of
        // that screen are re-reads, and a payout counting up still upgrades it.
        log=SessionRuns()
        board(1);board(2)
        glance("1OF8","$O")
        expect(log.unsettled && log.state.rows[0].outcome == .unknown)
        log.settle(after:log.readingsSeen)
        expect(!log.unsettled && log.state.rows[0].outcome == .lost && log.state.rows[0].round==2 &&
               log.state.mode == .ended)
        glance("1OF8","$O")
        expect(log.state.rows.count==1 && log.state.rows[0].outcome == .lost)
        // $0 twice, then a payout read once under GAME OVER on a still screen:
        // a GAME OVER pays nothing, so that is a misread and the loss stands.
        log=SessionRuns()
        board(1);board(2)
        end("1OF8","$O")
        glance("1OF8","$12.50")
        expect(log.state.rows[0].outcome == .lost && !log.unsettled)
        log.settle(after:log.readingsSeen)
        log.settle()
        expect(log.state.rows[0].outcome == .lost && log.state.rows[0].round==2)
        // $0 once, then a payout once with the title unread: the $0 counts after the quiet second.
        func bareOnce(_ won:String,_ payout:String) {log.observe(summary(won,payout,header:""),offer:false)}
        board(1);board(2)
        bareOnce("1OF8","$O")
        let mark=log.readingsSeen
        bareOnce("1OF8","$12.50")
        log.settle(after:mark)
        expect(log.unsettled && log.state.rows[1].outcome == .unknown)
        log.settle(after:log.readingsSeen)
        expect(!log.unsettled && log.state.rows[1].outcome == .lost && log.state.rows[1].round==2)
        // Under CASHED OUT, the payout read once counts after the quiet second.
        board(1);board(2)
        log.observe(summary("1OF8","$6.25",header:"CASHED OUT",end:false),offer:false)
        expect(log.unsettled)
        log.settle(after:log.readingsSeen)
        expect(log.state.rows.count==3 && log.state.rows[2].outcome == .cashed && log.state.rows[2].round==1)
        // A lone untitled $8 waits; the $0 read before it counts after a quiet second.
        board(1);board(2)
        bareOnce("1OF8","$O");bareOnce("1OF8","$8")
        log.settle(after:log.readingsSeen)
        expect(!log.unsettled && log.state.rows[3].outcome == .lost && log.state.rows[3].round==2)
        glance("1OF8","$O")
        log.settle(after:log.readingsSeen)
        expect(log.state.rows.count==4 && log.state.rows[3].outcome == .lost)
        // $8 read twice under GAME OVER is still the $0 (1.14.2 took it as a real $8).
        board(1);board(2)
        end("1OF8","$8")
        expect(log.state.rows[4].outcome == .lost && log.state.rows[4].round==2)
        // Quitting Lens on a Game Over read once counts it; the next board adds nothing.
        board(1);board(2)
        glance("1OF8","$O")
        log.settle()
        expect(log.state.rows.count==6 && log.state.rows[5].outcome == .lost && log.state.rows[5].round==2)
        board(1)
        expect(log.state.rows.count==6 && log.state.mode == .ready && log.state.pending?.round==1)
        // Nothing waits once a reading has counted, or with no Game Over on show.
        expect(!log.unsettled)
        let settled=log.state
        log.settle()
        expect(log.state==settled)
        expect(RunRecord.tally(log.state.rows)==RunRecord.Tally(won:1,lost:5))
        print("PASS a Game Over read once settles after a quiet second or when Lens quits")

        // Cashing out from the R5 board: the CASHED OUT screen records R4 cashed,
        // whether read once (still screen) or on every frame.
        log=SessionRuns()
        for n in 1...5 {board(n)}
        log.observe(cashScreen("4 OF 8","$27.50"),offer:false)
        expect(log.unsettled && log.state.rows[0].outcome == .unknown)
        log.settle(after:log.readingsSeen)
        expect(log.state.rows[0].outcome == .cashed && log.state.rows[0].round==4 && log.state.rows[0].won==4 &&
               log.state.mode == .ended)
        board(1)
        for n in 2...5 {board(n)}
        for _ in 0..<4 {log.observe(cashScreen("4 OF 8","$27.50"),offer:false)}
        expect(log.state.rows.count==2 && log.state.rows[1].outcome == .cashed && log.state.rows[1].round==4)
        // Under CASHED OUT a lone $8 is a real payout; a misread $0 frame is no reading.
        board(1);board(2)
        log.observe(cashScreen("1 OF 8","$O"),offer:false)
        log.observe(cashScreen("1 OF 8","$8"),offer:false)
        expect(log.unsettled)
        log.settle(after:log.readingsSeen)
        expect(log.state.rows.count==3 && log.state.rows[2].outcome == .cashed && log.state.rows[2].round==1)
        expect(RunRecord.tally(log.state.rows)==RunRecord.Tally(won:3,lost:0))
        print("PASS the CASHED OUT screen records a cash-out at the rung on Rounds won")

        // A Game Over that follows another screen is a new one: never merged, never rewrites.
        log=SessionRuns()
        board(1);end("0OF8","$O");header(1);end("0OF8","$O")
        expect(log.state.rows.count==1 && log.state.mode == .review && log.state.pending?.round==1)
        log=SessionRuns()
        board(1);board(2);board(3);board(4);end("3OF8","$O");header(1);cashEnd("3 OF 8","$16.25")
        expect(log.state.rows[0].outcome == .lost && log.state.rows[0].round==4 && log.state.mode == .review)
        log=SessionRuns()
        end("2OF8","$O")
        expect(log.state.rows.isEmpty && log.state.mode == .review && log.state.pending?.round==3)
        log=SessionRuns()
        board(1);board(2)
        cashEnd("1 OF 8","$6.25")
        expect(log.state.rows.count==1 && log.state.rows[0].outcome == .cashed && log.state.rows[0].round==1)
        // The user's own result, before or after the summary, is kept.
        log=SessionRuns()
        board(1);board(2);board(3)
        expect(act("edit",0,3,"lost"))
        end("2OF8","$O")
        expect(log.state.rows[0].confirmed && log.state.rows[0].won==2 && log.state.mode == .ended)
        end("4OF8","$O")
        expect(log.state.rows[0].round==3 && log.state.mode == .ended)
        log=SessionRuns()
        board(1);board(2);end("1OF8","$O")
        expect(act("edit",0,1,"cashed"))
        end("1OF8","$O")
        expect(log.state.rows[0].outcome == .cashed && log.state.rows[0].won==1 && log.state.mode == .ended)
        print("PASS a second Game Over after another screen, no start, cash before the offer and manual rows")

        // The pick card: MISSED (or JUST MISSED) over "<name> scored N points on …".
        func pickCard(_ verdict:String,_ name:String,_ points:Int,round:Int?=nil,retry:Bool=false) {
            var b:[[String:Any]]=[["t":verdict,"x":0.30,"y":0.30,"w":0.40,"h":0.05],
                                  ["t":"\(name) scored \(points) points on Dec 26, 2005","x":0.10,"y":0.50,"w":0.80,"h":0.03]]
            if let round {b.append(["t":"Round \(round)","x":0.40,"y":0.10,"w":0.20,"h":0.03])}
            if retry {b.append(["t":"","priorTerms":[String]()])}
            log.observe(b,offer:false)
        }
        func seeWhoWon(_ n:Int) {
            log.observe([["t":"ROUND \(n) WINNERS","x":0.25,"y":0.10,"w":0.50,"h":0.04],
                         ["t":"3 players cleared 15.5 this round","x":0.20,"y":0.16,"w":0.60,"h":0.03]],offer:false)
        }
        // A MISSED card, then the Game Over: one loss, as before.
        log=SessionRuns()
        board(1);board(2);board(3)
        pickCard("MISSED","Paul Pierce",12,round:3)
        expect(log.state.rows.count==1 && log.state.rows[0].outcome == .unknown && log.missPending)
        end("2OF8","$O")
        expect(log.state.rows.count==1 && log.state.rows[0].outcome == .lost && log.state.rows[0].round==3 &&
               log.state.rows[0].won==2 && !log.missPending)
        // No Game Over read: the next R1 board ends the run lost in R3, with no review.
        board(1);board(2);board(3)
        pickCard("JUST MISSED","Paul Pierce",15,round:3)
        board(3);seeWhoWon(3);pickCard("JUST MISSED","Paul Pierce",15,round:3)
        expect(log.state.rows.count==2 && log.state.rows[1].outcome == .unknown && log.state.mode == .tracking)
        board(1)
        expect(log.state.rows.count==2 && log.state.rows[1].outcome == .lost && log.state.rows[1].round==3 &&
               log.state.rows[1].won==nil && log.state.mode == .ready && log.state.pending?.round==1)
        // A Game Over seen late (R1 board in between) fills in rounds won only.
        end("2OF8","$O")
        expect(log.state.rows.count==2 && log.state.rows[1].won==2 && log.state.mode == .ready)
        // The round header unread: the round being tracked. A retried read never counts.
        board(1);board(2);board(3);board(4)
        pickCard("MISSED","Ray Allen",9,retry:true)
        expect(!log.missPending)
        pickCard("MISSED","Ray Allen",9)
        board(1)
        expect(log.state.rows.count==3 && log.state.rows[2].outcome == .lost && log.state.rows[2].round==4)
        print("PASS a MISSED card ends the run in that round when no Game Over is read")

        // R1: two pick cards. The other card, the same card again and the R1 board
        // seen again add nothing; See who won ends the run, a later Game Over fills it in.
        log=SessionRuns()
        board(1)
        pickCard("WINNER!","Kobe Bryant",31,round:1)
        expect(!log.missPending)
        pickCard("MISSED","Kenyon Martin",8,round:1)
        board(1)
        pickCard("MISSED","Kenyon Martin",8,round:1)
        expect(log.state.rows.isEmpty && log.missPending && log.state.mode == .ready)
        seeWhoWon(1)
        expect(log.state.rows.count==1 && log.state.rows[0].outcome == .lost && log.state.rows[0].round==1 &&
               log.state.mode == .ended && log.state.pending==nil)
        board(1)
        pickCard("MISSED","Kenyon Martin",8,round:1)
        end("0OF8","$O")
        expect(log.state.rows.count==1 && log.state.rows[0].won==0)
        // The next run: a new R1 miss with its own Game Over is a second loss.
        board(1)
        pickCard("MISSED","Ben Wallace",3,round:1)
        pickCard("MISSED","Tim Duncan",14,round:1)
        end("0OF8","$O")
        expect(log.state.rows.count==2 && log.state.rows[1].outcome == .lost && log.state.rows[1].round==1 &&
               log.state.rows[1].won==0)
        // An R1 miss with nothing after it: an R2 board means the next run won its R1.
        board(1)
        pickCard("MISSED","Ben Wallace",11,round:1)
        board(1)
        pickCard("WINNER!","Steve Nash",22,round:1);pickCard("WINNER!","Shawn Marion",25,round:1)
        board(2)
        expect(log.state.rows.count==4 && log.state.rows[2].outcome == .lost && log.state.rows[2].round==1 &&
               log.state.rows[3].outcome == .unknown && log.state.rows[3].round==2 && log.state.mode == .tracking)
        print("PASS R1: the other card, repeats and the board again add nothing; See who won and an R2 board settle it")

        // A miss on a round other than the one open, before any start, or with the
        // run going on changes nothing. Lens quitting or Live breaking counts it.
        log=SessionRuns()
        pickCard("MISSED","Ray Allen",9,round:3)
        expect(log.state==SessionRuns().state && !log.missPending)
        board(1);board(2);board(3)
        pickCard("MISSED","Ray Allen",9,round:6)
        expect(!log.missPending)
        pickCard("MISSED","Ray Allen",9,round:3)
        board(4)
        expect(!log.missPending && log.state.rows.count==1 && log.state.rows[0].outcome == .unknown && log.state.rows[0].round==4)
        pickCard("MISSED","Ray Allen",13,round:4)
        log.quit()
        expect(log.state.rows.count==1 && log.state.rows[0].outcome == .lost && log.state.rows[0].round==4 && !log.missPending)
        board(1);board(2)
        pickCard("MISSED","Dirk Nowitzki",20,round:2)
        log.interrupt()
        expect(log.state.rows.count==2 && log.state.rows[1].outcome == .lost && log.state.rows[1].round==2 &&
               log.state.mode == .ended && log.state.reason=="")
        board(1)
        pickCard("MISSED","Dirk Nowitzki",20,round:1)
        log.interrupt()
        expect(log.state.rows.count==2 && log.missPending && log.state.mode == .ready && log.state.reason=="")
        board(1);pickCard("MISSED","Jason Kidd",6,round:1);seeWhoWon(1)
        expect(log.state.rows.count==3 && log.state.rows[2].round==1 && log.state.mode == .ended && log.state.pending==nil)
        // What the user sets wins over a miss not counted yet.
        board(1);board(2)
        pickCard("MISSED","Dirk Nowitzki",7,round:2)
        expect(act("edit",3,2,"cashed") && !log.missPending)
        board(1)
        expect(log.state.rows[3].outcome == .cashed)
        print("PASS a miss elsewhere, before a start or with the run going on adds nothing; quit, Live breaks and edits")

        log=SessionRuns()
        board(1);end("0OF8","$O");board(1);board(2)
        expect(act("reset"))
        expect(log.state.rows[0].excluded && !log.state.rows[1].excluded)
        expect(RunRecord.tally(log.state.rows)==RunRecord.Tally(won:0,lost:0))
        end("1OF8","$O")
        expect(RunRecord.tally(log.state.rows)==RunRecord.Tally(won:0,lost:1))
        expect(act("edit",0,1,"cashed"))
        expect(log.state.rows[0].excluded && RunRecord.tally(log.state.rows)==RunRecord.Tally(won:0,lost:1))
        expect(!log.apply(["op":"reset","index":-1,"revision":log.state.revision-1]))
        let folder=FileManager.default.temporaryDirectory.appendingPathComponent("run-record-check-\(UUID().uuidString)")
        let file=folder.appendingPathComponent("run-record.json")
        defer {try? FileManager.default.removeItem(at:folder)}
        var one=RunRecord(url:file),two=RunRecord(url:file)
        let lost=SessionRuns.Row(round:2,basis:.result,outcome:.lost)
        let cashed=SessionRuns.Row(round:3,basis:.result,outcome:.cashed)
        let open=SessionRuns.Row(round:4,basis:.offer)
        func counts(_ r:[String:Any]) -> String {"\(r["won"] as? Int ?? -1)/\(r["lost"] as? Int ?? -1)/\(r["saved"] as? Bool ?? false)"}
        expect(counts(one.update([open]))=="0/0/true" && !FileManager.default.fileExists(atPath:file.path))
        expect(counts(one.update([lost,cashed,open]))=="0/0/true" && FileManager.default.fileExists(atPath:file.path))
        expect(counts(two.update([lost]))=="1/1/true")
        expect(counts(one.update([lost]))=="0/1/true")
        var three=RunRecord(url:file)
        expect(counts(three.update([]))=="0/2/true")
        expect(three.reset())
        expect(counts(three.update([]))=="0/0/true")
        let since=three.update([])["since"] as? Int ?? 0
        expect(abs(since-RunRecord.time(Date()))<60_000)
        try "{broken".write(to:file,atomically:true,encoding:.utf8)
        expect(counts(one.update([lost,cashed]))=="0/0/false" && (try? String(contentsOf:file,encoding:.utf8))=="{broken")
        expect(three.reset() && counts(one.update([lost]))=="0/0/true")
        let aside=try FileManager.default.contentsOfDirectory(atPath:folder.path).filter { $0.hasPrefix("run-record-unreadable-") }
        expect(aside.count==1 && (try? String(contentsOf:folder.appendingPathComponent(aside[0]),encoding:.utf8))=="{broken")
        try #"{"version":2,"since":1,"launches":[],"extra":true}"#.write(to:file,atomically:true,encoding:.utf8)
        expect(counts(one.update([lost,cashed]))=="0/0/false" && !three.reset())
        expect((try? String(contentsOf:file,encoding:.utf8))?.contains("extra")==true)
        print("PASS reset record, launches added up across builds, unreadable and newer record files left alone")
        print("PASS",assertions,"assertions including all 8 rounds")
    }
}
