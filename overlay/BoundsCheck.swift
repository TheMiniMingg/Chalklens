// Pure geometry and Reader.terms parity, no user window or capture.
import AppKit
@main struct BoundsCheck {
    static func main() throws {
        let path="overlay/pick-cases.json"
        let fixtures=try JSONSerialization.jsonObject(with:Data(contentsOf:URL(fileURLWithPath:path))) as! [[Any]]
        for row in fixtures {
            let prompt=row[0] as! String, expected=row[1] as! [Double]
            let header="Round 2 CASH OUT 1.25X Next payout 2X "+prompt+" Line 22.5 Al Harrington 2005-10 Med Avg High"
            for parts in [[header],header.components(separatedBy:.whitespacesAndNewlines)] {
                let terms=Reader.terms(in:parts.map{["t":$0]})
                guard terms["now"]==[1.25],terms["next"]==(prompt.contains("Next payout 2X") ? [2,2]:[2]),terms["picks"] ?? [] == expected else {
                    print("Term mismatch",prompt,terms,expected);exit(1)
                }
            }
        }
        print("Native count grammar passed",fixtures.count,"prompts, whole and split Vision boxes")
        let bare=try JSONSerialization.jsonObject(with:Data(contentsOf:URL(fileURLWithPath:"overlay/r1-cases.json"))) as! [[Any]]
        for row in bare {
            let text=row[0] as! String
            for parts in [[text],text.components(separatedBy:.whitespacesAndNewlines)] {
                let terms=Reader.terms(in:parts.map{["t":$0]})
                guard terms["picks"]==row[1] as? [Double], (terms["next"] ?? []).sorted()==row[2] as! [Double],
                      terms["remaining"] ?? [] == row[3] as! [Double] else {
                    print("R1 mismatch",text,terms);exit(1)
                }
            }
        }
        // Whole screens, with each box where the game draws it.
        let pages=try JSONSerialization.jsonObject(with:Data(contentsOf:URL(fileURLWithPath:"overlay/screen-cases.json"))) as! [[String:Any]]
        for row in pages {
            let boxes=(row["boxes"] as! [[String:Any]]).map {$0.mapValues {v in v is String ? v : CGFloat((v as! NSNumber).doubleValue) as Any}}
            guard Reader.round(in:boxes) == .known(row["round"] as! Int),
                  Reader.terms(in:boxes).mapValues({$0.sorted()}) == row["terms"] as! [String:[Double]] else {
                print("Screen mismatch",row["name"]!,Reader.terms(in:boxes));exit(1)
            }
        }
        print("PASS screens",pages.count,"with the help button, heading and action button beside card names")
        let again=Reader.retryEvidence([["t":"Round 1 1.25X Make 2 picks + 1"]],[["t":"Round 1 1.25X Make 2 picks"]])
        guard Reader.terms(in:again)["picks"]==[2,-1] else {exit(1)}
        print("PASS bare R1 and controls",bare.count,"whole and split, conflicting retry retained")
        let retry=Reader.retryEvidence([["t":"Round 2 Pick 1 & 2 CASH OUT 1.75X"]],[["t":"Round 2 Make 1 pick"]])
        let conflict=Reader.retryEvidence([["t":"Round 3"]],[["t":"Round 2"]])
        guard Reader.terms(in:retry)["picks"]==[1,-1],Reader.terms(in:retry)["now"]==[1.75],
              Reader.round(in:conflict) == .ambiguous,
              Reader.terms(in:[["t":"Round 1 Make 2 picks Select 1 more"]])==["picks":[2],"remaining":[1]] else {exit(1)}
        print("Retry evidence and R1 total with remaining progress passed")
        func rect(_ x:CGFloat,_ y:CGFloat,_ w:CGFloat,_ h:CGFloat)->CGRect {CGRect(x:x,y:y,width:w,height:h)}
        let a=rect(0,0,1440,900),left=rect(-1280,-150,1280,800),above=rect(90,960,1200,800),below=rect(50,-1050,1920,1000)
        let screens=[a,left,above,below]
        let probes:[(String,CGRect,CGRect?)]=[
            ("primary",rect(10,20,300,440),rect(10,440,300,440)),
            ("partial right",rect(1439,100,200,300),rect(1439,500,200,300)),
            ("right edge only",rect(1440,100,200,300),nil),
            ("entirely away",rect(3000,100,300,400),nil),
            ("spanning",rect(-190,300,390,450),rect(-190,150,390,450)),
            ("left display",rect(-1000,400,300,320),rect(-1000,180,300,320)),
            ("above primary",rect(250,-570,360,390),rect(250,1080,360,390)),
            ("below primary",rect(1450,1200,350,330),rect(1450,-630,350,330)),
            ("gap above",rect(120,-60,500,60),nil),
            ("gap left",rect(-900,5,500,200),nil),
            ("bottom edge",rect(500,900,250,50),nil),
            ("zero width",rect(200,400,0,20),nil),
            ("infinite",.infinite,nil),("null",.null,nil),("nonfinite",rect(.nan,0,100,100),nil)
        ]
        for (name,bounds,expected) in probes {
            let actual=ChalkboardWindow.displayFrame(bounds,screens:screens)
            guard actual==expected else {print("Window mismatch",name,actual as Any,expected as Any);exit(1)}
            print("PASS",name,actual as Any)
        }
        guard ChalkboardWindow.displayFrame(a,screens:[])==nil,
              ChalkboardWindow.displayFrame(rect(-1000,400,300,320),screens:[a])==nil else {exit(1)}
        print("PASS empty and removed displays")
    }
}
