import AppKit
@main struct Render {
    @MainActor static func main() throws {
        let widths=[32,34,36,38,40,42,45,50,56,76]
        let ratios=[(3,4),(4,5),(15,20),(99,100),(123,456),(12,12),(0,112),(0,0)]
        #if !REFERENCE
        var checks=0
        for width in 32...96 {
            for pt in [CGFloat(10),13.25,18] {
                for (over,n) in ratios + [(0,1),(1,1),(2,3),(1,4),(345,399),(499,499),(499,500),(0,500)] {
                    let card=LiveCard(name:"Player",pace:"Med",defense:"Avg",minutes:"Med",era:2015,pid:1,ppg:nil)
                    let mark=Mark(card:card,reason:n==0 ? "0 matches":nil,left:0,right:1,y:0.5,height:0.05,
                        rate:n==0 ? nil:Double(over)/Double(n),line:15.5,over:over,n:n)
                    for (solved,room) in [(false,CGFloat.infinity),(true,.infinity),(false,15.9),(true,15.9),(false,10.4),(true,10.4)] {
                        let layout=BadgeLayout.make(mark,space:CGFloat(width),size:pt,color:.white,room:room,solved:solved)!
                        precondition(layout.width<=CGFloat(width) && layout.height<=min(24,room))
                        let word=layout.text.string, fraction="\(over)/\(n)"
                        if n==0 {precondition(word=="0 games" || (width<34 && word=="—"))}
                        // One to four games, all and none show their count, never a percentage.
                        else if n<Mark.leastMatches || over==0 || over==n {precondition(word==fraction)}
                        else {precondition(word==String(format:"%.1f%%",100*Double(over)/Double(n)))}
                        // One line, with the tag beside the rate and both inside the badge.
                        let tag=layout.tag.map {ceil($0.size().width)+4} ?? 0
                        precondition(layout.text.size().width+tag<=layout.width-3)
                        // Clear of the 2.5 pt outline at the recorded window size and above.
                        if width>=49 && !solved {precondition(layout.text.size().width+5<=layout.width)}
                        let font=layout.text.attribute(.font,at:0,effectiveRange:nil) as! NSFont
                        precondition(font.pointSize>=9 && font.capHeight<=layout.height-3)
                        precondition(solved || layout.tag==nil)
                        if solved && width>=49 {precondition(["SOLVED","✓"].contains(layout.tag?.string))}
                        if solved && width>=96 {precondition(layout.tag?.string=="SOLVED")}
                        // 1.14.3: the ★ badge's glyph never changes the value, its size or its
                        // tag; with no room at that size it is dropped and the fill alone shows it.
                        let starred=BadgeLayout.make(mark,space:CGFloat(width),size:pt,color:.white,room:room,solved:solved,star:true)!
                        let starFont=starred.text.attribute(.font,at:0,effectiveRange:nil) as! NSFont
                        precondition(starred.text.string==word && starFont.pointSize==font.pointSize && starFont.fontName==font.fontName &&
                                     starred.tag?.string==layout.tag?.string && starred.width<=CGFloat(width) && starred.height==layout.height)
                        if let glyph=starred.star {precondition(starred.text.size().width+ceil(glyph.size().width)+2+tag<=starred.width-3)}
                        // With the orange ring of a less-sure ★, at least 3.5 points a side.
                        if let glyph=starred.star,mark.rate != nil && mark.lessSure {
                            precondition(starred.text.size().width+ceil(glyph.size().width)+2+tag+7<=starred.width,"ring \(over)/\(n) at \(width) pt")
                        }
                        if width>=90 && pt<=13.25 && !solved {precondition(starred.star != nil,"no room for the star at \(width) pt")}
                        precondition(layout.star==nil)
                        checks+=1
                    }
                    precondition(BadgeLayout.make(mark,space:31,size:pt,color:.white)==nil)
                }
            }
        }
        print("Verified \(checks) badge layouts, one line each, with and without SOLVED, including missing, zero, perfect and three-digit counts")
        #endif
        let w=900,h=360
        let rep=NSBitmapImageRep(bitmapDataPlanes:nil,pixelsWide:w*2,pixelsHigh:h*2,bitsPerSample:8,samplesPerPixel:4,hasAlpha:true,isPlanar:false,colorSpaceName:.deviceRGB,bytesPerRow:0,bitsPerPixel:0)!
        let ctx=NSGraphicsContext(bitmapImageRep:rep)!
        ctx.cgContext.translateBy(x:0,y:CGFloat(h*2))
        ctx.cgContext.scaleBy(x:2,y:-2)
        NSGraphicsContext.current=NSGraphicsContext(cgContext:ctx.cgContext,flipped:true)
        NSColor(calibratedWhite:0.18, alpha:1).setFill()
        NSRect(x:0,y:0,width:w,height:h).fill()
        let view=BadgeView(frame:NSRect(x:0,y:0,width:w,height:h))
        let card=LiveCard(name:"Player",pace:"Med",defense:"Avg",minutes:"Med",era:2015,pid:1,ppg:nil)
        view.best=Mark.Rank(typical:nil,h:1000)
        for (i,width) in widths.enumerated() {
            let x=CGFloat(i*90+45)
            ("\(width) pt" as NSString).draw(at:NSPoint(x:x-14,y:4),withAttributes:[.foregroundColor:NSColor.white,.font:NSFont.systemFont(ofSize:11)])
            for (j,(over,n)) in ratios.enumerated() {
                let left=(x-CGFloat(width)/2)/CGFloat(w)
                let right=(x+CGFloat(width)/2)/CGFloat(w)
                view.marks.append(Mark(card:card,reason:n==0 ? "0 matches":nil,left:left,right:right,y:CGFloat(45+j*47)/CGFloat(h),height:0.05,rate:n==0 ? nil:Double(over)/Double(n),line:15.5,over:over,n:n))
            }
        }
        var board=LiveBoard()
        let round=[["t":"Round 2"]]
        var mark=Mark(card:card,reason:nil,left:0,right:1,y:0.5,height:0.05,rate:0.68,line:22.5,over:17,n:25)
        _=board.accept([mark],boxes:round)
        precondition(board.best==Mark.Rank(typical:nil,h:680))
        for v in [Double.nan,Double.infinity,-0.1,1.25,0.5] {
            mark.rate=v
            let layout=BadgeLayout.make(mark,space:88,size:13,color:.white)
            precondition(layout?.text.string=="Invalid")
            _=board.accept([mark],boxes:round)
            precondition(board.best==nil)
        }
        // 1.14.5: a frame that reads another line is held and the board kept, with
        // its best card. A misread keeps the board's players, so it is held however
        // long it lasts once the board's line was read on more frames (short-board
        // audit A, S3). Other players than ten on one board are a new board at once
        // (S4). Otherwise the same other line on 3 frames in a row is a new board.
        let lineAt={(line:Double,pid:Int) in Mark(card:LiveCard(name:"Player",pace:"Med",defense:"Avg",minutes:"Med",era:2015,pid:pid,ppg:nil),
            reason:nil,left:0,right:1,y:0.5,height:0.05,rate:0.68,line:line,over:17,n:25)}
        var lined=LiveBoard()
        precondition(lined.accept([lineAt(18.5,1),lineAt(18.5,2)],boxes:round).count==2 && !lined.held)
        let keptBest=lined.best
        precondition(keptBest != nil && lined.accept([lineAt(10.5,2)],boxes:round).isEmpty && lined.held && lined.best==keptBest &&
                     lined.warning==LiveBoard.misread)
        precondition(lined.accept([lineAt(18.5,3)],boxes:round).count==1 && !lined.held && lined.warning==nil)
        for _ in 1...LiveBoard.newLine+3 {precondition(lined.accept([lineAt(18.5,4)],boxes:round).count==1 && !lined.held)}
        for _ in 1...LiveBoard.newLine+2 {precondition(lined.accept([lineAt(10.5,1),lineAt(10.5,2)],boxes:round).isEmpty && lined.held && lined.best==keptBest)}
        precondition(lined.accept([lineAt(18.5,1),lineAt(18.5,2)],boxes:round).count==2 && !lined.held)
        // A board whose first frame read the wrong line: the right one, read on more frames, takes over.
        var first=LiveBoard()
        precondition(first.accept([lineAt(10.5,1),lineAt(10.5,2)],boxes:round).count==2)
        for _ in 1..<LiveBoard.newLine {precondition(first.accept([lineAt(18.5,1),lineAt(18.5,2)],boxes:round).isEmpty && first.held)}
        precondition(first.accept([lineAt(18.5,1),lineAt(18.5,2)],boxes:round).count==2 && !first.held)
        // Ten players read, then other players on another line: the next board, at once.
        var full=LiveBoard()
        precondition(full.accept((1...10).map {lineAt(18.5,$0)},boxes:round).count==10)
        precondition(full.accept([lineAt(13.5,11),lineAt(13.5,12)],boxes:round).count==2 && !full.held && full.warning==nil)
        // Two players read, one other player on another line: not proven, so 3 frames.
        var few=LiveBoard()
        precondition(few.accept([lineAt(18.5,1),lineAt(18.5,2)],boxes:round).count==2)
        for _ in 1..<LiveBoard.newLine {precondition(few.accept([lineAt(13.5,20)],boxes:round).isEmpty && few.held)}
        precondition(few.accept([lineAt(13.5,20)],boxes:round).count==1 && !few.held)
        mark.over=1;mark.n=16;mark.rate=1.0/16
        precondition(mark.displayedH==63)
        precondition(BadgeLayout.make(mark,space:88,size:13,color:.white)?.text.string=="6.3%")
        mark.over=3;mark.n=4;mark.rate=0.75
        for width in 32...200 {
            precondition(BadgeLayout.make(mark,space:CGFloat(width),size:13,color:.white)!.text.string=="3/4")
        }
        // The same boards go through the panel's ranking in check-ladder.cjs.
        let cases=try JSONSerialization.jsonObject(with:Data(contentsOf:URL(fileURLWithPath:"overlay/rank-cases.json"))) as! [String:Any]
        precondition(cases["leastMatches"] as! Int==Mark.leastMatches)
        let outlined=BadgeView(frame:NSRect(x:0,y:0,width:w,height:h))
        for board in cases["boards"] as! [[String:Any]] {
            let dealt=(board["counts"] as! [[Int]]).enumerated().map {i,c in
                Mark(card:LiveCard(name:"Player",pace:"Med",defense:"Avg",minutes:"Med",era:2015,pid:100+i,ppg:nil),
                     reason:c[1]==0 ? "0 matches":nil,left:0,right:1,y:0.5,height:0.05,
                     rate:c[1]==0 ? nil:Double(c[0])/Double(c[1]),line:22.5,over:c[0],n:c[1])
            }
            var live=LiveBoard()
            outlined.emphasize=true
            outlined.marks=live.accept(dealt,boxes:round)
            outlined.best=live.best
            let found=outlined.marks.map {m in outlined.outline(m).map {$0 == .top ? "top":"near"} ?? ""}
            precondition(found==board["marks"] as! [String],"\(board["name"]!) \(found)")
            // Cards scrolled away still hold the best rate of their board.
            for one in dealt {
                outlined.marks=live.accept([one],boxes:round)
                precondition(outlined.best==live.best)
            }
            outlined.emphasize=false            // the panel compares estimates
            precondition(outlined.marks.allSatisfy {outlined.outline($0)==nil})
        }
        print("Overlay outline matched the panel's ★ and ◆ on \((cases["boards"] as! [Any]).count) boards, none under \(Mark.leastMatches) games")
        mark.over=9;mark.n=3;mark.rate=0.75
        precondition(!mark.validReading)
        mark.n=12;mark.estimate=1.25
        precondition(!mark.validReading)
        mark.estimate=nil
        _=board.accept([mark],boxes:round)
        precondition(board.best?.h==750)
        _=board.accept([],boxes:round)
        precondition(board.best==nil)
        print("Invalid count, rate, estimate and stale badge checks passed")
        // Typical: the badge shows the panel's whole percent (Realistic.whole,
        // halves up after six decimals). The star and outline follow it too.
        var real=Mark(card:card,reason:nil,left:0,right:1,y:0.5,height:0.05,rate:0.75,line:22.5,over:9,n:12)
        for (value,shown) in [(0.645,"65%"),(0.6449999999,"65%"),(0.644999,"64%"),(0.6449,"64%"),(0.0,"0%"),(1.0,"100%"),(0.005,"1%"),(0.61499,"61%")] {
            real.typical=value
            precondition(real.validReading && BadgeLayout.make(real,space:88,size:13,color:.white)?.text.string==shown,"\(value)")
            precondition(real.rankedH==750)
        }
        // All or none cleared: still the realistic chance, not 12/12.
        real.over=12;real.rate=1;real.typical=0.88
        precondition(BadgeLayout.make(real,space:88,size:13,color:.white)?.text.string=="88%")
        real.over=9;real.rate=0.75
        for bad in [Double.nan,.infinity,-0.01,1.01] {
            real.typical=bad
            precondition(!real.validReading && BadgeLayout.make(real,space:88,size:13,color:.white)?.text.string=="Invalid")
        }
        // Only a ranked card without a problem may carry one.
        real.typical=0.6
        real.n=4;real.over=3;real.rate=0.75
        precondition(!real.validReading)
        real.n=12;real.over=9;real.reason="0 matches"
        precondition(!real.validReading)
        real.reason=nil
        // Typical reversed against H: the outline follows the badge number.
        var other=Mark(card:LiveCard(name:"Other",pace:"Med",defense:"Avg",minutes:"Med",era:2015,pid:2,ppg:nil),reason:nil,
                   left:0,right:1,y:0.5,height:0.05,rate:0.7,line:22.5,over:7,n:10)
        other.typical=0.66
        var ordered=LiveBoard()
        let shown=ordered.accept([real,other],boxes:round)
        let rings=BadgeView(frame:NSRect(x:0,y:0,width:w,height:h))
        rings.best=ordered.best
        precondition(ordered.best==Mark.Rank(typical:66,h:700) && rings.outline(shown[0])==nil && rings.outline(shown[1]) == .top)
        precondition(shown.map {BadgeLayout.make($0,space:88,size:13,color:.white)!.text.string}==["60%","66%"])
        // The ★ keeps the panel's few-games / all-none warning as an orange ring.
        precondition(rings.ring(shown[1])==nil && rings.ring(shown[0])==nil)
        for (over,n) in [(4,6),(9,9),(0,12)] {
            var few=shown[1]
            few.over=over;few.n=n;few.rate=Double(over)/Double(n)
            rings.best=few.rank
            precondition(rings.outline(few) == .top && rings.ring(few) == .systemOrange,"\(over)/\(n)")
        }
        rings.best=ordered.best
        // The same Typical boards go through Ladder.rank 'Typical' in check-ladder.cjs.
        for board in cases["typical"] as! [[String:Any]] {
            let values=board["typical"] as! [Any]
            let dealt=(board["counts"] as! [[Int]]).enumerated().map {i,c in
                var m=Mark(card:LiveCard(name:"Player",pace:"Med",defense:"Avg",minutes:"Med",era:2015,pid:200+i,ppg:nil),
                     reason:c[1]==0 ? "0 matches":nil,left:0,right:1,y:0.5,height:0.05,
                     rate:c[1]==0 ? nil:Double(c[0])/Double(c[1]),line:22.5,over:c[0],n:c[1])
                if c[1]>=Mark.leastMatches {m.typical=(values[i] as? NSNumber)?.doubleValue}
                return m
            }
            var live=LiveBoard()
            let marks=live.accept(dealt,boxes:round)
            rings.best=live.best
            let found=marks.map {m in rings.outline(m).map {$0 == .top ? "top":"near"} ?? ""}
            precondition(found==board["marks"] as! [String],"\(board["name"]!) \(found)")
        }
        // No card outside the star shows a higher badge % than a starred one.
        var seed:UInt64=0x9E3779B97F4A7C15
        func next(_ k:Int) -> Int {seed=seed &* 6364136223846793005 &+ 1442695040888963407;return Int((seed>>33)%UInt64(k))}
        for _ in 0..<4000 {
            let dealt=(0..<10).map {i -> Mark in
                let n=next(30), over=n==0 ? 0:next(n+1)
                var m=Mark(card:LiveCard(name:"Player",pace:"Med",defense:"Avg",minutes:"Med",era:2015,pid:300+i,ppg:nil),
                     reason:n==0 ? "0 matches":nil,left:0,right:1,y:0.5,height:0.05,
                     rate:n==0 ? nil:Double(over)/Double(n),line:22.5,over:over,n:n)
                if n>=Mark.leastMatches && next(10)>0 {m.typical=Double(next(1001))/1000}
                return m
            }
            var live=LiveBoard()
            let marks=live.accept(dealt,boxes:round)
            rings.best=live.best
            let starred=marks.filter {rings.outline($0) == .top}
            if marks.contains(where:{$0.shownTypical != nil}) {
                let top=starred.compactMap(\.shownTypical).min()!
                precondition(marks.filter {rings.outline($0) != .top}.allSatisfy {($0.shownTypical ?? -1)<=top})
            }
        }
        // Changed hints clear the Typical with the rate.
        var moved=Mark(card:LiveCard(name:"Player",pace:"Fast",defense:"Avg",minutes:"Med",era:2015,pid:1,ppg:nil),reason:nil,
                   left:0,right:1,y:0.5,height:0.05,rate:0.75,line:22.5,over:9,n:12)
        moved.typical=0.6
        let hinted=ordered.accept([moved],boxes:round)
        precondition(hinted[0].typical==nil && hinted[0].validReading && BadgeLayout.make(hinted[0],space:88,size:13,color:.white)?.text.string=="Hints?")
        print("Typical badges: whole percent like the panel, invalid values refused, outline follows Typical")
        // SOLVED needs the same player, era, hints and PPG, and any change of
        // marks removes it.
        func solvedCard(_ pid:Int,_ ppg:Double?,_ minutes:String="Med") -> LiveCard {
            LiveCard(name:"Solved",pace:"Med",defense:"Avg",minutes:minutes,era:2015,pid:pid,ppg:ppg)
        }
        func at(_ card:LiveCard,_ i:Int,reason:String?=nil) -> Mark {
            Mark(card:card,reason:reason,left:CGFloat(i*90+10)/CGFloat(w),right:CGFloat(i*90+80)/CGFloat(w),
                 y:340.0/CGFloat(h),height:0.05,rate:0.75,line:15.5,over:15,n:20)
        }
        let answer=solvedCard(7,17.1)
        view.solved=[answer.bookKey!]
        precondition(view.isSolved(at(answer,0)))
        for other in [solvedCard(7,17.2),solvedCard(8,17.1),solvedCard(7,17.1,"High"),solvedCard(8,nil)] {
            precondition(!view.isSolved(at(other,0)))
        }
        precondition(!view.isSolved(at(answer,0,reason:"Check hints")))
        // A PPG missing on one frame contradicts nothing. The panel holds the rule
        // for a board whose PPG was never read. One that is read later must be
        // confirmed first.
        precondition(view.isSolved(at(solvedCard(7,nil),0)))
        view.solved=[solvedCard(7,nil).bookKey!]
        precondition(view.isSolved(at(solvedCard(7,nil),0)) && !view.isSolved(at(answer,0)))
        view.marks += [at(answer,0),at(solvedCard(7,17.2),1)]
        precondition(view.solved.isEmpty && !view.isSolved(at(answer,0)))
        view.solved=[answer.bookKey!]
        let kept=view.marks
        view.marks=[]
        precondition(view.solved.isEmpty)
        view.marks=kept
        precondition(view.solved.isEmpty)
        // The tag stays through new frames of the confirmed board, and only there.
        let ten=(0..<10).map {solvedCard(20+$0,15+Double($0))}, pick=ten[2]
        let confirmed=BadgeView.SolvedBoard(round:1,line:15.5,cards:Set(ten.map{$0.bookKey!}),answer:[pick.bookKey!])
        func next(_ marks:[Mark],round:Int=1) -> Bool {
            view.marks=[]                       // a changed picture clears it
            precondition(view.solved.isEmpty)
            view.marks=marks
            view.keepSolved(round:round)
            return !view.solved.isEmpty
        }
        func confirm() {view.marks=[at(pick,0),at(ten[3],1)];view.showSolved(confirmed);precondition(view.isSolved(at(pick,0)))}
        confirm()
        precondition(next([at(pick,0),at(ten[3],1)]) && next([at(ten[4],0),at(pick,1)]) && next([at(ten[5],0)]))
        precondition(view.isSolved(at(pick,0)) && !view.isSolved(at(ten[5],0)))
        var otherLine=at(pick,0);otherLine=Mark(card:pick,reason:nil,left:otherLine.left,right:otherLine.right,y:otherLine.y,
                                              height:otherLine.height,rate:0.75,line:16.5,over:15,n:20)
        for (marks,round) in [([at(pick,0),at(solvedCard(99,17),1)],1),([at(pick,0),at(solvedCard(23,18.1),1)],1),
                              ([at(pick,0),at(solvedCard(99,nil),1)],1),([at(pick,0,reason:"Check hints")],1),
                              ([otherLine],1),([at(pick,0)],2),([at(pick,0)],0),([],1)] {
            confirm()
            precondition(!next(marks,round:round))
            precondition(!next([at(pick,0)]))   // forgotten until the book confirms again
        }
        // A PPG that this frame does not show.
        confirm()
        for frame in 0..<20 {precondition(next([at(pick,0),at(frame%2==0 ? solvedCard(23,nil):ten[3],1)]))}
        // A board with one PPG never read, beside the answer or in it.
        for unread in [3,2] {
            let board=ten.enumerated().map {$0==unread ? solvedCard(20+$0,nil):$1}
            let keys=BadgeView.SolvedBoard(round:1,line:15.5,cards:Set(board.map{$0.bookKey!}),answer:[board[2].bookKey!])
            func confirm() {view.marks=[at(board[2],0),at(board[3],1)];view.showSolved(keys);precondition(view.isSolved(at(board[2],0)))}
            confirm()
            for _ in 0..<20 {precondition(next([at(board[2],0),at(board[3],1)]) && view.isSolved(at(board[2],0)))}
            precondition(next([at(board[5],0)]) && !next([at(ten[unread],0),at(board[5],1)]))
            confirm()
            precondition(!next([at(board[2],0),at(solvedCard(99,nil),1)]))
        }
        // One card without a name beside cards of the board: 3 frames in a row.
        func nameless(_ i:Int) -> Mark {
            at(LiveCard(name:"Mo Willliams",pace:"Med",defense:"Avg",minutes:"Med",era:2015,pid:nil,ppg:17),i,reason:"Check name")
        }
        let glitch=[at(pick,0),nameless(1)], clean=[at(pick,0),at(ten[3],1)]
        confirm()
        for frame in 0..<20 {precondition(next(frame%2==0 ? glitch:clean))}
        precondition(next(glitch) && view.isSolved(at(pick,0)) && !view.isSolved(nameless(1)))
        precondition(next(glitch) && next(glitch) && !next(glitch) && !next(clean))
        // A different card beside it, two of them, or an eleventh card: at once.
        for marks in [[at(pick,0),nameless(1),at(solvedCard(99,17),2)],[at(pick,0),nameless(1),nameless(2)],[nameless(0)],
                      ten.enumerated().map{at($1,$0)}+[nameless(10)]] {
            confirm()
            precondition(!next(marks) && !next(clean))
        }
        confirm()
        precondition(!next(glitch,round:2))
        confirm()
        view.forgetSolved()                     // a logged loss
        precondition(view.solved.isEmpty && !next([at(pick,0)]))
        // Without all ten cards it is never kept.
        view.marks=[at(pick,0)]
        view.showSolved(.init(round:1,line:15.5,cards:[pick.bookKey!],answer:[pick.bookKey!]))
        precondition(view.isSolved(at(pick,0)) && !next([at(pick,0)]))
        view.marks=kept
        view.solved=[answer.bookKey!]
        print("Solved mark matched one exact card, stayed on its own board and cleared with any other frame")
        view.draw(view.bounds)
        NSGraphicsContext.current=nil
        try clearOfCard(CommandLine.arguments.count>2 ? CommandLine.arguments[2] : "overlay/badge-cases.json")
        try rep.representation(using:.png,properties:[:])!.write(to:URL(fileURLWithPath:CommandLine.arguments[1]))
    }
    // Text boxes of recorded frames through the app's own scoring, then each
    // badge against every other text on the screen.
    @MainActor static func clearOfCard(_ path:String) throws {
        let frames=try JSONSerialization.jsonObject(with:Data(contentsOf:URL(fileURLWithPath:path))) as! [[String:Any]]
        let scorer=try Scoring(modelURL:URL(fileURLWithPath:"overlay/model.cjs"),dataURL:URL(fileURLWithPath:"build/overlay-data.json"))
        var badges=0,closest=CGFloat.infinity
        for frame in frames {
            let boxes=frame["boxes"] as! [[String:Any]]
            let marks=try scorer.score(boxes:boxes,extra:[],sample:"rs").marks
            precondition(marks.count==frame["badges"] as! Int,"\(frame["name"]!)")
            for size in [NSSize(width:200,height:378),NSSize(width:288,height:545),NSSize(width:320,height:606),
                         NSSize(width:390,height:738),NSSize(width:576,height:1090)] {
                let view=BadgeView(frame:NSRect(origin:.zero,size:size))
                for solved in [false,true] {
                    view.marks=marks
                    if solved {view.solved=Set(marks.compactMap(\.card.bookKey))}
                    for mark in marks {
                        precondition(mark.top != nil && mark.bottom != nil && view.isSolved(mark)==(solved && mark.card.pid != nil))
                        let badge=view.badge(mark)!
                        precondition(badge.layout.height<=(mark.bottom!-mark.top!)*size.height-2 && badge.layout.height<=24)
                        for box in boxes {
                            let r=NSRect(x:(box["x"] as! Double)*size.width,y:(box["y"] as! Double)*size.height,
                                         width:(box["w"] as! Double)*size.width,height:(box["h"] as! Double)*size.height)
                            precondition(!r.intersects(badge.rect),"\(frame["name"]!) \(size) \(mark.card.name) covers \(box["t"]!)")
                            if r.minX<badge.rect.maxX && r.maxX>badge.rect.minX {
                                closest=min(closest,max(badge.rect.minY-r.maxY,r.minY-badge.rect.maxY))
                            }
                        }
                        badges+=1
                        // Without the gap it is still one line, on the line of the years.
                        var plain=mark;plain.top=nil
                        let old=view.badge(plain)!
                        precondition(abs(old.rect.midY-mark.y*size.height)<=0.5 && old.rect.height<=24)
                    }
                }
            }
        }
        print("\(badges) badges on \(frames.count) recorded frames at 5 window sizes cover no name, hint or other text. Closest \(String(format:"%.1f",closest)) pt")
        try cashTips(frames,scorer)
    }
    // 1.14.4: the cash-out tip on the game, over "Next payout" right of the
    // line to beat on every recorded board: inside the spot, hiding the whole
    // label and multiplier, clear of every other text box (the pick slot under
    // "Make N pick(s)" included) and every badge, 9 pt or more. Renders one
    // board's header at each size to checks/cash-tip.png.
    @MainActor static func cashTips(_ frames:[[String:Any]],_ scorer:Scoring) throws {
        let sizes=[NSSize(width:200,height:378),NSSize(width:288,height:545),NSSize(width:320,height:606),
                   NSSize(width:390,height:738),NSSize(width:576,height:1090)]
        var forms=[String:Int]()
        func rect(_ box:[String:Any],_ size:NSSize) -> NSRect {
            NSRect(x:(box["x"] as! Double)*size.width,y:(box["y"] as! Double)*size.height,
                   width:(box["w"] as! Double)*size.width,height:(box["h"] as! Double)*size.height)
        }
        func points(_ r:CGRect,_ size:NSSize) -> NSRect {
            NSRect(x:r.minX*size.width,y:r.minY*size.height,width:r.width*size.width,height:r.height*size.height)
        }
        for frame in frames {
            let boxes=frame["boxes"] as! [[String:Any]]
            let marks=try scorer.score(boxes:boxes,extra:[],sample:"rs").marks
            guard let found=GameScreens.tipSpot(boxes) else {preconditionFailure("no tip spot on \(frame["name"]!)")}
            let spot=BadgeView.TipSpot(area:found.area,cover:found.cover)
            // The pick slot: the picture centred under "Make N pick(s)", as tall as the line's number.
            let make=boxes.first {($0["t"] as! String).lowercased().hasPrefix("make ")}!
            let number=boxes.first {($0["t"] as! String).wholeMatch(of:#/[0-9]{1,2}(?:[.,][0-9])?(?: ?pts?)?/#) != nil &&
                abs(($0["y"] as! Double)-(make["y"] as! Double)-0.035)<0.02}!
            for size in sizes {
                let view=BadgeView(frame:NSRect(origin:.zero,size:size))
                view.marks=marks
                let area=points(spot.area,size), cover=points(spot.cover,size)
                let slot=NSRect(x:rect(make,size).midX-rect(number,size).height/2,y:rect(number,size).minY,
                                width:rect(number,size).height,height:rect(number,size).height)
                for (title,detail) in [("Cash out $6.25","Best 47% · needs 62%+"),("Cash out $250","Best 22% · needs 70%+"),("Under the need","Best 59% · needs 62%+")] {
                    let tip=BadgeView.CashTip(title:title,detail:detail,round:8,line:marks[0].line,quiet:title=="Under the need")
                    guard let layout=BadgeView.tipLayout(tip,spot:spot,in:view.bounds) else {preconditionFailure("no room \(size)")}
                    let fonts=layout.lines.map {($0.attribute(.font,at:0,effectiveRange:nil) as! NSFont).pointSize}
                    let words=layout.lines.map(\.string)
                    precondition(fonts.allSatisfy {$0>=9} && view.bounds.contains(layout.rect))
                    precondition(words==[title,detail] || words==[title] || words.joined(separator:" ")==title,"\(words)")
                    // The tip's box is rounded out to whole points, so an edge can pass the area by under 1 pt.
                    precondition(layout.rect.minX>=area.minX-1 && layout.rect.maxX<=area.maxX+1 &&
                                 layout.rect.minY>=area.minY-1 && layout.rect.maxY<=area.maxY+1,"\(frame["name"]!) \(size) tip off its spot")
                    precondition(layout.rect.contains(cover),"\(frame["name"]!) \(size) tip leaves part of the next payout showing")
                    precondition(!layout.rect.intersects(slot),"\(frame["name"]!) \(size) tip covers the pick slot")
                    // Only the next payout's own label and multiplier are hidden.
                    for box in boxes where !rect(box,size).intersects(cover) {
                        precondition(!rect(box,size).intersects(layout.rect),"\(frame["name"]!) \(size) tip covers \(box["t"]!)")
                    }
                    for mark in marks {if let badge=view.badge(mark) {precondition(!badge.rect.intersects(layout.rect))}}
                    let form=words==[title,detail] ? "two lines":words==[title] ? "title only":"title on two lines"
                    forms["\(Int(size.width)) pt \(form) \(Int(fonts[0].rounded(.down))) pt+",default:0]+=1
                }
            }
        }
        let shown=forms.sorted{$0.key.localizedStandardCompare($1.key) == .orderedAscending}
        print("Cash-out tip on \(frames.count) recorded boards at 5 window sizes hides the whole next payout, covers no other text, badge or pick slot: " +
              shown.map{"\($0.key) \($0.value)"}.joined(separator:", "))
        // The picture: one board's header at each size, its text boxes outlined.
        let frame=frames[1], boxes=frame["boxes"] as! [[String:Any]], marks=try scorer.score(boxes:boxes,extra:[],sample:"rs").marks
        let spot=GameScreens.tipSpot(boxes).map {BadgeView.TipSpot(area:$0.area,cover:$0.cover)}!
        let width=Int(sizes.map(\.width).reduce(0,+))+10*sizes.count, height=Int(sizes.map{$0.height*0.4}.max()!)
        let rep=NSBitmapImageRep(bitmapDataPlanes:nil,pixelsWide:width*2,pixelsHigh:height*2,bitsPerSample:8,samplesPerPixel:4,hasAlpha:true,
                                 isPlanar:false,colorSpaceName:.deviceRGB,bytesPerRow:0,bitsPerPixel:0)!
        let ctx=NSGraphicsContext(bitmapImageRep:rep)!
        ctx.cgContext.translateBy(x:0,y:CGFloat(height*2))
        ctx.cgContext.scaleBy(x:2,y:-2)
        NSGraphicsContext.current=NSGraphicsContext(cgContext:ctx.cgContext,flipped:true)
        NSColor(srgbRed:0.07,green:0.09,blue:0.1,alpha:1).setFill()
        NSRect(x:0,y:0,width:width,height:height).fill()
        var x:CGFloat=0
        for size in sizes {
            ctx.cgContext.saveGState()
            ctx.cgContext.translateBy(x:x,y:0)
            ctx.cgContext.clip(to:CGRect(x:0,y:0,width:size.width,height:size.height*0.4))
            for box in boxes {
                let r=rect(box,size)
                NSColor(white:0.5,alpha:1).setStroke()
                NSBezierPath(rect:r).stroke()
                (box["t"] as! NSString).draw(in:r,withAttributes:[.foregroundColor:NSColor(white:0.75,alpha:1),.font:NSFont.systemFont(ofSize:max(6,r.height*0.7))])
            }
            let view=BadgeView(frame:NSRect(origin:.zero,size:size))
            view.marks=marks
            view.tipSpot=spot
            view.cashTip=BadgeView.CashTip(title:"Cash out $6.25",detail:"Best 47% · needs 62%+",round:2,line:marks[0].line)
            view.draw(view.bounds)
            ctx.cgContext.restoreGState()
            x+=size.width+10
        }
        NSGraphicsContext.current=nil
        try rep.representation(using:.png,properties:[:])!.write(to:URL(fileURLWithPath:"checks/cash-tip.png"))
    }
}
