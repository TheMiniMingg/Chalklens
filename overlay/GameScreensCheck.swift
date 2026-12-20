// The game's own result and end screens, read for the ladder book (1.14.2).
// Frames from the Dec 15 recordings (Vision boxes, the balance removed) in
// screen-frames.json, each with what GameScreens must make of it. 1.14.4 adds
// frames from the End screens log of Dec 19: free-play cash-outs, the 100X
// WINNER, ROUND N CLEARED and pick cards whose sentence wraps or is missing. Then the end
// screen counts that SessionRuns passes on. No NSApplication, Vision or WebKit.
//   build/game-screens-check overlay/screen-frames.json
//   build/game-screens-check --dump FOLDER   (one line per frame of a recording's OCR folder)
import Foundation

@main struct GameScreensCheck {
    static func json(_ value:Any?) -> String {
        guard let value,JSONSerialization.isValidJSONObject(["v":value]),
              let data=try? JSONSerialization.data(withJSONObject:["v":value],options:[.sortedKeys]) else {return "null"}
        return String(data:data,encoding:.utf8) ?? "null"
    }
    static func read(_ boxes:[[String:Any]]) -> [String:Any] {
        var summary:Any=NSNull()
        if let s=SessionRuns.summary(boxes) {
            summary=["won":s.won,"payout":s.payout,"cashedOut":s.cashedOut,"gameOver":s.gameOver,"winner":s.winner,"free":s.free]
        }
        return ["pick":GameScreens.pick(boxes) as Any? ?? NSNull(),"winners":GameScreens.winners(boxes) as Any? ?? NSNull(),
                "ladder":GameScreens.ladder(boxes),"cleared":GameScreens.cleared(boxes) as Any? ?? NSNull(),
                "result":GameScreens.result(boxes),"summary":summary]
    }

