import AppKit
@main struct Render {
    @MainActor static func main() throws {
        let widths=[32,34,36,38,40,42,45,50,56,76]
        let ratios=[(3,4),(15,20),(99,100),(123,456),(12,12),(0,112),(0,0)]
        #if !REFERENCE
        var checks=0
        for width in 32...96 {
            for pt in [CGFloat(10),13.25,18] {
                for (over,n) in ratios + [(0,1),(1,1),(345,399),(499,499),(499,500),(0,500)] {
                    let card=LiveCard(name:"Player",pace:"Med",defense:"Avg",minutes:"Med",era:2015,pid:1,ppg:nil)
                    let mark=Mark(card:card,reason:n==0 ? "0 matches":nil,left:0,right:1,y:0.5,height:0.05,
                        rate:n==0 ? nil:Double(over)/Double(n),line:15.5,over:over,n:n)
                    let layout=BadgeLayout.make(mark,space:CGFloat(width),size:pt,color:.white)!
                    let words=layout.lines.map {$0.string}
                    precondition(layout.width<=CGFloat(width) && layout.height<=40)
                    if n==0 {precondition(words==["—"] || words==["0 games"])}
                    else if layout.stacked {
                        precondition(words==["H",String(over),String(n)])
                    } else {
                        let fraction="\(over)/\(n)"
                        precondition(words.count==2 && (words[1]=="H "+fraction ||
                            (words[0]==fraction && ["Hist.","History"].contains(words[1]))))
                        precondition(layout.lines.allSatisfy {$0.size().width<=layout.width-5})
                    }
                    precondition(BadgeLayout.make(mark,space:31,size:pt,color:.white)==nil)
                    checks+=1
                }
            }
        }
        print("Verified \(checks) badge layouts, including missing, zero, perfect and three-digit counts")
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
        view.bestH=1000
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
        precondition(board.bestH==680)
        for v in [Double.nan,Double.infinity,-0.1,1.25,0.5] {
            mark.rate=v
            let layout=BadgeLayout.make(mark,space:88,size:13,color:.white)
            precondition(layout?.lines.first?.string=="Invalid")
            _=board.accept([mark],boxes:round)
            precondition(board.bestH==nil)
        }
        mark.over=1;mark.n=16;mark.rate=1.0/16
        precondition(mark.displayedH==63)
        precondition(BadgeLayout.make(mark,space:88,size:13,color:.white)?.lines.first?.string=="6.3%")
        mark.over=9;mark.n=3;mark.rate=0.75
        precondition(!mark.validReading)
        mark.n=12;mark.estimate=1.25
        precondition(!mark.validReading)
        mark.estimate=nil
        _=board.accept([mark],boxes:round)
        precondition(board.bestH==750)
        _=board.accept([],boxes:round)
        precondition(board.bestH==nil)
        print("Invalid count, rate, estimate and stale badge checks passed")
        view.draw(view.bounds)
        NSGraphicsContext.current=nil
        try rep.representation(using:.png,properties:[:])!.write(to:URL(fileURLWithPath:CommandLine.arguments[1]))
    }
}
