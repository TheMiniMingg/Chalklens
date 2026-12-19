// Offline. Appended to a copy of Overlay.swift for access to its private Frames.
// Which changes of the picture take the badges down? No window, stream or Vision.
@main struct FrameCheck {
    static func image(clock:Int=0,shine:Int?=nil,scroll:Int=0,extra:(Int,Int)?=nil,results:Bool=false,button:Int=60,bar:Int=327)->CGImage {
        let w=216,h=360
        var bytes=[UInt8](repeating:12,count:w*h)
        func patch(_ x:Int,_ y:Int,_ width:Int,_ height:Int,_ v:UInt8=230) {
            for j in max(0,y)..<min(h,y+height) {for i in x..<(x+width) {bytes[j*w+i]=v}}
        }
        if results {
            patch(30,90,150,14);patch(50,150,110,10)
        } else {
            patch(11,24,110,4) // round and instruction
            for y in [100,170,240,310] {patch(14,y-scroll,70,6);patch(120,y-scroll,70,6)}
            patch(171,27,13,3);patch(187+(clock%6)*2,26,2,8)
        }
        patch(0,bar,w,25,60);patch(80,bar+9,button,7) // button bar and its label
        if let shine {patch(shine,bar,14,25,200)}
        if let (x,y)=extra {patch(x,y,3,1)}
        return CGImage(width:w,height:h,bitsPerComponent:8,bitsPerPixel:8,bytesPerRow:w,
            space:CGColorSpaceCreateDeviceGray(),bitmapInfo:[],provider:CGDataProvider(data:Data(bytes) as CFData)!,
            decode:nil,shouldInterpolate:false,intent:.defaultIntent)!
    }
    static func box(_ t:String,_ x:Int,_ y:Int,_ w:Int,_ h:Int)->[String:Any] {
        ["t":t,"x":CGFloat(x)/216,"y":CGFloat(y)/360,"w":CGFloat(w)/216,"h":CGFloat(h)/360]
    }
    static func main() {
        let boxes=[box("Round 2",9,18,60,10),box("0:42",169,24,34,12)]
        var clears=0
        let f=Frames(received:{_ in},invalidate:{_ in clears+=1},deliver:{_,_ in},ended:{_ in preconditionFailure()})
        func expect(_ name:String,_ count:Int,_ images:[CGImage]) {
            let before=clears
            images.forEach(f.acceptImage)
            guard clears-before==count else {print("FAIL \(name): \(clears-before) clears, expected \(count)");exit(1)}
            print("PASS \(name): \(count)")
        }
        expect("first frame",1,[image()])
        expect("shine before any reading",0,stride(from:0,to:200,by:8).map {image(shine:$0)}+[image()])
        expect("button label after a pick",0,[image(button:40),image()])
        expect("clock before it was read",1,[image(clock:1)])
        f.setClock(boxes,token:f.stamp)
        expect("clock and shine once read",0,(0..<40).map {image(clock:$0,shine:$0*5)})
        // Another layout can put the bar a few rows higher or lower.
        for bar in [321,324,330,333] {
            expect("bar moved to row \(bar)",0,[image(bar:bar)]+(0..<40).map {image(clock:$0,shine:$0*5,bar:bar)})
        }
        expect("bar back in place",0,[image()])
        for (name,changed) in [("scroll",image(scroll:9)),("one mark above the bar",image(extra:(40,319))),
                               ("one digit beside the clock",image(extra:(150,30))),
                               ("instruction",image(extra:(124,25))),("results",image(results:true)),
                               ("results with shine",image(shine:90,results:true))] {
            expect(name,1,[changed])
            // The clock has not been read again, and still does not clear.
            if !name.hasPrefix("results") {
                let same=name=="scroll" ? image(clock:3,shine:30,scroll:9) : nil
                if let same {expect("clock and shine after "+name,0,[same])}
            }
            expect("back from "+name,1,[image()])
        }
        // A reading without a clock ends the exception.
        f.setClock([boxes[0]],token:f.stamp)
        expect("clock no longer confirmed",1,[image(clock:4)])
        // A reading of an older frame cannot set it.
        f.setClock(boxes,token:f.stamp-1)
        expect("stale reading",1,[image(clock:2)])
    }
}
