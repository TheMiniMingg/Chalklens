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
    // True when the panel's Typical code (ladder.cjs and realistic.cjs beside
    // model.cjs) is loaded, so a scored round can carry it to the badges.
    let typical:Bool
    init(modelURL:URL, dataURL:URL) throws {
        guard let js=JSContext() else {throw CocoaError(.coderInvalidValue)}
        let model=try String(contentsOf:modelURL,encoding:.utf8)
        let data=try String(contentsOf:dataURL,encoding:.utf8)
        // Older packages, kept only for comparisons, have no Typical code.
        let folder=modelURL.deletingLastPathComponent()
        let odds=["ladder.cjs","realistic.cjs"].map {folder.appendingPathComponent($0)}
        let ready=odds.allSatisfy {FileManager.default.fileExists(atPath:$0.path)}
        typical=ready
        var extra=""
        if ready {extra=try odds.map {try String(contentsOf:$0,encoding:.utf8)}.joined(separator:"\n")}
        let script=model+"\n"+extra+"""

        (function(raw){
          const data=Chalk.prepare(JSON.parse(raw));
          const roster=data.roster, directory=[...roster,...data.candidates];
          return function(input,added,sample,round){
            const fresh=JSON.parse(added).filter(p=>!Chalk.findPlayer(roster,p.name,p.era) &&
              Chalk.findPlayer(directory,p.name,p.era)?.id===p.id);
            if(fresh.length)roster.push(...Chalk.prepare({...data,roster:fresh}).roster);
            const frame=Chalk.overlayFrame(JSON.parse(input),directory,roster,sample);
            // The badge shows the panel's Typical for this round: the same
            // player, card, line and round as Realistic.rate in the panel.
            // Only a ranked card (5+ matched games) without a problem gets one.
            if(typeof Realistic!=='undefined'&&Ladder.board(round))for(const m of frame.marks){
              if(m.reason||!(m.n>=Ladder.leastMatches))continue;
              const player=Chalk.findPlayer(roster,m.card.name,m.card.era);
              if(!player||player.id!==m.card.pid)continue;
              const value=Realistic.rate(player,m.card,m.line,round);
              if(Ladder.probability(value))m.typical=value;
            }
            return JSON.stringify(frame);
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
    // round: the frame's own round, 1 to 8, or 0 for none (no Typical then).
    func score(boxes:[[String:Any]],extra:[[String:Any]],sample:String,round:Int=0) throws -> Result {
        let args=try [boxes,extra].map {String(decoding:try JSONSerialization.data(withJSONObject:$0),as:UTF8.self)}
        guard let text=evaluate.call(withArguments:args+[sample,round])?.toString(),context.exception==nil else {
            throw CocoaError(.coderInvalidValue)
        }
        return try JSONDecoder().decode(Result.self,from:Data(text.utf8))
    }
}
