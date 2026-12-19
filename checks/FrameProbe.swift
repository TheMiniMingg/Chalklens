// Offline only. Appended to a disposable copy of Overlay.swift for access to
// its private Frames. No NSApplication, stream, window, WebKit or Vision calls.
@main struct Probe {
    typealias Box=[String:Any]
    static func box(_ t:String, _ x:Int=169,_ y:Int=24,_ w:Int=34,_ h:Int=12)->Box {
        ["t":t,"x":CGFloat(x)/216,"y":CGFloat(y)/360,"w":CGFloat(w)/216,"h":CGFloat(h)/360]
    }
    static func image(_ tick:Int, change:(Int,Int)?=nil, scale:Int=1, scroll:Int=0, idle:Bool=false)->CGImage {
        let w=216*scale,h=360*scale
        var bytes=[UInt8](repeating:12,count:w*h)
        func patch(_ x:Int,_ y:Int,_ width:Int,_ height:Int){
            for j in y*scale..<(y+height)*scale {
                for i in x*scale..<(x+width)*scale {bytes[j*w+i]=230}
            }
        }
        if idle {
            // A moving loading bar on an otherwise empty dark image.
            patch(64+(tick%20)*4,180,9,3)
        } else {
            patch(11,24,110,4)
            patch(14,160+scroll,64,8)
            patch(140,244+scroll,30,4)
            patch(171,27,13,3)
            patch(187+(tick%6)*2,26,2,8)
        }
        if let (x,y)=change {patch(x,y,3,1)}
        return CGImage(width:w,height:h,bitsPerComponent:8,bitsPerPixel:8,bytesPerRow:w,
            space:CGColorSpaceCreateDeviceGray(),bitmapInfo:[],provider:CGDataProvider(data:Data(bytes) as CFData)!,
            decode:nil,shouldInterpolate:false,intent:.defaultIntent)!
    }
    // RGB raster in memory, independent of Vision. Fixed cards plus a red
    // segmented M:SS timer above a separate instruction. No font/UI access.
    static func red(_ seconds:Int,extra:Bool=false)->CGImage {
        let width=432,height=720
        var rgb=[UInt8](repeating:14,count:width*height*4)
        func paint(_ x:Int,_ y:Int,_ w:Int,_ h:Int,_ red:Bool=false) {
            for j in y..<(y+h) {
                for i in x..<(x+w) {
                    let k=(j*width+i)*4
                    rgb[k]=248
                    rgb[k+1]=red ? 59:230
                    rgb[k+2]=red ? 61:230
                    rgb[k+3]=255
                }
            }
        }
        let bars=[(2,0,9,3),(10,2,3,9),(10,11,3,9),(2,19,9,3),(0,11,3,9),(0,2,3,9),(2,9,9,3)]
        let segments=[63,6,91,79,102,109,125,7,127,111]
        for (x,n) in [(342,4),(366,seconds/10),(382,seconds%10)] {
            for (k,b) in bars.enumerated() where segments[n] & (1<<k) != 0 {
                paint(x+b.0,49+b.1,b.2,b.3,true)
            }
        }
        paint(359,55,3,3,true);paint(359,63,3,3,true)
        paint(22,52,84,12);paint(100,100,180,10)
        for y in [228,337,480] {paint(24,y,134,11);paint(236,y,144,11)}
        if extra {paint(360,94,12,4)}
        return CGImage(width:width,height:height,bitsPerComponent:8,bitsPerPixel:32,bytesPerRow:width*4,
            space:CGColorSpace(name:CGColorSpace.sRGB)!,bitmapInfo:CGBitmapInfo(rawValue:CGImageAlphaInfo.noneSkipLast.rawValue),
            provider:CGDataProvider(data:Data(rgb) as CFData)!,decode:nil,shouldInterpolate:false,intent:.defaultIntent)!
    }
    static func main() throws {
        #if BASE21
        let base=true
        #else
        let base=false
        #endif
        let clocks:[(String,[Box],Bool,Bool)]=[
            ("normal",[box("00:42")],true,true),
            ("short",[box("0:42")],false,true),
            ("spaced",[box("00 : 42")],false,true),
            ("split",[box("0",169,24,7),box(":",178,25,4,10),box("42",184,24,19)],false,true),
            ("malformed",[box("0:75")],false,false),
            ("mixed",[box("0:42 Make 1 pick")],false,false),
            ("wrong-place",[box("0:42",125)],false,false),
            ("duplicate",[box("0:42"),box("0:40",169,40)],false,false),
            ("unrelated",[box("0",169,24,7),box(":",178,60,4,10),box("42",184,24,19)],false,false),
            ("overlap",[box("0:42"),box("Pick 2",165,22,14,8)],false,false),
            ("missing",[],false,false)]
        var report=[String:[[String:[Double]]]]()
        // Simulate replacing two players at the same anchors during a scroll.
        // The callback simulates the token gate, not real badge painting.
        do {
            let boxes=[box("Round 1 1.25X",9,47,63,10),box("Make 2 picks",80,47,56,10),
                       box("Line to beat 18.5",49,76,90,11),box("4:56")]
            var board=LiveBoard(),visible=[Mark](),phases=[String](),token=0
            let f=Frames(received:{_ in},invalidate:{_ in visible=[];phases.append("clear")},
                         deliver:{_,n in precondition(visible.isEmpty);token=n;phases.append("submit")},
                         ended:{_ in preconditionFailure()})
            func mark(_ id:Int,_ over:Int,_ n:Int,_ x:CGFloat)->Mark {
                let card=LiveCard(name:"Fixture "+String(id),pace:"Med",defense:"Avg",minutes:"Med",era:2020,pid:id,ppg:20)
                return Mark(card:card,reason:nil,left:x,right:x+0.14,y:0.5,height:0.03,
                            rate:Double(over)/Double(n),line:18.5,over:over,n:n)
            }
            func apply(_ marks:[Mark],_ n:Int) {
                guard f.stamp==n else {return}
                f.setClock(boxes,token:n)
                visible=board.accept(marks,boxes:boxes)
            }
            let oldMarks=[mark(1,5,6,0.2),mark(2,17,20,0.7)]
            f.acceptImage(image(0))
            let old=token
            apply(oldMarks,old)
            precondition(visible.compactMap{$0.displayedH}==[833,850])
            f.acceptImage(image(0,scroll:-8))
            let middle=token
            precondition(old != middle && visible.isEmpty)
            f.acceptImage(image(0,scroll:-20))
            apply(oldMarks,old);apply(oldMarks,middle)
            precondition(token != middle && visible.isEmpty)
            apply([mark(3,1,5,0.2),mark(4,2,5,0.7)],token)
            apply(oldMarks,old)
            precondition(visible.compactMap{$0.displayedH}==[200,400] && visible.compactMap{$0.card.pid}==[3,4])
            precondition(phases==["clear","submit","clear","submit","clear","submit"])
            precondition(board.accept([],boxes:boxes).isEmpty && board.bestH==nil)
            precondition(board.accept(oldMarks,boxes:boxes+[box("Round 2",3,62,45,10)]).isEmpty)
            print("PASS scroll clears before submit, rejects late stamps, replaces 83.3/85.0 at same positions, empty and ambiguous clear")
        }
        for round in [1,2] {
            let label=box(round==1 ? "Round 1 1.25X":"Round 2 Next payout 2X",9,47,63,10)
            let cue=box(round==1 ? "Make 2 picks":"Make 1 pick",80,47,56,10)
            let line=box("Line to beat 11.5",49,76,90,11)
            var clears=0,submissions=0
            let f=Frames(received:{_ in},invalidate:{_ in clears+=1},deliver:{_,_ in submissions+=1},ended:{_ in exit(1)})
            var series=[[String:[Double]]]()
            for seconds in stride(from:56,through:47,by:-1) {
                let timer=box("4:\(seconds)")
                // Same geometry. Alternate OCR order to challenge flattened intake.
                let boxes=seconds.isMultiple(of:2) ? [label,cue,timer,line]:[timer,label,cue,line]
                f.acceptImage(red(seconds))
                f.setClock(boxes,token:f.stamp)
                series.append(Reader.terms(in:boxes))
            }
            print("R\(round) red 4:56 through 4:47",clears-1,"clears after initial frame;",series.map{$0["picks"] ?? []})
            guard clears==submissions,clears==(base ? 10:1) else {exit(1)}
            f.acceptImage(red(46,extra:true))
            precondition(clears==(base ? 11:2))
            report["red\(round)"]=series
        }
        for (name,boxes,old,fixed) in clocks {
            var delivered=[Int](),sequence=[String](),fresh=0
            let f=Frames(received:{_ in fresh+=1},invalidate:{_ in sequence.append("clear")},
                         deliver:{_,n in delivered.append(n);sequence.append("deliver")},ended:{_ in preconditionFailure()})
            f.acceptImage(image(0))
            for _ in 0..<20 {f.acceptImage(image(0))}
            precondition(delivered==[1])
            for tick in 1...20 {
                f.setClock(boxes,token:f.stamp)
                f.acceptImage(image(tick))
            }
            let masked=base ? old:fixed
            print(name,"repeated=0 tick invalidations=\(delivered.count-1) fresh=\(fresh)")
            guard delivered.count==(masked ? 1:21),fresh==41 else {exit(1)}
            for point in [(164,27),(207,26),(175,39),(180,18),(82,22),(91,119),(45,171),(150,250)] {
                f.setClock(boxes,token:f.stamp)
                let n=f.stamp
                f.acceptImage(image(2,change:point))
                guard f.stamp==n+1 else {print("missed",point);exit(1)}
                f.acceptImage(image(2))
            }
            let n=f.stamp
            f.setClock(boxes,token:n)
            f.acceptImage(image(2,scale:2))
            f.setClock(boxes,token:n)
            f.acceptImage(image(3,scale:2))
            precondition(f.stamp==n+2)
            f.acceptImage(image(0).cropping(to:CGRect(x:0,y:0,width:2,height:2))!)
            f.acceptImage(image(3,scale:2))
            precondition(f.stamp==n+4 && sequence==delivered.flatMap{_ in ["clear","deliver"]})
        }
        for round in [1,2] {
            let prefix=round==1 ? "Round 1 1.25X Make 2 picks":"Round 2 Next payout 2X Make 1 pick"
            let heading=box(prefix,8,18,114,10),line=box("Line to beat 11.5",50,48,90,12)
            let variants:[[Box]]=[
                [heading,line],[heading,box("0:42"),line],[heading,box("00 : 42"),line],
                [heading]+clocks[3].1+[line],
                [heading,box("22.5 Avg. PPG",19,140,52,10),line],
                [heading,box("22.5",19,130,22,10),box("Avg. PPG",19,142,32,10),line]]
            let terms=variants.map {Reader.terms(in:$0)}
            report["R\(round)"]=terms
            print("R\(round) clean, short, spaced, split, combined PPG, separate PPG",terms.map{$0["picks"] ?? []})
            let expected:[Double]=[round==1 ? 2:1]
            guard terms.enumerated().allSatisfy({i,t in t["picks"]==(base && i>0 ? [-1]:expected)}) else {exit(1)}
            let bad=["+ 1","or 2","& 2","2 required","2 more","2 remaining","if tied","/2","then 2","2","×2","Pick 1+","Make ? picks"]
            for tail in bad {
                let result=Reader.terms(in:[heading,box("0:42"),box(tail,30,36,40,9),line])
                guard result["picks"]?.contains(-1)==true else {print("unsafe suffix",tail,result);exit(1)}
            }
            let dual=Reader.terms(in:[heading,box("0:42"),box(round==1 ? "Make 1 pick":"Make 2 picks",21,35,60,10),line])
            if !base {precondition(Set(dual["picks"] ?? [])==[1,2])}
            let unclear=Reader.terms(in:[box(prefix+" or 1",8,18,114,10),line])
            let retry=Reader.terms(in:Reader.retryEvidence([box(prefix+" or 1",8,18,114,10),line],variants[0]))
            precondition(retry["picks"]==expected+[-1])
            report["bad\(round)"]=[unclear,dual,retry]
        }
        #if BASE22
        do {
            var changes=0,submissions=0
            let f=Frames(received:{_ in},invalidate:{_ in changes+=1},deliver:{_,_ in submissions+=1},ended:{_ in preconditionFailure()})
            for i in 0..<120 {f.acceptImage(image(i,idle:true))}
            precondition(changes==120 && submissions==120)
            for _ in 0..<120 {f.acceptImage(image(119,idle:true))}
            precondition(changes==120 && submissions==120)
            print("PASS build 22 animated idle input 120 changed frames / 120 invalidation callbacks, identical frames 0 additional callbacks. Native cover not run.")
            f.acceptImage(red(56))
            let token=f.stamp
            for seconds in stride(from:55,through:47,by:-1) {
                f.acceptImage(red(seconds))
                f.setClock([box("4:56")],token:token)
            }
            precondition(f.stamp-token==9)
            print("PASS build 22 delayed setClock after a tick left token stale, nine invalidations")
        }
        #elseif !BASE21
        do {
            var display=LivePresentation(),clears=0,frameChanges=0
            let monitor=Frames(received:{_ in},invalidate:{_ in
                frameChanges+=1
                if display.invalidate() != nil {clears+=1}
            },deliver:{_,_ in},ended:{_ in preconditionFailure()})
            // Each image is different, with synthetic no-card callbacks.
            for i in 0..<120 {monitor.acceptImage(image(i,idle:true));display.publish(hasMarks:false)}
            precondition(frameChanges==120 && clears==0 && display.generation==0)
            for _ in 0..<120 {monitor.acceptImage(image(119,idle:true))}
            precondition(frameChanges==120 && clears==0)
            display.publish(hasMarks:true)
            for i in 120..<180 {monitor.acceptImage(image(i,idle:true));display.publish(hasMarks:false)}
            precondition(frameChanges==180 && clears==1 && display.generation==1 && !display.exposed)
            display.publish(hasMarks:true)
            monitor.acceptImage(image(0,scroll:-20))
            precondition(frameChanges==181 && clears==2 && display.generation==2)
            display.publish(hasMarks:true)
            display.stop()
            precondition(display.invalidate()==nil && display.generation==2)
            print("PASS 120 changed idle frames / 0 shields, 60 changes after marks / 1 shield, rearm on new marks, scroll and stop")
        }
        do {
            let boxes=[box("Round 1 1.25X",9,47,63,10),box("Make 2 picks",80,47,56,10),box("Line to beat 18.5",49,76,90,11)]
            let region=Reader.clockRegion(width:432,height:720)
            func crop(_ t:String,_ x:Int=338,_ w:Int=68)->Box {
                ["t":t,"x":(CGFloat(x)-region.minX)/region.width,"y":CGFloat(48)/region.height,
                 "w":CGFloat(w)/region.width,"h":CGFloat(24)/region.height]
            }
            func evidence(_ local:[Box],_ extra:[Box]=[])->[Box]? {
                Reader.clockEvidence(boxes+extra,crop:local,width:432,height:720)
            }
            let timer=crop("4:56")
            let recovered=evidence([timer])!
            precondition(Reader.clock(in:recovered)?.indices==3..<4)
            precondition(evidence([crop("4",338,14),crop(":",356,8),crop("56",368,38)]) != nil)
            precondition(evidence([])==nil && evidence([crop("4:75")])==nil && evidence([crop("4:56 Make 2 picks")])==nil)
            precondition(evidence([timer,crop("cue")])==nil && evidence([timer,timer])==nil)
            precondition(evidence([timer],[box("pick 2")])==nil && evidence([timer],[box("4:50",170,6)])==nil)
            precondition(evidence([crop("4:56",280)])==nil && evidence([crop("4:56",390)])==nil)
            precondition(Reader.terms(in:boxes)["picks"]==[2])
            for mode in 0...2 {
                let f=Frames(received:{_ in},invalidate:{_ in},deliver:{_,_ in},ended:{_ in preconditionFailure()})
                f.acceptImage(red(56))
                let token=f.stamp
                if mode==1 {f.setClock(boxes+[box("4:56")],token:token)}
                if mode==2 {f.setClock(recovered,token:token)}
                // Withhold the model result as if scoring were still pending.
                for seconds in stride(from:55,through:47,by:-1) {
                    f.acceptImage(red(seconds))
                    if mode==0 {f.setClock(boxes+[box("4:56")],token:token)}
                }
                let before=f.stamp
                precondition(before-token==(mode==0 ? 9:0))
                f.acceptImage(red(46,extra:true))
                precondition(f.stamp==before+1)
            }
            print("PASS red 4:56-4:47 during delayed scoring, late clock 9 invalidations, early 0, validated crop 0, adjacent edit clears all modes, unsafe crops rejected")
        }
        #endif
        let data=try JSONSerialization.data(withJSONObject:report,options:[.sortedKeys])
        try data.write(to:URL(fileURLWithPath:CommandLine.arguments[1]))
        print("PASS immediate change before delivery, adjacent and remote changes, resize, stale token, placeholder, retries and ambiguity")
    }
}
