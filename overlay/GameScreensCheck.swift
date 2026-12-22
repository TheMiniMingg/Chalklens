// The game's own result and end screens, read for the ladder book (1.14.2).
// Frames from the Dec 15 recordings (Vision boxes, the balance removed) in
// screen-frames.json, each with what GameScreens must make of it. 1.14.4 adds
// frames from the End screens log of Dec 19: free-play cash-outs, the 100X
// WINNER, ROUND N CLEARED, pick cards whose sentence wraps or is missing, and
// board headers with the cash-out tip's spot. Then the end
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
        func round(_ r:CGRect) -> [Double] {[r.minX,r.minY,r.width,r.height].map {(Double($0)*1000).rounded()/1000}}
        let spot=GameScreens.tipSpot(boxes).map { ["area":round($0.area),"cover":round($0.cover)] }
        return ["pick":GameScreens.pick(boxes) as Any? ?? NSNull(),"winners":GameScreens.winners(boxes) as Any? ?? NSNull(),
                "ladder":GameScreens.ladder(boxes),"cleared":GameScreens.cleared(boxes) as Any? ?? NSNull(),
                "result":GameScreens.result(boxes),"summary":summary,"tipSpot":spot as Any? ?? NSNull()]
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
            // 1.14.4 frames also say what the round-cleared and end-screen readers make of them,
            // and board headers where the cash-out tip goes.
            for key in ["pick","winners","ladder","cleared","result","summary","tipSpot"] where ["pick","winners","ladder"].contains(key) || want[key] != nil {
                expect(json(got[key])==json(want[key]),"\(name) \(key)\n  got  \(json(got[key]))\n  want \(json(want[key]))")
            }
        }
        print(failures==0 ? "PASS \(assertions) screen readings":"FAIL \(failures) of \(assertions) screen readings")

        // 1.14.4: the cash-out tip's spot, over "Next payout" right of the line's number.
        // Real header boxes (Dec 19): Make 1 pick, Line to beat, 19.5 pts, Next payout, 2X.
        let header:[[String:Any]]=[["t":"Round 2 for 2x","x":0.043,"y":0.18,"w":0.252,"h":0.019],
            ["t":"Make 1 pick","x":0.043,"y":0.239,"w":0.201,"h":0.023],["t":"Line to beat","x":0.369,"y":0.24,"w":0.209,"h":0.019],
            ["t":"Next payout","x":0.729,"y":0.24,"w":0.212,"h":0.021],["t":"19.5 pts","x":0.369,"y":0.275,"w":0.214,"h":0.047],
            ["t":"2X","x":0.783,"y":0.275,"w":0.095,"h":0.039],["t":"Weak O","x":0.797,"y":0.35,"w":0.13,"h":0.018]]
        func spot(_ boxes:[[String:Any]]) -> [[Double]]? {
            GameScreens.tipSpot(boxes).map {[$0.area,$0.cover].map {r in [r.minX,r.minY,r.width,r.height].map {(Double($0)*1000).rounded()/1000}}}
        }
        func edit(_ boxes:[[String:Any]],_ text:String,_ change:[String:Any]) -> [[String:Any]] {
            boxes.map {($0["t"] as! String)==text ? $0.merging(change){$1}:$0}
        }
        let want:[[Double]]=[[0.598,0.23,0.392,0.097],[0.729,0.24,0.212,0.074]]
        expect(spot(header)==want,"header spot \(spot(header) ?? [])")
        // The number split from "pts"; "pts" past the label moves the area right of it.
        var split=header.filter {($0["t"] as! String) != "19.5 pts"}
        split+=[["t":"19.5","x":0.369,"y":0.275,"w":0.14,"h":0.047],["t":"pts","x":0.52,"y":0.29,"w":0.06,"h":0.03]]
        expect(spot(split)==[[0.595,0.23,0.395,0.097],want[1]],"split \(spot(split) ?? [])")
        split=edit(split,"pts",["w":0.1])
        expect(spot(split)?.first==[0.635,0.23,0.355,0.097],"pts past the label \(spot(split) ?? [])")
        // Whatever sits in the pick slot's column, or a card fading over it, does not matter.
        expect(spot(header+[["t":"Select 1 more","x":0.05,"y":0.28,"w":0.2,"h":0.02]])==want,"text in the pick slot's column")
        expect(spot(header+[["t":"CURRENT PAYOUT: 5.5X","x":0.092,"y":0.317,"w":0.425,"h":0.028]])==want,"a card left of the line")
        // The multiplier as Vision sometimes reads it.
        for x in ["3.25ХX","1.25X","100X","2 X","5.5x"] {expect(spot(edit(header,"2X",["t":x]))==want,"multiplier \(x)")}
        // No spot: no label, two labels, no number under it, a number that is not a line,
        // the label low on the screen, no Next payout or none right of the line or on its row,
        // no multiplier or two, anything else read in the area, or the payout too close to the line.
        func none(_ boxes:[[String:Any]],_ why:String,_ line:Int = #line) {expect(GameScreens.tipSpot(boxes)==nil,why,line)}
        none(header.filter {($0["t"] as! String) != "Line to beat"},"no label")
        var one=header.filter {!["Line to beat","19.5 pts"].contains($0["t"] as! String)}
        one.append(["t":"Line to beat 19.5 pts","x":0.369,"y":0.24,"w":0.214,"h":0.082])
        none(one,"label and number in one box (never seen)")
        none(header+[["t":"Line to beat","x":0.369,"y":0.6,"w":0.209,"h":0.019]],"two labels")
        none(header.filter {($0["t"] as! String) != "19.5 pts"},"no number")
        none(edit(header,"19.5 pts",["t":"Weak"]),"not a number")
        none(header.map {var b=$0;if ["Line to beat","19.5 pts"].contains(b["t"] as! String) {b["y"]=(b["y"] as! Double)+0.3};return b},"low")
        none(header.filter {($0["t"] as! String) != "Next payout"},"no Next payout")
        none(edit(header,"Next payout",["x":0.05,"y":0.18]),"Next payout left of the line")
        none(edit(header,"Next payout",["y":0.3]),"Next payout off the row")
        expect(spot(header+[["t":"Next payout","x":0.729,"y":0.6,"w":0.212,"h":0.021]])==want,"a second Next payout off the row")
        none(header+[["t":"Next payout","x":0.6,"y":0.24,"w":0.1,"h":0.021]],"two Next payouts on the row")
        none(header.filter {($0["t"] as! String) != "2X"},"no multiplier")
        none(edit(header,"2X",["t":"Weak"]),"not a multiplier")
        none(header+[["t":"2X","x":0.783,"y":0.28,"w":0.095,"h":0.039]],"two multipliers")
        none(header+[["t":"Cash out","x":0.62,"y":0.29,"w":0.08,"h":0.02]],"text in the area")
        none(header+[["t":"CURRENT PAYOUT: 5.5X","x":0.5,"y":0.317,"w":0.425,"h":0.028]],"a card over the area")
        none(header.map {var b=$0;if ["Line to beat","19.5 pts"].contains(b["t"] as! String) {b["x"]=0.51};return b},"payout too close to the line")
        print(failures==0 ? "PASS \(assertions) with the tip spot":"FAIL \(failures) of \(assertions) with the tip spot")

        // 1.14.4: how many cleared, from the pick card. "+N" left of See who won on a
        // miss is N+3; not on a WINNER card, not without See who won, not out of range.
        func card(_ verdict:String,_ more:[[String:Any]]) -> [String:Any]? {
            GameScreens.pick([["t":verdict,"x":0.358,"y":0.292,"w":0.29,"h":0.045],
                              ["t":"Monta Ellis scored 16 points on","x":0.238,"y":0.761,"w":0.523,"h":0.019]]+more)
        }
        let see:[String:Any]=["t":"See who won","x":0.401,"y":0.82,"w":0.252,"h":0.017]
        let plus={(n:String) -> [String:Any] in ["t":n,"x":0.306,"y":0.831,"w":0.043,"h":0.016]}
        expect(card("MISSED",[see,plus("+2")])?["winners"] as? Int==5,"+2 on a miss")
        expect(card("JUST MISSED",[see,plus("+6")])?["winners"] as? Int==9,"+6 on a miss")
        for (verdict,more,why) in [("WINNER!",[see,plus("+2")],"on a WINNER card"),("MISSED",[plus("+2")],"no See who won"),
                                   ("MISSED",[see,plus("+7")],"+7"),("MISSED",[see,plus("2")],"no plus"),
                                   ("MISSED",[see,plus("+2").merging(["y":0.9]){$1}],"another row"),
                                   ("MISSED",[see,plus("+2").merging(["x":0.6]){$1}],"right of See who won"),
                                   ("MISSED",[see,see,plus("+2")],"two See who won"),("MISSED",[see],"no +N")] {
            let got=card(verdict,more)
            expect(got != nil && got?["winners"]==nil && got?["others"]==nil,why)
        }
        let none:[String:Any]=["t":"No other players cleared","x":0.141,"y":0.82,"w":0.436,"h":0.019]
        expect(card("WINNER!",[none])?["others"] as? Int==0 && card("MISSED",[none])?["others"] as? Int==0,"No other players cleared")
        expect(card("MISSED",[none])?["winners"]==nil,"no count beside it")
        // 1.14.5: "ROUND 0 CLEARED" (read "ROUND O CLEARED"), the game's off-by-one after R1.
        let zeroBox={(t:String) -> [String:Any] in ["t":t,"x":0.25,"y":0.3,"w":0.5,"h":0.03]}
        expect(GameScreens.clearedZero([zeroBox("Round 1"),zeroBox("ROUND O CLEARED"),zeroBox("Current payout"),zeroBox("OX")]),"ROUND O CLEARED")
        expect(GameScreens.clearedZero([zeroBox("ROUND 0 CLEARED!")]),"ROUND 0 CLEARED!")
        expect(!GameScreens.clearedZero([zeroBox("ROUND 2 CLEARED")]) && GameScreens.cleared([zeroBox("ROUND O CLEARED")])==nil,"rounds 1-8 read as before")
        expect(!GameScreens.clearedZero([zeroBox("Round 1 for 1.25x"),zeroBox("Make 1 pick")]),"not on a board")
        // 1.14.5 (round-label audit B, S2): the banner one round behind the top round.
        let at={(t:String,y:Double) -> [String:Any] in ["t":t,"x":0.07,"y":y,"w":0.3,"h":0.03]}
        expect(GameScreens.clearedBehind([at("Round 6",0.094),at("20X",0.113),at("ROUND 5 CLEARED",0.232),at("Current payout",0.164),at("10X",0.201)])==6,"Round 6 over ROUND 5 CLEARED")
        expect(GameScreens.clearedBehind([at("Round 3",0.094),at("ROUND 3 CLEARED",0.328)])==nil,"a normal cleared screen agrees")
        expect(GameScreens.clearedBehind([at("Round 1",0.094),at("ROUND O CLEARED",0.232)])==nil,"Round 1 over ROUND 0 is clearedZero")
        expect(GameScreens.clearedBehind([at("Round 7",0.094),at("ROUND 5 CLEARED",0.232)])==nil,"two behind is a misread")
        expect(GameScreens.clearedBehind([at("Round 6",0.094),at("Round 5",0.12),at("ROUND 5 CLEARED",0.232)])==nil,"two tops")
        expect(GameScreens.clearedBehind([at("ROUND 5 CLEARED",0.05),at("Round 6",0.3)])==nil,"the round must sit above the banner")
        expect(GameScreens.clearedBehind([at("Round 6 for 20x",0.094),at("Make 1 pick",0.12)])==nil,"not on a board")
        print(failures==0 ? "PASS \(assertions) with the cleared counts":"FAIL \(failures) of \(assertions) with the cleared counts")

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
        // 1.14.4: places are written to 3 decimals, not as 17-digit doubles.
        expect(!text.contains(#/[0-9]\.[0-9]{4,}/#) && text.contains(#/[0-9]\.[0-9]{1,3}[,\]]/#),"places to 3 decimals: \(text.prefix(300))")
        expect(EndScreenLog.place(0.0990000001).stringValue=="0.099" && EndScreenLog.place(0.1).stringValue=="0.1" &&
               EndScreenLog.place(0.9996).stringValue=="1" && EndScreenLog.place(-0.25).stringValue=="-0.25" && EndScreenLog.place(.nan)==NSDecimalNumber.zero,
               "place: \(EndScreenLog.place(0.0990000001)) \(EndScreenLog.place(0.1))")
        try? FileManager.default.removeItem(at:dir)
        // 1.14.4: a full day's file goes on in _2, _3, not dropped.
        let small=FileManager.default.temporaryDirectory.appendingPathComponent("end-log-roll-\(UUID().uuidString)",isDirectory:true)
        let day=Date(timeIntervalSince1970:1_797_768_000)
        let roll=EndScreenLog(folder:small,limit:400)
        for payout in ["$1","$2","$3","$4"] {roll.note(tiles("GAME OVER","20F8",payout),["mode":"ended"],now:day)}
        Thread.sleep(forTimeInterval:0.5)
        let parts=((try? FileManager.default.contentsOfDirectory(atPath:small.path)) ?? []).sorted()
        let stamp=String(ISO8601DateFormatter.string(from:day,timeZone:.current,formatOptions:[.withFullDate]).prefix(10))
        let rows=parts.flatMap { (try? String(contentsOf:small.appendingPathComponent($0),encoding:.utf8))?.split(separator:"\n").map(String.init) ?? [] }
        expect(parts.first==EndScreenLog.name(stamp,1) && parts.count>=2 && parts.dropFirst().allSatisfy {$0.hasPrefix("end-screens-\(stamp)_")},"rolls over: \(parts)")
        expect(rows.count==4 && ["$1","$2","$3","$4"].allSatisfy {p in rows.contains {$0.contains("\"\(p)\"")}},"no line dropped: \(rows.count) in \(parts)")
        expect(parts.allSatisfy {((try? FileManager.default.attributesOfItem(atPath:small.appendingPathComponent($0).path)[.size] as? Int) ?? 0)<=400},"each part within its limit")
        // Relaunched the same day: a short line goes on in the last part, not in
        // the slack of part 1 (upgrade recheck R1). 300-byte lines, 500-byte parts.
        let relaunch=FileManager.default.temporaryDirectory.appendingPathComponent("end-log-relaunch-\(UUID().uuidString)",isDirectory:true)
        let first=EndScreenLog(folder:relaunch,limit:500)
        for payout in ["$1","$2"] {first.note(tiles("GAME OVER","20F8",payout),["mode":"ended"],now:day)}
        Thread.sleep(forTimeInterval:0.3)
        EndScreenLog(folder:relaunch,limit:500).note([["t":"MISSED","x":0.25,"y":0.198,"w":0.5,"h":0.051]],[:],now:day)
        Thread.sleep(forTimeInterval:0.3)
        let read={(n:Int) in (try? String(contentsOf:relaunch.appendingPathComponent(EndScreenLog.name(stamp,n)),encoding:.utf8)) ?? ""}
        expect(!read(1).contains("MISSED") && read(2).contains("MISSED") && read(2).contains("\"$2\""),"relaunch goes on in the last part: \(read(1).count) B, \(read(2).count) B")
        try? FileManager.default.removeItem(at:relaunch)
        try? FileManager.default.removeItem(at:small)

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
