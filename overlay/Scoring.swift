import Foundation
import JavaScriptCore

// Hidden WKWebViews may be suspended by macOS. Keep the badge calculation
// independent from the details UI and use exactly the same model and data.
@MainActor
final class Scoring {
    struct Result: Decodable {
        let marks: [Mark]
        let missing: [[Int]]
    }

    private let context:JSContext
    private let evaluate:JSValue
    init(modelURL:URL, dataURL:URL) throws {
        guard let js=JSContext() else {throw CocoaError(.coderInvalidValue)}
        let model=try String(contentsOf:modelURL,encoding:.utf8)
        let data=try String(contentsOf:dataURL,encoding:.utf8)
        let script=model+"""

        (function(raw){
          const data=Chalk.prepare(JSON.parse(raw));
          const roster=data.roster, directory=[...roster,...data.candidates];
          return function(input,added,sample){
            const fresh=JSON.parse(added).filter(p=>!Chalk.findPlayer(roster,p.name,p.era) &&
              Chalk.findPlayer(directory,p.name,p.era)?.id===p.id);
            if(fresh.length)roster.push(...Chalk.prepare({...data,roster:fresh}).roster);
            return JSON.stringify(Chalk.overlayFrame(JSON.parse(input),directory,roster,sample));
          };
        })
        """
        guard let factory=js.evaluateScript(script),js.exception==nil,
              let fn=factory.call(withArguments:[data]), !fn.isUndefined,js.exception==nil else {
            throw CocoaError(.coderInvalidValue)
        }
        context=js
        evaluate=fn
    }
    func score(boxes:[[String:Any]],extra:[[String:Any]],sample:String) throws -> Result {
        let args=try [boxes,extra].map {String(decoding:try JSONSerialization.data(withJSONObject:$0),as:UTF8.self)}
        guard let text=evaluate.call(withArguments:args+[sample])?.toString(),context.exception==nil else {
            throw CocoaError(.coderInvalidValue)
        }
        return try JSONDecoder().decode(Result.self,from:Data(text.utf8))
    }
}
