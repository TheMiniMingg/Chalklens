// Synthetic observations only. No NSApplication, Vision requests, WebKit or files.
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
        print("PASS",assertions,"assertions including all 8 rounds")
    }
}
