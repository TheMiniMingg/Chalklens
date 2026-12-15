// Synthetic text-only board. No account data or real screenshots in fixtures.
import AppKit
@main struct Fixture {
    static func main() throws {
        if CommandLine.arguments.contains("--pages") {
            try pages()
            return
        }
        let canvas = NSImage(size:NSSize(width:1240,height:1300))
        canvas.lockFocus()
        NSColor.black.setFill()
        NSRect(x:0,y:0,width:1240,height:1300).fill()
        func label(_ text:String,_ x:Int,_ y:Int,_ size:CGFloat) {
            let style:[NSAttributedString.Key:Any] = [.font: NSFont.systemFont(ofSize:size, weight:.semibold),
                                                     .foregroundColor:NSColor.white]
            let w=(text as NSString).size(withAttributes:style).width
            (text as NSString).draw(at:NSPoint(x:CGFloat(x)-w/2,y:CGFloat(1300-y)),withAttributes:style)
        }
        label("Line to beat",310,55,28)
        label("17.5",310,115,40)
        label("PICK TWO PLAYERS TO GO OVER 17.5",620,188,32)
        for (i,values) in [
            ["29.3","Shai Gilgeous-Alexander","2020 - 2025","Med","Weak","High"],
            ["27.1","Damian Lillard","2020 - 2025","Slow","Elite","High"],
            ["16.8","Brandon Jennings","2010 - 2015","Slow","Weak","High"],
            ["27.1","Kobe Bryant","2000 - 2005","Fast","Med","High"]
        ].enumerated() {
            let x=310+(i%2)*620,y=320+(i/2)*520
            label(values[0]+" Avg. PPG",x,y,28)
            label(values[1],x,y+80,36)
            label(values[2],x,y+134,29)
            for (j,key) in ["Pace","Opp Def.","Minutes"].enumerated() {
                label(key,x-116,y+208+j*60,30)
                label(values[j+3],x+120,y+208+j*60,30)
            }
        }
        canvas.unlockFocus()
        let cg=canvas.cgImage(forProposedRect:nil,context:nil,hints:nil)!
        try NSBitmapImageRep(cgImage:cg).representation(using:.png,properties:[:])!.write(to:URL(fileURLWithPath:"build/test-board.png"))
        if CommandLine.arguments.contains("--image-only") { return }
        let result: [[String:Any]]
        do {
            result = try Reader.recognize(cg)
        } catch {
            FileHandle.standardError.write(Data("Vision unavailable in this process. Open build/test-board.png in Chalk Lens to test recognition in the Mac app.\n".utf8))
            exit(1)
        }
        FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject:result))

    }

    // Compact two-column test with left-aligned years and right-aligned numbers.
    private static func pages() throws {
        struct Card: Decodable {
            var name, pace, defense, minutes: String
            var ppg: Double?
            var era: Int
        }
        struct Board: Decodable { var line:Double; var cards:[Card] }
        struct Samples: Decodable { var boards:[String:Board] }
        let root = URL(fileURLWithPath:"build")
        let source = try Data(contentsOf:root.appendingPathComponent("overlay-data.json"))
        guard let board = try JSONDecoder().decode(Samples.self,from:source).boards["3"],
              board.cards.count == 10 else {throw CocoaError(.fileReadCorruptFile)}
        let dir = root.appendingPathComponent("test-pages")
        try FileManager.default.createDirectory(at:dir,withIntermediateDirectories:true)
        for page in 0..<5 {
            let canvas=NSImage(size:NSSize(width:576,height:650))
            canvas.lockFocus()
            NSColor.black.setFill()
            NSRect(x:0,y:0,width:576,height:650).fill()
            // Keep the exact sample strings and positions. Preview can draw
            // these through the real parser and scorer without starting Vision.
            var boxes=[[String:Any]]()
            func printAt(_ value:String, _ x:Int, _ y:Int, _ size:CGFloat=18) {
                let attrs:[NSAttributedString.Key:Any] = [
                    .font:NSFont.systemFont(ofSize:size,weight:.medium),
                    .foregroundColor:NSColor.white]
                let extent=(value as NSString).size(withAttributes:attrs)
                boxes.append(["t":value, "x":CGFloat(x)/576, "y":(CGFloat(y)-extent.height)/650,
                              "w":extent.width/576, "h":extent.height/650])
                (value as NSString).draw(at:NSPoint(x:x,y:650-y),withAttributes:attrs)
            }
            printAt("Line to beat",228,115,21)
            printAt("\(board.line) pts",224,175,30)
            for column in 0..<2 {
                let c=board.cards[page*2+column], x=35+column*274
                if let ppg=c.ppg {printAt(String(format:"%.1f",ppg),x+160,288,30)}
                printAt("Avg. PPG",x+142,316)
                printAt(c.name,x,381,22)
                printAt("\(c.era) - \(c.era+5)",x,412,19)
                for (i,pair) in [("Pace",c.pace),("Opp Def",c.defense=="Avg" ? "Med":c.defense),("Minutes",c.minutes)].enumerated(){
                    printAt(pair.0,x,456+42*i)
                    printAt(pair.1,x+151,456+42*i)
                }
            }
            canvas.unlockFocus()
            let image=canvas.cgImage(forProposedRect:nil,context:nil,hints:nil)!
            let png=NSBitmapImageRep(cgImage:image).representation(using:.png,properties:[:])!
            try png.write(to:dir.appendingPathComponent("page-\(page+1).png"))
            try JSONSerialization.data(withJSONObject:boxes,options:.sortedKeys)
                .write(to:dir.appendingPathComponent("page-\(page+1).json"))
        }
    }
}
