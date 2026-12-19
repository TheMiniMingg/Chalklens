// The game's own result and end screens, read for the ladder book (1.14.2).
// Frames from the Dec 15 recordings (Vision boxes, the balance removed) in
// screen-frames.json, each with what GameScreens must make of it. Then the end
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
        ["pick":GameScreens.pick(boxes) as Any? ?? NSNull(),"winners":GameScreens.winners(boxes) as Any? ?? NSNull(),
         "ladder":GameScreens.ladder(boxes)]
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
            for key in ["pick","winners","ladder"] {
                expect(json(got[key])==json(want[key]),"\(name) \(key)\n  got  \(json(got[key]))\n  want \(json(want[key]))")
            }
        }
        print(failures==0 ? "PASS \(assertions) screen readings":"FAIL \(failures) of \(assertions) screen readings")

        // End screens: each one that counts reaches the book once, with its payout,
        // and a payout counting up on the same screen keeps that screen's number.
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
        // The payout counts up on that same screen.
        runs.observe(tiles("GAME OVER","20F8","$10"),offer:false)
        runs.settle()
        expect(runs.lastEnd==SessionRuns.End(screen:1,won:2,cashed:true,payout:10,serial:2),"count up: \(String(describing:runs.lastEnd))")
        // The next game, a cash-out read once and settled after the quiet second.
        runs.observe(board,offer:true)
        runs.observe(tiles("CASHED OUT","40F8","$27.50"),offer:false)
        expect(runs.lastEnd?.serial==2,"not yet")
        runs.settle(after:runs.readingsSeen)
        expect(runs.lastEnd==SessionRuns.End(screen:2,won:4,cashed:true,payout:27.5,serial:3),"cash-out: \(String(describing:runs.lastEnd))")
        // A lone $8 under GAME OVER never counts by itself.
        runs.observe(board,offer:true)
        runs.observe(tiles("GAME OVER","00F8","$8"),offer:false)
        runs.settle(after:runs.readingsSeen)
        expect(runs.lastEnd?.serial==3,"lone $8")
        // A reconnect on the same Game Over reads a new screen; the book then ignores it.
        runs.observe(board,offer:true)
        runs.observe(tiles("GAME OVER","10F 8","$O"),offer:false)
        runs.observe(tiles("GAME OVER","10F8","$O"),offer:false)
        expect(runs.lastEnd?.screen==3 && runs.lastEnd?.won==1,"third screen")
        runs.interrupt()
        runs.observe(tiles("GAME OVER","10F8","$O"),offer:false)
        runs.observe(tiles("GAME OVER","10F 8","$O"),offer:false)
        expect(runs.lastEnd?.screen==4,"after a reconnect: \(String(describing:runs.lastEnd))")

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

        print(failures==0 ? "PASS \(assertions) checks":"FAIL \(failures) of \(assertions) checks")
        if failures>0 {exit(1)}
    }
}
