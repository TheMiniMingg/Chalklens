// Offline replay, step 1. Feeds saved OCR boxes through the same Swift code the
// app runs on a live frame: Reader (round, terms, retry), Scoring (model.cjs and
// the packaged data), history.py for on-demand players, and LiveBoard. Writes
// the exact liveFrame arguments as JSON lines. No window, capture or Vision.
import Foundation

@main @MainActor struct ReplayFrames {
    static func json(_ v:Any) -> String {
        String(decoding:try! JSONSerialization.data(withJSONObject:v,options:[.sortedKeys]),as:UTF8.self)
    }
    static func history(_ helper:URL,_ keys:[[Int]]) throws -> [[String:Any]] {
        let task=Process(),pipe=Pipe()
        task.executableURL=URL(fileURLWithPath:"/usr/bin/python3")
        task.arguments=["-I","-B",helper.path,json(keys)]
        task.standardOutput=pipe
        try task.run()
        let data=pipe.fileHandleForReading.readDataToEndOfFile()
        task.waitUntilExit()
        return try JSONSerialization.jsonObject(with:data) as? [[String:Any]] ?? []
    }
    static func main() throws {
        let a=CommandLine.arguments
        guard a.count==4 else {print("usage: frames OCR_DIR RESOURCES OUT.jsonl");exit(2)}
        let dir=URL(fileURLWithPath:a[1]),res=URL(fileURLWithPath:a[2])
        let scorer=try Scoring(modelURL:res.appendingPathComponent("model.cjs"),dataURL:res.appendingPathComponent("overlay-data.json"))
        let helper=res.appendingPathComponent("history.py")
        var board=LiveBoard(),lines=[String](),sent=Set<String>()
        var known=[String:[[String:Any]]]()
        func marks(_ boxes:[[String:Any]],_ extra:inout [[String:Any]]) throws -> [Mark] {
            let first=try scorer.score(boxes:boxes,extra:[],sample:"rs")
            guard (1...10).contains(first.missing.count) else {return first.marks}
            let key=json(first.missing)
            let found=try known[key] ?? history(helper,first.missing)
            known[key]=found
            guard !found.isEmpty else {return first.marks}
            extra+=found
            return try scorer.score(boxes:boxes,extra:found,sample:"rs").marks
        }
        for url in try FileManager.default.contentsOfDirectory(at:dir,includingPropertiesForKeys:nil)
            .filter({$0.pathExtension=="json"}).sorted(by:{$0.lastPathComponent<$1.lastPathComponent}) {
            try autoreleasepool {
                let o=try JSONSerialization.jsonObject(with:Data(contentsOf:url)) as! [String:Any]
                let boxes=o["boxes"] as! [[String:Any]],big=o["magnified"] as! [[String:Any]]
                var extra=[[String:Any]](),accepted=boxes,retry=false
                var found=try marks(boxes,&extra)
                if found.isEmpty,Reader.hint(for:boxes)=="Show names, years and all hints" {
                    retry=true
                    accepted=Reader.retryEvidence(boxes,big)
                    found=try marks(big,&extra)
                }
                found=board.accept(found,boxes:accepted)
                if board.warning?.hasPrefix("Extra card")==true {found=[];accepted=[]}
                var round=0
                if case .known(let n)=Reader.round(in:accepted) {round=n}
                let rows=try JSONSerialization.jsonObject(with:JSONEncoder().encode(found))
                let fresh=extra.filter {sent.insert("\($0["id"] ?? 0)/\($0["era"] ?? 0)").inserted}
                let out:[String:Any]=["frame":o["frame"]!,"pts":o["pts"]!,"rows":rows,"round":round,"retry":retry,"top":Reader.top(in:accepted),
                    "reset":Reader.hint(for:accepted).hasPrefix("Results"),"terms":Reader.terms(in:accepted),
                    "warning":board.warning ?? "","archive":fresh,
                    "text":accepted.compactMap{$0["t"] as? String}]
                lines.append(json(out))
            }
        }
        try (lines.joined(separator:"\n")+"\n").write(toFile:a[3],atomically:true,encoding:.utf8)
        print(lines.count,"frames",a[3])
    }
}
