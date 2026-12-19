// Offline replay of badge hides. Appended to a copy of Overlay.swift for access
// to its private Frames. Feeds every frame of a recording through the real change
// detector, with saved OCR boxes for the clock. No window, capture or Vision.
// usage: hides VIDEO.mp4 OCR_DIR SPEC.txt
import AVFoundation
import CoreImage

@main struct Hides {
    static func main() async throws {
        let a=CommandLine.arguments
        guard a.count>=4 else {print("usage: hides VIDEO OCR_DIR SPEC");exit(2)}
        // OCR was saved for every sixth frame of each board: use the one before.
        var boxes=[Int:[[String:Any]]]()
        for url in try FileManager.default.contentsOfDirectory(at:URL(fileURLWithPath:a[2]),includingPropertiesForKeys:nil)
            where url.pathExtension=="json" {
            let o=try JSONSerialization.jsonObject(with:Data(contentsOf:url)) as! [String:Any]
            boxes[o["frame"] as! Int]=(o["boxes"] as! [[String:Any]])
        }
        let spans=try String(contentsOfFile:a[3],encoding:.utf8).split(separator:"\n").map {
            let p=$0.split(separator:" ").compactMap{Int($0)};return p[0]..<p[1]
        }
        let asset=AVURLAsset(url:URL(fileURLWithPath:a[1]))
        let track=try await asset.loadTracks(withMediaType:.video).first!
        let reader=try AVAssetReader(asset:asset)
        let output=AVAssetReaderTrackOutput(track:track,outputSettings:
            [kCVPixelBufferPixelFormatTypeKey as String:kCVPixelFormatType_32BGRA])
        reader.add(output);reader.startReading()
        let ctx=CIContext()
        // Badges appear when the reading of the newest change is done, as in
        // Overlay.changed: 75 ms of settling, then about 250 ms of recognition.
        let delay=0.325
        var changes=0,hides=0,visible=false,due:(at:Double,token:Int,frame:Int)?
        var shown=0.0,total=0.0,last=0.0,now=0.0,n=0,inside=false
        var token=0
        let frames=Frames(received:{_ in},invalidate:{_ in
            if inside {changes+=1}
            if inside && visible {hides+=1}
            visible=false
        },deliver:{_,t in token=t;due=(now+delay,t,n)},ended:{_ in})
        while let s=output.copyNextSampleBuffer() {
            autoreleasepool {
                guard let p=CMSampleBufferGetImageBuffer(s) else {return}
                now=CMSampleBufferGetPresentationTimeStamp(s).seconds
                if let d=due,d.at<=now {
                    if d.token==frames.stamp,let near=(0..<12).lazy.compactMap({boxes[d.frame-$0]}).first {
                        frames.setClock(near,token:d.token)
                        visible=near.contains {($0["t"] as? String)?.contains("PPG")==true}
                    }
                    due=nil
                }
                if inside {total+=now-last;if visible {shown+=now-last}}
                last=now
                inside=spans.contains {$0.contains(n)}
                let image=ctx.createCGImage(CIImage(cvPixelBuffer:p),from:CGRect(x:0,y:0,
                    width:CVPixelBufferGetWidth(p),height:CVPixelBufferGetHeight(p)))!
                frames.acceptImage(image)
                n+=1
            }
        }
        let time=String(format:"%.0f of %.0f s",shown,total)
        print("frames \(n) · on boards: changes \(changes) · badge hides \(hides) · badges visible \(time)")
    }
}