    static func main() throws {
        let args=CommandLine.arguments
        if args.count==3,args[1]=="--dump" {
            let folder=URL(fileURLWithPath:args[2])
            for name in try FileManager.default.contentsOfDirectory(atPath:folder.path).sorted() where name.hasSuffix(".json") {
                let frame=try JSONSerialization.jsonObject(with:Data(contentsOf:folder.appendingPathComponent(name))) as? [String:Any]
                let boxes=frame?["boxes"] as? [[String:Any]] ?? []
                print(name.dropLast(5)+"\t"+json(read(boxes)))
            }
            return
        }
        var failures=0,assertions=0
        func expect(_ ok:Bool,_ what:String,_ line:Int = #line) {
            assertions+=1
            if !ok {failures+=1;print("FAIL at",line,what)}
        }
        let path=args.count>1 ? args[1] : "overlay/screen-frames.json"
        let fixture=try JSONSerialization.jsonObject(with:Data(contentsOf:URL(fileURLWithPath:path))) as! [String:Any]
        for frame in fixture["frames"] as! [[String:Any]] {
            let name=frame["frame"] as! String
            let got=read(frame["boxes"] as! [[String:Any]])
            let want=frame["expect"] as! [String:Any]
            // 1.14.4 frames also say what the round-cleared and end-screen readers make of them.
            for key in ["pick","winners","ladder","cleared","result","summary"] where key != "cleared" && key != "result" && key != "summary" || want[key] != nil {
                expect(json(got[key])==json(want[key]),"\(name) \(key)\n  got  \(json(got[key]))\n  want \(json(want[key]))")
            }
        }
        print(failures==0 ? "PASS \(assertions) screen readings":"FAIL \(failures) of \(assertions) screen readings")

        // End screens: each one that counts reaches the book once, with its payout.
        func tiles(_ title:String,_ won:String,_ payout:String) -> [[String:Any]] {
            [["t":title,"x":0.25,"y":0.198,"w":0.5,"h":0.051],["t":won,"x":0.135,"y":0.295,"w":0.118,"h":0.024],
             ["t":"Rounds won","x":0.1,"y":0.334,"w":0.188,"h":0.018],["t":payout,"x":0.444,"y":0.295,"w":0.08,"h":0.028],
             ["t":"Payout","x":0.444,"y":0.334,"w":0.112,"h":0.02],["t":"Points scored","x":0.701,"y":0.334,"w":0.206,"h":0.019]]
        }
        let board:[[String:Any]]=[["t":"Round 1"],["t":"Line to beat 16.5"]]
        var runs=SessionRuns()
        expect(runs.lastEnd==nil,"no end screen yet")
        runs.observe(board,offer:true)
        runs.observe(tiles("GAME OVER","20F 8","$O"),offer:false)
        expect(runs.lastEnd==nil,"one reading does not count")
        runs.observe(tiles("GAME OVER","20F8","$O"),offer:false)
        expect(runs.lastEnd==SessionRuns.End(screen:1,won:2,cashed:false,payout:0,serial:1),"loss: \(String(describing:runs.lastEnd))")
        runs.observe(tiles("GAME OVER","20F8","$O"),offer:false)
        expect(runs.lastEnd?.serial==1,"the same reading again counts once")
        // A GAME OVER pays nothing: a paid amount read on it is a misread of the
        // $0 (Vision on the last still frame), and the loss stands.
        runs.observe(tiles("GAME OVER","20F8","$6"),offer:false)
        expect(!runs.unsettled,"a paid reading under GAME OVER waits for nothing")
        runs.settle(after:runs.readingsSeen)
        runs.settle()
        expect(runs.lastEnd?.serial==1 && runs.lastEnd?.cashed==false,"misread $6: \(String(describing:runs.lastEnd))")
        // Read on two frames in a row, an amount under GAME OVER is still the $0:
        // the loss stands (1.14.2 counted "$10" twice as a cash-out).
        runs.observe(tiles("GAME OVER","20F8","$10"),offer:false)
        runs.observe(tiles("GAME OVER","20F8","$10"),offer:false)
        runs.settle()
        expect(runs.lastEnd==SessionRuns.End(screen:1,won:2,cashed:false,payout:0,serial:1),"paid twice: \(String(describing:runs.lastEnd))")
        // The next game, a cash-out read once and settled after the quiet second.
        runs.observe(board,offer:true)
        runs.observe(tiles("CASHED OUT","40F8","$27.50"),offer:false)
        expect(runs.lastEnd?.serial==1,"not yet")
        runs.settle(after:runs.readingsSeen)
        expect(runs.lastEnd==SessionRuns.End(screen:2,won:4,cashed:true,payout:27.5,serial:2),"cash-out: \(String(describing:runs.lastEnd))")
        // A lone $8 under GAME OVER is the $0 too: a loss, settled after the quiet second.
        runs.observe(board,offer:true)
        runs.observe(tiles("GAME OVER","00F8","$8"),offer:false)
        runs.settle(after:runs.readingsSeen)
        expect(runs.lastEnd==SessionRuns.End(screen:3,won:0,cashed:false,payout:0,serial:3),"lone $8: \(String(describing:runs.lastEnd))")
        // $0 read once, then the last still frame misread as $6: they agree, a loss.
        runs.observe(board,offer:true)
        runs.observe(tiles("GAME OVER","30F8","$O"),offer:false)
        runs.observe(tiles("GAME OVER","30F8","$6"),offer:false)
        expect(!runs.unsettled,"the misread agrees with the $0")
        expect(runs.lastEnd==SessionRuns.End(screen:4,won:3,cashed:false,payout:0,serial:4),"misread $6: \(String(describing:runs.lastEnd))")
        // With the title unread, a paid amount never counts: the $0 before it does.
        runs.observe(board,offer:true)
        runs.observe(tiles("","30F8","$O")+[["t":"PLAY AGAIN","x":0.337,"y":0.932,"w":0.3,"h":0.03]],offer:false)
        runs.observe(tiles("","30F8","$6")+[["t":"PLAY AGAIN","x":0.337,"y":0.932,"w":0.3,"h":0.03]],offer:false)
        runs.observe(tiles("","30F8","$6")+[["t":"PLAY AGAIN","x":0.337,"y":0.932,"w":0.3,"h":0.03]],offer:false)
        expect(runs.unsettled && runs.lastEnd?.serial==4,"untitled paid waits")
        runs.settle(after:runs.readingsSeen)
        expect(runs.lastEnd==SessionRuns.End(screen:5,won:3,cashed:false,payout:0,serial:5),"untitled $6: \(String(describing:runs.lastEnd))")
        // "3 OF 8" read as "8 OF 8" with a paid misread, before the run reached R8: no count.
        runs.observe(board,offer:true)
        runs.observe(tiles("GAME OVER","8 OF 8","$6.25"),offer:false)
        runs.settle(after:runs.readingsSeen)
        expect(runs.lastEnd?.serial==5,"8 of 8 before R8: \(String(describing:runs.lastEnd))")
        // All eight won pays under any title, read once, once the run reached R8.
        for n in 1...8 {runs.observe([["t":"Round \(n)"],["t":"Line to beat 16.5"]],offer:true)}
        runs.observe(tiles("GAME OVER","8 OF 8","$500"),offer:false)
        runs.settle(after:runs.readingsSeen)
        expect(runs.lastEnd==SessionRuns.End(screen:6,won:8,cashed:true,payout:500,serial:6),"8 of 8: \(String(describing:runs.lastEnd))")
        // A reconnect on the same Game Over reads a new screen; the book then ignores it.
        runs.observe(board,offer:true)
        runs.observe(tiles("GAME OVER","10F 8","$O"),offer:false)
        runs.observe(tiles("GAME OVER","10F8","$O"),offer:false)
        expect(runs.lastEnd?.screen==7 && runs.lastEnd?.won==1,"seventh screen")
        runs.interrupt()
        runs.observe(tiles("GAME OVER","10F8","$O"),offer:false)
        runs.observe(tiles("GAME OVER","10F 8","$O"),offer:false)
        expect(runs.lastEnd?.screen==8,"after a reconnect: \(String(describing:runs.lastEnd))")

        // Free play (1.14.4): the payout is the rung's multiplier. A cash-out counts
        // with it; one that is not the multiplier for the rounds won never does.
        var free=SessionRuns()
        let play=["t":"PLAY AGAIN • FREE","x":0.333,"y":0.931,"w":0.334,"h":0.027] as [String:Any]
        free.observe(board,offer:true)
        free.observe(tiles("CASHED OUT","10F 8","1.25X")+[play],offer:false)
        free.settle(after:free.readingsSeen)
        expect(free.lastEnd==SessionRuns.End(screen:1,won:1,cashed:true,payout:1.25,serial:1,free:true),"free cash-out: \(String(describing:free.lastEnd))")
        expect(free.state.rows.last?.outcome == .cashed && free.state.rows.last?.won==1,"listed as cashed out at R1")
        free.observe(board,offer:true)
        free.observe(tiles("CASHED OUT","20F8","1.25X")+[play],offer:false)
        free.settle(after:free.readingsSeen)
        expect(free.lastEnd?.serial==1,"1.25X is not what R2 pays: \(String(describing:free.lastEnd))")
        expect(SessionRuns.summary(tiles("GAME OVER","20F8","2X")+[play])==nil,"a multiplier under GAME OVER is no reading")
        // All eight won: "100X WINNER" names it, so it counts without R8 seen here.
        free.observe(tiles("CASHED OUT","20F8","2X")+[play],offer:false)
        free.settle(after:free.readingsSeen)
        expect(free.lastEnd?.won==2 && free.lastEnd?.payout==2,"2X at R2: \(String(describing:free.lastEnd))")
        free.observe(board,offer:true)
        free.observe(tiles("","80F 8","100X")+[play],offer:false)
        free.settle(after:free.readingsSeen)
        expect(free.lastEnd?.won==2,"8 of 8 with no title and no R8 seen never counts: \(String(describing:free.lastEnd))")
        free.observe(tiles("100X WINNER","80F 8","100X")+[play],offer:false)
        free.settle(after:free.readingsSeen)
        expect(free.lastEnd==SessionRuns.End(screen:3,won:8,cashed:true,payout:100,serial:3,free:true),"100X WINNER: \(String(describing:free.lastEnd))")
        expect(free.state.rows.last?.outcome == .cashed && free.state.rows.last?.won==8,"listed as all eight won")
        expect(SessionRuns.summary(tiles("100X WINNER","70F 8","100X")+[play])==nil,"WINNER needs 8 of 8")
        expect(SessionRuns.summary(tiles("100X WINNER","80F 8","50X")+[play])==nil,"WINNER pays 100X")

        // The end-screen log keeps result screens, one line per changed frame, never a board.
        let dir=FileManager.default.temporaryDirectory.appendingPathComponent("end-log-check-\(UUID().uuidString)",isDirectory:true)
        let log=EndScreenLog(folder:dir)
        expect(!EndScreenLog.relevant(board),"a board is not logged")
        let over=tiles("GAME OVER","20F8","$O")
        expect(EndScreenLog.relevant(over),"an end screen is logged")
        log.note(over,["mode":"ended"])
        log.note(over,["mode":"ended"])
        log.note(tiles("GAME OVER","20F8","$10"),["mode":"ended"])
        Thread.sleep(forTimeInterval:0.5)
        let files=(try? FileManager.default.contentsOfDirectory(atPath:dir.path)) ?? []
        expect(files.count==1 && files[0].hasPrefix("end-screens-"),"one file a day: \(files)")
        let text=files.first.flatMap { try? String(contentsOf:dir.appendingPathComponent($0),encoding:.utf8) } ?? ""
        let lines=text.split(separator:"\n")
        expect(lines.count==2,"changed frames only: \(lines.count)")
        if let first=lines.first,let row=try? JSONSerialization.jsonObject(with:Data(first.utf8)) as? [String:Any] {
            expect((row["boxes"] as? [[Any]])?.first?.first as? String=="GAME OVER","boxes kept")
            expect((row["read"] as? [String:Any])?["mode"] as? String=="ended","what Lens made of it")
        } else {expect(false,"log line is JSON")}
        try? FileManager.default.removeItem(at:dir)

        // History: a board replaced by its fuller copy goes only once that copy is written.
        let folder=FileManager.default.temporaryDirectory.appendingPathComponent("history-check-\(UUID().uuidString)",isDirectory:true)
        let store=HistoryStore(folder:folder)
        for key in ["r-1","r-2","x-1"] {store.set(key,"{\"id\":\"\(key)\"}") { _ in }}
        store.remove("r-1",after:"r-2")
        store.remove("x-1",after:"x-2") // x-2 was never written: x-1 stays
        store.remove("../r-2")
        expect(store.load().items.keys.sorted()==["r-2","x-1"],"replaced only once written: \(store.load().items.keys.sorted())")
        // The page opens with the newest boards; the rest stay on disk.
        Thread.sleep(forTimeInterval:0.05)
        store.set("r-3","{}") { _ in }
        let newest=store.load(limit:2)
        expect(newest.total==3 && newest.items.count==2 && newest.items["r-3"] != nil,"newest two of three: \(newest.items.keys.sorted())")
        expect(store.pageScript().contains("total:3"),"the page is told how many are saved")
        try? FileManager.default.removeItem(at:folder)

        print(failures==0 ? "PASS \(assertions) checks":"FAIL \(failures) of \(assertions) checks")
        if failures>0 {exit(1)}
    }
}
