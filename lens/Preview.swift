// A headless bitmap renderer. No AppKit, window server, screenshots or OCR.
import Foundation
import CoreGraphics
import CoreText
import ImageIO
@main struct Preview {
    struct Card: Decodable { let name, pace, defense, minutes: String; let ppg:Double; let era:Int }
    struct Board: Decodable { let line:Double; let cards:[Card] }
    struct Dataset: Decodable { let boards:[String:Board] }
    static func main() throws {
        let root=URL(fileURLWithPath:CommandLine.arguments[1])
        let data=try Data(contentsOf:root.appendingPathComponent("overlay-data.json"))
        let board=try JSONDecoder().decode(Dataset.self,from:data).boards["3"]!
        precondition(board.cards.count==10)
        for page in 0..<5 {
            let bitmap=CGContext(data:nil,width:576,height:650,bitsPerComponent:8,bytesPerRow:0,
                space:CGColorSpaceCreateDeviceRGB(),bitmapInfo:CGImageAlphaInfo.noneSkipLast.rawValue)!
            bitmap.setFillColor(gray:0,alpha:1)
            bitmap.fill(CGRect(x:0,y:0,width:576,height:650))
            var boxes=[[String:Any]]()
            func label(_ s:String,_ x:CGFloat,_ y:CGFloat,_ size:CGFloat=18,_ maxWidth:CGFloat=245) {
                var pointSize=size
                while true {
                    let font=CTFontCreateWithName("Helvetica" as CFString,pointSize,nil)
                    let attrs=[NSAttributedString.Key(kCTFontAttributeName as String):font,
                               NSAttributedString.Key(kCTForegroundColorAttributeName as String):CGColor(gray:1,alpha:1)] as [NSAttributedString.Key:Any]
                    let text=CTLineCreateWithAttributedString(NSAttributedString(string:s,attributes:attrs))
                    var up:CGFloat=0,down:CGFloat=0
                    let width=CGFloat(CTLineGetTypographicBounds(text,&up,&down,nil))
                    if width>maxWidth {pointSize-=1;precondition(pointSize>=12);continue}
                    bitmap.textPosition=CGPoint(x:x,y:650-y+down)
                    CTLineDraw(text,bitmap)
                    boxes.append(["t":s,"x":x/576,"y":(y-up-down)/650,"w":width/576,"h":(up+down)/650])
                    return
                }
            }
            label("Line to beat",228,115,21)
            label("\(board.line) pts",224,175,30)
            for c in 0..<2 {
                let p=board.cards[page*2+c],x=CGFloat(35+274*c)
                label(String(format:"%.1f",locale:Locale(identifier:"en_US_POSIX"),p.ppg),x+160,288,30)
                label("Avg. PPG",x+142,316)
                label(p.name,x,381,22)
                label("\(p.era) - \(p.era+5)",x,412,19)
                for (i,pair) in [("Pace",p.pace),("Opp Def",p.defense=="Avg" ? "Med":p.defense),("Minutes",p.minutes)].enumerated() {
                    label(pair.0,x,CGFloat(456+i*42))
                    label(pair.1,x+151,CGFloat(456+i*42))
                }
            }
            let dest=root.appendingPathComponent("Preview-\(page+1)")
            let png=NSMutableData()
            let output=CGImageDestinationCreateWithData(png,"public.png" as CFString,1,nil)!
            CGImageDestinationAddImage(output,bitmap.makeImage()!,nil)
            precondition(CGImageDestinationFinalize(output))
            try (png as Data).write(to:dest.appendingPathExtension("png"),options:.withoutOverwriting)
            try JSONSerialization.data(withJSONObject:boxes,options:.sortedKeys)
                .write(to:dest.appendingPathExtension("json"),options:.withoutOverwriting)
        }
    }
}
