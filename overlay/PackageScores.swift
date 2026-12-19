// Load each app's JSCore inputs in the same native Scoring adapter. No screen access.
import Foundation
import CryptoKit
@main struct PackageScores {
    @MainActor static func main() {
        do {try compare()} catch {print(error);exit(1)}
    }
    @MainActor static func compare() throws {
        guard CommandLine.arguments.count==3 else {throw CocoaError(.fileReadInvalidFileName)}
        let encoder=JSONEncoder()
        encoder.outputFormatting = .sortedKeys
        var expected:Data?
        for app in CommandLine.arguments.dropFirst() {
            let root=URL(fileURLWithPath:app+"/Contents/Resources",isDirectory:true)
            let scorer=try Scoring(modelURL:root.appendingPathComponent("model.cjs"),
                                   dataURL:root.appendingPathComponent("overlay-data.json"))
            var all=[Mark]()
            for index in 1...5 {
                let data=try Data(contentsOf:root.appendingPathComponent("Preview-\(index).json"))
                guard let boxes=try JSONSerialization.jsonObject(with:data) as? [[String:Any]] else {throw CocoaError(.coderInvalidValue)}
                let result=try scorer.score(boxes:boxes,extra:[],sample:"rs")
                guard result.missing.isEmpty else {throw CocoaError(.coderInvalidValue)}
                all+=result.marks
            }
            let bytes=try encoder.encode(all)
            if expected==nil {expected=bytes}
            guard all.count==10, all.contains(where:{$0.estimate != nil}), expected==bytes else {throw CocoaError(.coderInvalidValue)}
            print(app, SHA256.hash(data:bytes))
            for mark in all {print(mark.card.name,mark.line,mark.over,mark.n,mark.rate as Any,mark.estimate as Any)}
        }
        print("All 10 full JSCore marks match for 2 packages")
    }
}
