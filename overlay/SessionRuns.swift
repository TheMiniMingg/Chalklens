import Foundation

// Owned by Lens for one process lifetime. The page receives only this projection,
// never source text, a window identifier, images or the evaluation journal.
struct SessionRuns {
    enum Outcome: String, Encodable { case unknown, lost, cashed }
    enum Basis: String, Encodable { case offer, played, cleared, result, manual }
    struct Row: Encodable, Equatable {
        var round: Int?
        var basis: Basis
        var outcome: Outcome = .unknown
        var partial = false
        var confirmed = false
        var lastRound:Int?
        var lastBasis:Basis?
        // Rounds won, as the game's own end-of-run summary showed it.
        var won:Int?
        // Reset record leaves results settled before it out of the win rate.
        var excluded=false
        mutating func keepContext(_ previous:Row) {
            if ended && round == nil {
                lastRound=previous.lastRound ?? previous.round
                lastBasis=previous.lastBasis ?? previous.basis
            }
        }
        var ended: Bool { basis == .result || outcome != .unknown }
    }
    enum Mode: String, Encodable { case ready, tracking, ended, review, waiting }
    struct Snapshot: Encodable, Equatable {
        var revision=0
        var rows=[Row]()
        var mode=Mode.ready
        var pending: Row?
        var reason=""
    }
    private(set) var state=Snapshot()
    private var last: Int { state.rows.count-1 }
    // True while the Game Over on show has had a reading counted: no board,
    // round header or reconnect since. Readings of one screen settle one run,
    // however often Vision reads it.
    private var onSummary=false
    // Live stopped or reconnected after the last run already had its result,
    // so nothing was open and no review was needed. Until the next board or
    // round header, the same Game Over read again is still that run's.
    private var resumed=false
    // The latest Game Over reading of the screen on show (rounds won, paid or
    // not) with the event it gives, and the reading that counted for it.
    // Lens reads only frames that change, so a still screen is read once.
    // A reading counts when the next one agrees, or when it is still the
    // latest after a quiet second, on leaving the screen, on a break or when
    // Lens quits. One misread frame between others changes nothing. A GAME
    // OVER pays nothing (1.14.3: an amount read under it is the $0, see paid).
    // A paid reading with no title read never counts, and a lone $8 only once
    // a second frame agrees, unless the title says CASHED OUT or all eight
    // rounds were won. Until then the reading before it (the $0) is what
    // settles, if it had not counted yet.
    private var latest:(key:[Int],row:Row,doubtful:Bool,payout:Double,free:Bool)?
    private var held:(key:[Int],row:Row,payout:Double,free:Bool)?
    private var counted:[Int]?
    // The latest Game Over reading that counted, for the ladder book, whatever
    // the list made of it: rounds won, cashed out or not, the payout, and which
    // end screen it was read on (one number per screen, so a payout counting up
    // on the same screen keeps it). serial changes with every count.
    // free: the payout is the free-play multiplier the screen showed ("2X" is 2),
    // not dollars (1.14.4).
    struct End: Equatable {var screen:Int; var won:Int; var cashed:Bool; var payout:Double; var serial:Int; var free=false}
    private(set) var lastEnd:End?
    private var screens=0
    // Counts every Game Over reading, so Lens can tell that a second passed
    // with no new one (see settle).
    private(set) var readingsSeen=0
    // The latest Game Over reading has not counted yet and can count on its own.
    var unsettled:Bool {
        guard let latest=latest else {return false}
        if latest.doubtful {return held.map { $0.key != counted } ?? false}
        return latest.key != counted
    }

    // Match whole messages, including adjacent split boxes. Reader.hint's broad
    // results category also covers replays and ordinary between-round screens.
    // It is NOT a result classifier. Unlabelled cash-out amounts, buttons,
    // winner lists, a player's miss and an available next round settle nothing.
    static func event(_ boxes:[[String:Any]], offer:Bool) -> Row? {
        let parts=boxes.compactMap { ($0["t"] as? String)?.precomposedStringWithCompatibilityMapping.lowercased()
            .trimmingCharacters(in:.whitespacesAndNewlines) }
        let text=parts.joined(separator:" ").split(whereSeparator:\.isWhitespace).joined(separator:" ")
        guard !text.isEmpty else {return nil}
        // An enlarged retry can recover an offer. It cannot independently
        // establish a result that was absent on the original board.
        if !offer && boxes.last?["priorTerms"] != nil {return nil}
        if !offer, let end=summary(boxes) {
            // $0, or anything under GAME OVER, is a loss in the round after the
            // last one won. Any other payout is the money taken: a cash-out at
            // that rung, or all eight won.
            if paid(end)==0 {
                guard end.won<8 else {return nil}
                return Row(round:end.won+1,basis:.result,outcome:.lost,won:end.won)
            }
            guard end.won>0 else {return nil}
            return Row(round:end.won,basis:.result,outcome:.cashed,won:end.won)
        }
        let label=Reader.round(in:[["t":text]])
        guard label != .ambiguous,Reader.round(in:boxes) != .ambiguous else {return nil}
        let number:Int?
        if case .known(let n)=label {number=n} else {number=nil}

        if offer {
            guard let n=number,!Reader.hint(for:boxes).hasPrefix("Results"),
                  !text.contains("cashed out"), !text.contains("you lost") else {return nil}
            return Row(round:n,basis:.offer)
        }

        // Keep suffixes and prefixes in the grammar. A conditional, negation,
        // old activity feed or a modal over a scorable board is ambiguous.
        let loss=#/(?:(?:game over|results|round [1-8])[!.,: ]+)*(?:you lost(?: (?:in )?round [1-8])?|run lost|round [1-8] lost)(?:[!.,: ]+(?:play again|game over|results|round [1-8]))*[!. ]*/#
        let cash=#/(?:(?:game over|results|round [1-8])[!.,: ]+)*(?:(?:you (?:have )?)?cashed out(?: (?:at|after|on) round [1-8])?(?: (?:for )?\$[0-9]+(?:\.[0-9]{2})?)?|cash[ -]?out (?:successful|complete|confirmed))(?:[!.,: ]+(?:play again|game over|results|round [1-8]))*[!. ]*/#
        // On a sheet with extra UI, require both a standalone outcome
        // heading and a separate end marker. Never mine an arbitrary
        // sentence, a player result or the contents of a history list.
        var receipt=text
        if text.wholeMatch(of:loss)==nil && text.wholeMatch(of:cash)==nil {
            let headings=parts.filter { $0.wholeMatch(of:loss) != nil || $0.wholeMatch(of:cash) != nil }
            let end=parts.contains { $0.wholeMatch(of:#/(?:play again|game over)[!. ]*/#) != nil }
            let extra=#/(?:game over|play again|results|share|close|round [1-8]|[0-9]+ pts|\$[0-9]+(?:\.[0-9]{2})?)[!. ]*/#
            if headings.count==1,end,parts.allSatisfy({ $0==headings[0] || $0.wholeMatch(of:extra) != nil }) {
                receipt=headings[0]
            }
        }
        let lost=receipt.wholeMatch(of:loss) != nil
        let cashed=receipt.wholeMatch(of:cash) != nil
        if lost || cashed {
            // A cash receipt must explicitly tie its rung to the payment.
            // The offered round can be one ahead of the banked rung.
            let tied=receipt.contains(#/cashed out (?:at|after|on) round [1-8]/#)
            let n=(cashed && !tied) || !receipt.contains("round ") ? nil : number
            return Row(round:n,basis:.result,outcome:lost ? .lost:.cashed,partial:n==nil)
        }
        if text.wholeMatch(of:#/(?:round [1-8] )?game over[!. ]*(?:play again[!. ]*)?/#) != nil {
            return Row(round:number,basis:.result,partial:true)
        }
        guard let n=number else {return nil}
        if text.wholeMatch(of:#/round [1-8] cleared[!. ]*/#) != nil {
            return Row(round:n,basis:.cleared)
        }
        if text.wholeMatch(of:#/(?:round [1-8] game in progress|game in progress round [1-8])[!. ]*/#) != nil {
            return Row(round:n,basis:.played)
        }
        return nil
    }

    // The game's end-of-run screen, as recorded on Dec 15: GAME OVER, then
    // "2 OF 8" over "Rounds won" and "$0" over "Payout", PLAY AGAIN below.
    // A cash-out (user's screenshot, Dec 19) has the same tiles under CASHED
    // OUT, e.g. "4 OF 8" and "$27.50", with the ladder below and no PLAY AGAIN
    // in view. Vision reads the zero as the letter O ("2OF8", "$O"). The
    // balance in the corner and the ladder's rung amounts are other dollar
    // amounts, so each value must sit on its label.
    // Free play (End screens log, Dec 19, 1.14.4): a cash-out shows the rung's
    // multiplier under Payout ("1 OF 8" and "1.25X", "2X") with PLAY AGAIN •
    // FREE, and all eight won shows "100X WINNER" over "8 OF 8" and "100X". A
    // GAME OVER still shows "$0". A multiplier counts only when it is the one
    // the ladder pays for the rounds won, never under GAME OVER, and a WINNER
    // title only with 8 of 8.
    typealias Summary=(won:Int,payout:Double,cashedOut:Bool,gameOver:Bool,winner:Bool,free:Bool)
    // What each rung pays in free play, R1 to R8.
    static let multipliers:[Double]=[1.25,2,3.25,5.5,10,20,50,100]
    static func summary(_ boxes:[[String:Any]]) -> Summary? {
        let read=boxes.compactMap { box -> (text:String,rect:CGRect)? in
            guard let raw=box["t"] as? String,let x=number(box["x"]),let y=number(box["y"]),
                  let w=number(box["w"]),let h=number(box["h"]),w>0,h>0 else {return nil}
            let text=raw.precomposedStringWithCompatibilityMapping.lowercased()
                .split(whereSeparator:\.isWhitespace).joined(separator:" ")
            return (text,CGRect(x:x,y:y,width:w,height:h))
        }
        let titles=read.compactMap { $0.text.wholeMatch(of:#/(game over|cashed ?out)[!. ]*/#)?.1 }
        // "100X WINNER": all eight won. A pick card's own WINNER! has no amount.
        let winner=read.contains { $0.text.wholeMatch(of:#/(?:[0-9][0-9.,]* ?[xх]|\$ ?[0-9][0-9.,]*) ?winner[!. ]*/#) != nil }
        guard !titles.isEmpty || winner || read.contains(where:{ $0.text.hasPrefix("play again") }) else {return nil}
        let cashedOut=titles.contains { $0.hasPrefix("cashed") }
        let gameOver = !cashedOut && titles.contains("game over")
        func value<T>(_ label:String,_ parse:(String) -> T?) -> T? {
            let labels=read.filter { $0.text==label }
            guard labels.count==1,let name=labels.first?.rect else {return nil}
            let values=read.compactMap { box -> T? in
                let gap=name.minY-box.rect.maxY
                guard gap >= -0.01,gap <= 0.08,box.rect.minX<name.maxX,box.rect.maxX>name.minX else {return nil}
                return parse(box.text)
            }
            return values.count==1 ? values[0]:nil
        }
        // Vision also reads 0 as o and 1 as i or l.
        let won=value("rounds won") { text -> Int? in
            guard let m=text.wholeMatch(of:#/([0-8oil]) ?[o0] ?f ?8/#) else {return nil}
            return Int(String(m.1).replacingOccurrences(of:"o",with:"0")
                .replacingOccurrences(of:"i",with:"1").replacingOccurrences(of:"l",with:"1"))
        }
        // $0, $12.5, $1,250.00: only whether anything was paid matters.
        // In free play the multiplier: "2X", "1.25X", "100X" (Vision: "1.25х").
        let paidOut=value("payout") { text -> (Double,Bool)? in
            if let m=text.wholeMatch(of:#/([0-9][0-9o]{0,2}(?:[.,][0-9o]{1,2})?) ?[xх]/#) {
                let digits=String(m.1).replacingOccurrences(of:"o",with:"0").replacingOccurrences(of:",",with:".")
                return Double(digits).map { ($0,true) }
            }
            guard let m=text.wholeMatch(of:#/\$ ?([0-9o]{1,3}(?:[, ]?[0-9o]{3})*(?:[.,][0-9o]{1,2})?)/#) else {return nil}
            var digits=String(m.1).replacingOccurrences(of:"o",with:"0").replacingOccurrences(of:" ",with:"")
            if let cents=digits.firstMatch(of:#/[.,][0-9]{1,2}$/#) {
                let whole=digits[..<cents.range.lowerBound].filter(\.isNumber)
                digits=whole+"."+digits[cents.range].dropFirst()
            } else {digits=digits.filter(\.isNumber)}
            return Double(digits).map { ($0,false) }
        }
        guard let won,let (payout,free)=paidOut else {return nil}
        // CASHED OUT over a $0 payout is a misread: no reading.
        if cashedOut && payout==0 {return nil}
        // The WINNER title is all eight won, and in free play pays 100X.
        if winner && (won != 8 || gameOver || cashedOut || free && payout != 100) {return nil}
        // A free-play multiplier must be what the ladder pays for the rounds won
        // ("10F 8" with "1.25X"). GAME OVER shows "$0" in free play too, so a
        // multiplier read under it is no reading.
        if free && (gameOver || won<1 || payout != multipliers[won-1]) {return nil}
        return (won,payout,cashedOut,gameOver,winner,free)
    }

    // What the end screen paid, for the run. A cash-out is only ever shown
    // under CASHED OUT (user's screenshot, Dec 19). GAME OVER pays nothing
    // below 8 of 8, so an amount read under that title is a misread of the $0
    // and the run is lost, however many frames agree ("$6" twice counted a
    // cash-out in 1.14.2). The raw reading stays in the end-screen log.
    static func paid(_ end:Summary) -> Double {
        end.gameOver && end.won<8 ? 0:end.payout
    }

    private static func number(_ value:Any?) -> CGFloat? {
        switch value {
        case let v as CGFloat: return v
        case let v as Double: return CGFloat(v)
        case let v as NSNumber: return CGFloat(truncating:v)
        default: return nil
        }
    }

    mutating func observe(_ boxes:[[String:Any]], offer:Bool) {
        // The pick card's MISSED (or JUST MISSED) ends the run in that round. The
        // Game Over after it can be too brief to read (48 of 56 losses after the
        // 1.14.2 install went from the pick card to the next R1 board), so the
        // miss is kept and counts once the run is surely over (see settleMiss). A
        // Game Over read first counts as before. A retried read never counts.
        if boxes.last?["priorTerms"] == nil {
            if let pick=GameScreens.pick(boxes) {
                if pick["verdict"] as? String == "missed" {
                    missedCard(pick)
                    return
                }
            } else if missed==1,GameScreens.winners(boxes)?["round"] as? Int == 1 {
                // See who won comes after both R1 pick cards: that run is over.
                settleMiss(consume:true)
            }
        }
        let event=Self.event(boxes,offer:offer)
        if event?.won == nil && (offer || Reader.round(in:boxes) != .missing) {
            // The Game Over on show (if any) is left.
            settle()
            latest=nil
            held=nil
            counted=nil
            onSummary=false
            resumed=false
        }
        guard let event else {return}
        if let won=event.won {
            let key=[won,event.outcome == .cashed ? 1:0]
            let end=Self.summary(boxes)
            let paid=end.map(Self.paid) ?? 0
            // With the title unread (PLAY AGAIN in view, which only GAME OVER
            // shows), a paid amount below 8 of 8 never counts, on one frame or
            // on many: the reading before it does. Under GAME OVER it already
            // reads as the $0 (see paid). A lone $8 is doubtful anywhere else
            // but under CASHED OUT: Vision can read $0 as $8. All 8 won outside
            // CASHED OUT counts only once this run reached R8 here: Vision can read
            // "3 OF 8" as "8 OF 8" on the same frames as a paid misread.
            // 1.14.4: the free-play WINNER screen names all eight won in its title
            // and pays 100X, so it needs no R8 seen here (summary checks both).
            let reached=state.mode == .tracking && (state.rows.last?.round ?? 0)>=8
            let titled=end?.cashedOut == true || end?.winner == true
            let unpaid = !titled && paid>0 && (won<8 || !reached)
            let agreed=latest?.key==key && !unpaid
            readingsSeen+=1
            let doubtful = unpaid || !agreed && !titled && paid==8
            let free=end?.free == true && paid>0
            if doubtful {
                if let prior=latest,!prior.doubtful {held=(prior.key,prior.row,prior.payout,prior.free)}
            } else {held=nil}
            latest=(key,event,doubtful,paid,free)
            if agreed {count(event,key,paid,free:free)}
            return
        }
        // After any Game Over on show has counted: a board ends a run that missed.
        if event.basis == .offer,let n=event.round {
            if n==1 && (missed ?? 0)>=2 {
                // The next run's R1 board: the run that missed is over.
                settleMiss(consume:false)
            } else if n>=2 {
                // An R1 miss followed by an R2 board: a new run won its R1.
                // A later round after any other miss means the run went on.
                if missed==1 {settleMiss(consume:false)}
                else if let m=missed,n>m {missed=nil}
                missedKeys=[]
                merge=false
            }
        }
        let before=state
        accept(event,sameScreen:false)
        if state != before {state.revision+=1}
    }

    // A MISSED pick card for the open run: the R1 just offered (the R1 offer
    // waits for evidence of play, and this is it) or the round being tracked
    // (one more if that board was not read). The same card read again, the
    // other R1 card, review or a run Lens did not see start add nothing.
    private var missed:Int?
    private var missedKeys=Set<String>()
    // The last row is a loss counted from a pick card, before its Game Over.
    private var merge=false
    var missPending:Bool {missed != nil}
    private mutating func missedCard(_ pick:[String:Any]) {
        guard let name=pick["name"] as? String,let points=pick["points"] as? Int else {return}
        let key=name.lowercased().filter(\.isLetter)+"|\(points)"
        guard !missedKeys.contains(key) else {return}
        let shown=pick["round"] as? Int
        switch state.mode {
        case .ready:
            guard let start=state.pending,start.basis == .offer,start.round==1,shown ?? 1==1 else {return}
            if missed==1 {missedKeys.insert(key);return}
            missed=1
        case .tracking:
            guard let open=state.rows.last,open.outcome == .unknown,let prior=open.round else {return}
            let n=shown ?? prior
            guard n==prior || n==prior+1 else {return}
            if missed==n {missedKeys.insert(key);return}
            missed=n
        default: return
        }
        missedKeys=[key]
        merge=false
    }

    // The run that missed is over: it is lost in that round. consume: the R1
    // offer staged is that run's own (See who won, Lens quits or Live breaks),
    // not the next run's.
    private mutating func settleMiss(consume:Bool) {
        guard let n=missed else {return}
        missed=nil
        // Only an R1 card can be read again after its run is over (its board
        // can come back); a later round's card cannot.
        if n>=2 {missedKeys=[]}
        let before=state
        switch state.mode {
        case .ready:
            guard n==1 else {return}
            state.rows.append(Row(round:1,basis:.result,outcome:.lost))
            if consume {
                state.pending=nil
                state.mode = .ended
            }
        case .tracking:
            guard state.rows.last?.outcome == .unknown else {return}
            accept(Row(round:n,basis:.result,outcome:.lost),sameScreen:false)
        default: return
        }
        merge=state.rows.last.map { $0.outcome == .lost && $0.won==nil && $0.basis == .result } ?? false
        if state != before {state.revision+=1}
    }

    // Lens quits: a Game Over read once counts, and so does a miss.
    mutating func quit() {
        settle()
        settleMiss(consume:true)
    }

    // No new Game Over reading came since `mark` (Lens waits about a second),
    // or the screen is left, Live breaks or Lens quits (no mark): the latest
    // reading is what the still screen shows, so it counts. A lone paid reading
    // under GAME OVER does not: the reading before it does, if there was one.
    mutating func settle(after mark:Int?=nil) {
        guard mark == nil || mark==readingsSeen,let latest=latest else {return}
        if !latest.doubtful {count(latest.row,latest.key,latest.payout,free:latest.free)}
        else if let held {count(held.row,held.key,held.payout,free:held.free)}
    }

    // A reading of the Game Over on show counts. The first one settles the run;
    // a later one only matters as a payout counting up (see accept).
    private mutating func count(_ row:Row,_ key:[Int],_ payout:Double,free:Bool=false) {
        guard key != counted else {return}
        let same=onSummary
        let again=resumed
        onSummary=true
        resumed=false
        counted=key
        if !same {screens+=1}
        if let won=row.won {
            lastEnd=End(screen:screens,won:won,cashed:row.outcome == .cashed,payout:payout,serial:(lastEnd?.serial ?? 0)+1,free:free)
        }
        let before=state
        // A Game Over read after a MISSED card settles the run as before. One
        // read after the miss already counted (its R1 board seen again since)
        // only fills in rounds won.
        if missed != nil {missed=nil}
        else if merge,let won=row.won,row.outcome == .lost,let old=state.rows.last,old.outcome == .lost,
                old.won==nil,old.round==row.round,state.mode != .tracking {
            merge=false
            state.rows[last].won=won
            if state != before {state.revision+=1}
            return
        }
        merge=false
        accept(row,sameScreen:same,resumed:again)
        if state != before {state.revision+=1}
    }

    private mutating func review(_ reason:String, _ pending:Row?) {
        if state.mode == .tracking {state.rows[last].partial=true}
        state.mode = .review
        state.reason=reason
        state.pending=pending
        state.pending?.partial=true
    }

    mutating func interrupt() {
        settle()
        // A later round's miss is a known loss, so Live breaking needs no review.
        // An R1 miss stays kept: the other R1 card or the board can still follow.
        if (missed ?? 0)>=2 {settleMiss(consume:true)}
        latest=nil
        held=nil
        counted=nil
        onSummary=false
        resumed=false
        guard !state.rows.isEmpty || state.pending != nil else {return}
        // No run open (the last one has its result, or Lens waits for an R1, or
        // only an R1 offer is staged): Stop overlay or a reconnect has nothing
        // to lose, so no review. A staged R1 stays, so its R2 still starts the run.
        let staged=state.pending.map { $0.basis == .offer && $0.round==1 } ?? true
        if staged && [.ended, .waiting, .ready].contains(state.mode) {
            resumed = state.mode == .ended
            return
        }
        let before=state
        review("Live connection interrupted. Check whether this is the same run.",state.pending)
        if state != before {state.revision+=1}
    }

    private mutating func accept(_ seen:Row,sameScreen:Bool,resumed:Bool=false) {
        var event=seen
        switch state.mode {
        case .waiting:
            guard event.round==1,event.basis == .offer else {return}
            state.reason=""
            state.mode = .ready
        case .review:
            // The same Game Over again, or the one already counted, adds nothing.
            if sameScreen {return}
            if event.won != nil,let old=state.rows.last,old.outcome==event.outcome,old.round==event.round,
               old.won==nil || old.won==event.won {
                state.rows[last].won=event.won
                return
            }
            // A fresh R1 offer starts the next run unless the open run could
            // still be at that same R1. What was staged stays out of the count,
            // and an open run before it keeps an Unknown result.
            if event.basis == .offer,event.round==1,
               state.rows.last.map({ $0.outcome != .unknown || ($0.round ?? 0)>1 }) ?? true {
                if state.rows.last?.outcome == .unknown {state.rows[last].partial=true}
                state.mode = .ready
                state.reason=""
                state.pending=event
                return
            }
            // The game's own summary of the run that was open settles it.
            if event.won != nil,continues(event) {
                event.partial=true
                let old=state.rows.removeLast()
                event.keepContext(old)
                event.excluded=old.excluded
                state.rows.append(event)
                state.mode = .ended
                state.pending=nil
                state.reason=""
                return
            }
            // A reconnect has no run identifier. Stage the latest observation
            // separately. Even identical source pixels cannot re-link a run.
            event.partial=true
            state.pending=event
            return
        case .ended:
            if event.ended {
                let old=state.rows[last]
                if let won=event.won {
                    if sameScreen {
                        // The payout can count up from $0 on screen: same rounds won, now paid.
                        if !old.confirmed,old.won==won,old.outcome == .lost,event.outcome == .cashed {
                            event.keepContext(old)
                            event.partial=old.partial
                            event.excluded=old.excluded
                            state.rows[last]=event
                        }
                        // Any other reading of the same screen is a re-read.
                        return
                    }
                    // The Game Over that was up when Live stopped or reconnected, read again.
                    if resumed,old.won==won,old.outcome==event.outcome,old.round==event.round {return}
                    // This run's own summary, after a receipt or the user settled it.
                    if old.won==nil,old.outcome==event.outcome,old.round==event.round {
                        state.rows[last].won=won
                        return
                    }
                    // A new Game Over after a board but no R1 offer is most likely
                    // the next run, started where Lens did not see its R1. Keep the
                    // last result as it is and let the user decide.
                    if old.outcome != .unknown || old.confirmed {
                        review("Result without a clear start. Confirm if played this launch.",event)
                        return
                    }
                }
                guard !old.confirmed,event.outcome != .unknown else {return}
                if (old.outcome != .unknown && old.outcome != event.outcome) ||
                    (old.round != nil && event.round != nil && old.round != event.round) {
                    state.rows[last].outcome = .unknown
                    state.rows[last].round=nil
                    state.rows[last].partial=true
                    review("Conflicting results. Check the last run.",nil)
                } else if old.outcome == .unknown || old.round == nil && event.round != nil {
                    event.keepContext(old)
                    event.partial=true
                    event.excluded=old.excluded
                    state.rows[last]=event
                }
                return
            }
            guard event.round==1 && event.basis == .offer else {
                review("No new start seen. Check the run before counting it.",event)
                return
            }
            state.mode = .ready
        case .tracking:
            let old=state.rows[last]
            if let n=event.round,let prior=old.round {
                // Only an explicitly labelled cash receipt can refer to the
                // rung just before an offer. A rewind is not proof of a loss.
                let banked=old.basis == .offer && event.outcome == .cashed && n==prior-1
                if n<prior && !banked {
                    review("Round went backwards. The previous result is unknown.",event)
                    return
                }
                if n==prior && !event.ended && (old.basis == .cleared || event.basis == .offer) {return}
                if n>prior+1 {event.partial=true}
            }
            event.keepContext(old)
            event.partial = event.partial || old.partial
            state.rows[last]=event
            if event.ended {state.mode = .ended}
            return
        case .ready: break
        }

        if event.basis == .offer && event.round==1 {
            state.pending=event
            return
        }
        let prior=state.rows.last
        // After a fresh R1 offer, the game's summary belongs to the new run.
        // A bare receipt that matches the last result may still be that one.
        let possibleRepeat=event.won==nil && prior?.outcome==event.outcome &&
            (prior?.round==nil || event.round==nil || prior?.round==event.round)
        if event.ended && (state.pending==nil || event.outcome == .unknown || possibleRepeat) {
            review("Result without a clear start. Confirm if played this launch.",event)
            return
        }
        // Beyond R1 an offered board is evidence of a run, not evidence
        // that this particular round was played.
        event.partial = event.partial || state.pending==nil || (event.round ?? 0)>2
        if let start=state.pending {event.keepContext(start)}
        state.pending=nil
        state.rows.append(event)
        state.mode=event.ended ? .ended:.tracking
    }

    // Indexes are valid only for the exact snapshot the user reviewed.
    // A late edit cannot change another row after a removal or live update.
    mutating func apply(_ body:[String:Any]) -> Bool {
        guard let revision=body["revision"] as? Int, revision==state.revision,
              let op=body["op"] as? String else {return false}
        let index=body["index"] as? Int ?? -1
        switch op {
        case "skip":
            guard state.mode == .review else {return false}
            state.mode = .waiting
            state.reason="Waiting for the next R1 offer. Add missed runs by hand."
            state.pending=nil
        case "reset":
            // Keep every row. Results settled so far leave the win rate.
            for i in state.rows.indices where state.rows[i].outcome != .unknown {state.rows[i].excluded=true}
        case "remove":
            guard state.rows.indices.contains(index) else {return false}
            let current=index==last
            state.rows.remove(at:index)
            if current && state.mode != .review && state.pending==nil {
                state.mode = .review
                state.reason="Run removed. Check the next live reading."
            }
        case "new","link":
            guard var row=state.pending else {return false}
            if op=="link" {
                guard canLink,index==last else {return false}
                row.partial=true
                let old=state.rows.removeLast()
                row.keepContext(old)
                row.excluded=old.excluded
            }
            row.confirmed=row.ended
            row.partial = row.partial || state.mode == .review
            state.rows.append(row)
            state.mode=row.ended ? .ended:.tracking
            state.pending=nil
            state.reason=""
        case "add","edit":
            guard let value=body["round"] as? Int, (0...8).contains(value),
                  let raw=body["outcome"] as? String, let outcome=Outcome(rawValue:raw),
                  let follow=body["follow"] as? Bool,
                  !follow || outcome == .unknown && (op=="add" || index==last) else {return false}
            var row=Row(round:value==0 ? nil:value,basis:.manual,outcome:outcome,
                        partial:value==0 || outcome == .unknown,confirmed:true)
            if op=="add" {
                if state.mode == .tracking {state.rows[last].partial=true}
                state.rows.append(row)
            } else {
                guard state.rows.indices.contains(index) else {return false}
                if !state.rows[index].confirmed {row.keepContext(state.rows[index])}
                row.won=state.rows[index].won
                row.excluded=state.rows[index].excluded
                state.rows[index]=row
            }
            if follow || op=="add" || index==last && state.pending==nil {
                state.mode=follow ? .tracking:.ended
                state.reason=""
                state.pending=nil
            }
        default: return false
        }
        // What the user set wins over a miss not counted yet.
        missed=nil
        merge=false
        state.revision+=1
        return true
    }

    var canLink:Bool {
        guard state.mode == .review,let event=state.pending else {return false}
        return continues(event)
    }

    // Whether a reading can belong to the open run in the list.
    private func continues(_ event:Row) -> Bool {
        guard let previous=state.rows.last,previous.outcome == .unknown else {return false}
        guard let n=event.round,let prior=previous.round else {return true}
        return n>=prior || (event.outcome == .cashed && previous.basis == .offer && n==prior-1)
    }
}

// The win-rate record outlives a launch. One small file beside the ladder book,
// so every Lens build on this Mac adds to the same record. It holds only counts:
// for each launch with a result, how many runs were cashed out and how many lost.
// Reset record drops the earlier launches and starts the count again.
struct RunRecord {
    struct Launch: Codable, Equatable {
        var id:String
        var started:Int
        var won:Int
        var lost:Int
    }
    static let version=1
    struct Book: Codable, Equatable {
        var version=RunRecord.version
        var since:Int
        var launches=[Launch]()
    }
    struct Tally: Equatable {var won=0, lost=0}

    let url:URL
    private let id=UUID().uuidString
    private let started:Int
    private var failed=false

    init(url:URL=RunRecord.location(), now:Date=Date()) {
        self.url=url
        started=Self.time(now)
    }

    static func location() -> URL {
        if let custom=ProcessInfo.processInfo.environment["CHALK_RUN_RECORD"],!custom.isEmpty {
            return URL(fileURLWithPath:(custom as NSString).expandingTildeInPath)
        }
        // Check harnesses built from Lens.swift run with their own bundle id
        // (workspace1140.stability and the like) or none, never the real record.
        let id=Bundle.main.bundleIdentifier?.split(separator:".").last.map(String.init) ?? ""
        guard id.hasPrefix("workspace") || id.hasPrefix("share") else {
            return FileManager.default.temporaryDirectory.appendingPathComponent("chalk-lens-check-run-record.json")
        }
        return FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent("Library/Application Support/Chalk Lens/run-record.json")
    }

    static func time(_ date:Date) -> Int {Int(date.timeIntervalSince1970*1000)}

    // A cash-out, including all eight won, is a win. An open run counts for neither.
    static func tally(_ rows:[SessionRuns.Row]) -> Tally {
        var t=Tally()
        for row in rows where !row.excluded {
            if row.outcome == .cashed {t.won+=1}
            if row.outcome == .lost {t.lost+=1}
        }
        return t
    }

    // nil when the file is there but cannot be read: never overwrite it then.
    private func read(_ now:Date) -> Book? {
        guard FileManager.default.fileExists(atPath:url.path) else {return Book(since:Self.time(now))}
        guard let data=try? Data(contentsOf:url) else {return nil}
        return try? JSONDecoder().decode(Book.self,from:data)
    }

    private func write(_ book:Book) -> Bool {
        do {
            try FileManager.default.createDirectory(at:url.deletingLastPathComponent(),withIntermediateDirectories:true)
            let encoder=JSONEncoder()
            encoder.outputFormatting=[.prettyPrinted,.sortedKeys]
            try encoder.encode(book).write(to:url,options:.atomic)
            return true
        } catch {return false}
    }

    // Saves this launch's counts when they change. Returns the other launches'
    // counts, when the record starts and whether this launch is saved.
    mutating func update(_ rows:[SessionRuns.Row], now:Date=Date()) -> [String:Any] {
        // A record from a later build may hold more than this one knows: leave it.
        guard var book=read(now),book.version<=Self.version else {
            failed=true
            return ["won":0,"lost":0,"since":NSNull(),"saved":false]
        }
        let mine=Self.tally(rows)
        let want=mine.won+mine.lost>0 ? Launch(id:id,started:started,won:mine.won,lost:mine.lost):nil
        if book.launches.first(where:{ $0.id==id }) != want {
            book.launches.removeAll { $0.id==id }
            if let want {book.launches.append(want)}
            failed = !write(book)
        } else {failed=false}
        let others=book.launches.filter { $0.id != id }
        return ["won":others.reduce(0) {$0+$1.won},"lost":others.reduce(0) {$0+$1.lost},
                "since":book.since,"saved":!failed]
    }

    // Start the record again from now. The panel has already taken this
    // launch's settled results out of the count, so only the file changes.
    mutating func reset(now:Date=Date()) -> Bool {
        if let old=read(now) {
            guard old.version<=Self.version else {failed=true;return false}
        } else {
            // Unreadable: keep it beside the new one under another name.
            let aside=url.deletingLastPathComponent().appendingPathComponent("run-record-unreadable-\(Self.time(now)).json")
            do {try FileManager.default.moveItem(at:url,to:aside)} catch {failed=true;return false}
        }
        failed = !write(Book(since:Self.time(now)))
        return !failed
    }
}

// History: each board Lens saved for review, with the numbers it showed. It
// used to live in WebKit storage, which stops at 5 MB (about 30 boards) and
// then keeps new boards for the session only. Now one file per record, in a
// folder per build identity beside the ladder book. The page gets every record
// when it loads and sends each change here. Nothing here reads OCR or images.
final class HistoryStore {
    let folder:URL
    private let queue=DispatchQueue(label:"design.minime.chalklens.history")
    // A write failed this launch, so the WebKit copy is not marked imported.
    private var failed=false

    init(folder:URL=HistoryStore.location()) {self.folder=folder}

    static func location() -> URL {
        if let custom=ProcessInfo.processInfo.environment["CHALK_HISTORY_DIR"],!custom.isEmpty {
            return URL(fileURLWithPath:(custom as NSString).expandingTildeInPath,isDirectory:true)
        }
        // Check harnesses (workspace1140.stability and the like, or no bundle id)
        // never touch a real History.
        let id=Bundle.main.bundleIdentifier?.split(separator:".").last.map(String.init) ?? ""
        guard id.hasPrefix("workspace") || id.hasPrefix("share") else {
            // One folder per check process, so no check sees boards an earlier one saved.
            return FileManager.default.temporaryDirectory
                .appendingPathComponent("chalk-lens-check-history-\(ProcessInfo.processInfo.processIdentifier)",isDirectory:true)
        }
        return FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent("Library/Application Support/Chalk Lens/History/\(id)",isDirectory:true)
    }

    static func valid(_ key:String) -> Bool {
        !key.hasPrefix(".") && key.wholeMatch(of:#/[A-Za-z0-9._-]{1,200}/#) != nil
    }
    private func file(_ key:String) -> URL {folder.appendingPathComponent(key+".json")}
    private var marker:URL {folder.appendingPathComponent(".imported-webkit")}

    // The page opens with the newest boards only (about 40 KB each, so 1,500
    // is about 60 MB). Every board stays saved; older ones are left on disk.
    static let pageLimit:Int = {
        if let v=ProcessInfo.processInfo.environment["CHALK_HISTORY_PAGE"],let n=Int(v),n>0 {return n}
        return 1500
    }()

    // The records saved so far, by key: all of them, or the newest `limit` by
    // the time each was written. An unreadable file is skipped and left in place.
    func load(limit:Int?=nil) -> (items:[String:String],imported:Bool,total:Int) {
        queue.sync {
            var items=[String:String]()
            let urls=(try? FileManager.default.contentsOfDirectory(at:folder,includingPropertiesForKeys:[.contentModificationDateKey])) ?? []
            var files=urls.filter { $0.pathExtension=="json" && Self.valid($0.deletingPathExtension().lastPathComponent) }
            let total=files.count
            if let limit,files.count>limit {
                let written={ (u:URL) -> Date in (try? u.resourceValues(forKeys:[.contentModificationDateKey]).contentModificationDate) ?? .distantPast }
                files=Array(files.map { ($0,written($0)) }.sorted { $0.1 > $1.1 }.prefix(limit).map { $0.0 })
            }
            for url in files {
                guard let data=try? Data(contentsOf:url),let text=String(data:data,encoding:.utf8) else {continue}
                items[url.deletingPathExtension().lastPathComponent]=text
            }
            return (items,FileManager.default.fileExists(atPath:marker.path),total)
        }
    }

    private func write(_ data:Data,to url:URL) -> Bool {
        do {
            try FileManager.default.createDirectory(at:folder,withIntermediateDirectories:true)
            try data.write(to:url,options:.atomic)
            return true
        } catch {return false}
    }

    // Writes in the order the page sent them. `done` runs on the main queue.
    func set(_ key:String,_ value:String,done:@escaping (Bool) -> Void) {
        guard Self.valid(key) else {done(false);return}
        queue.async {
            let ok=self.write(Data(value.utf8),to:self.file(key))
            if !ok {self.failed=true}
            DispatchQueue.main.async {done(ok)}
        }
    }

    // after: the record that replaces this one. Its write was queued first, so
    // when its file is not there the write failed and this one is kept.
    func remove(_ key:String,after:String?=nil) {
        guard Self.valid(key),after.map(Self.valid) != false else {return}
        queue.async {
            if let after,!FileManager.default.fileExists(atPath:self.file(after).path) {return}
            try? FileManager.default.removeItem(at:self.file(key))
        }
    }

    // The page has copied the WebKit records. Only marked when every write worked,
    // so a failed copy is tried again at the next launch.
    func markImported() {
        queue.async {
            guard !self.failed else {return}
            _ = self.write(Data(),to:self.marker)
        }
    }

    // The script that gives the page its records before any of its own code runs.
    func pageScript() -> String {
        let (items,imported,total)=load(limit:Self.pageLimit)
        let data=(try? JSONSerialization.data(withJSONObject:items)) ?? Data("{}".utf8)
        let json=String(data:data,encoding:.utf8) ?? "{}"
        return "window.lensHistory={items:\(json),imported:\(imported),total:\(total)};"
    }
}

// The game's own result screens, read for the ladder book. Only names, points,
// rounds and lines leave here, never raw OCR text or images.
//  - The pick card after SUBMIT: WINNER! / MISSED / JUST MISSED over the picked
//    player, with "<name> scored N points on …".
//  - See who won: "ROUND N WINNERS", "K players cleared L this round", then each
//    winner's name above "NN PTS".
//  - Game Over / Cashed Out: the ladder lists every pick of the run by rung
//    ("R3" … "H. Whiteside"; R1 has two names, often surnames only).
enum GameScreens {
    struct Box {let text:String; let rect:CGRect}

    static func boxes(_ raw:[[String:Any]]) -> [Box] {
        raw.compactMap { box in
            guard let t=box["t"] as? String,let x=num(box["x"]),let y=num(box["y"]),
                  let w=num(box["w"]),let h=num(box["h"]),w>0,h>0 else {return nil}
            let text=t.precomposedStringWithCompatibilityMapping
                .split(whereSeparator:\.isWhitespace).joined(separator:" ")
            return Box(text:text,rect:CGRect(x:x,y:y,width:w,height:h))
        }
    }
    private static func num(_ v:Any?) -> CGFloat? {
        switch v {
        case let v as CGFloat: return v
        case let v as Double: return CGFloat(v)
        case let v as NSNumber: return CGFloat(truncating:v)
        default: return nil
        }
    }
    private static func headerRound(_ raw:[[String:Any]]) -> Int? {
        if case .known(let n)=Reader.round(in:raw) {return n}
        return nil
    }

    // "December 26, 2005", "Mar 14, 2023" or "Jan 7,2020" as YYYY-MM-DD.
    static func date(_ text:String) -> String? {
        let months=["jan","feb","mar","apr","may","jun","jul","aug","sep","oct","nov","dec"]
        guard let m=text.lowercased().wholeMatch(of:#/([a-z]{3})[a-z]*\.? ?(\d{1,2}), ?((?:19|20)\d{2})/#),
              let month=months.firstIndex(of:String(m.1)),let day=Int(m.2),let year=Int(m.3),(1...31).contains(day) else {return nil}
        return String(format:"%04d-%02d-%02d",year,month+1,day)
    }
    // The value printed just below a label, such as "39" under "MIN".
    private static func below(_ label:Box,_ read:[Box]) -> String? {
        let values=read.filter { b in
            let gap=b.rect.minY-label.rect.maxY
            return gap > -0.005 && gap < 0.03 && b.rect.minX<label.rect.maxX+0.02 && b.rect.maxX>label.rect.minX-0.02
        }
        return values.count==1 ? values[0].text:nil
    }

    // A frame that shows an end screen or See who won is not a pick card, even
    // while the card is still fading out.
    private static func otherScreen(_ read:[Box]) -> Bool {
        read.contains { b in
            let t=b.text.lowercased()
            return t.wholeMatch(of:#/(game over|cashed ?out)[!. ]*|rounds won|payout|round ?[1-8] ?winners/#) != nil
        }
    }

    // The pick card. Its verdict and the points must both be read.
    static func pick(_ raw:[[String:Any]]) -> [String:Any]? {
        let read=boxes(raw)
        guard !otherScreen(read) else {return nil}
        let verdicts=Set(read.compactMap { b -> String? in
            let t=b.text.lowercased().trimmingCharacters(in:CharacterSet(charactersIn:"!.®© "))
            return ["winner":"cleared","missed":"missed","just missed":"missed"][t]
        })
        guard verdicts.count==1,let verdict=verdicts.first else {return nil}
        // A long name wraps the sentence: "Shai Gilgeous-Alexander scored 18" over
        // "points on 7-of-20 …", or "Karl-Anthony Towns scored 17 points" over
        // "on …" (29 cards unread on Dec 19, 1.14.4).
        let sentences=read.compactMap { b -> (String,Int)? in
            guard let m=b.text.firstMatch(of:#/^([A-Za-zÀ-ÿĀ-žА-я'’.\- ]{3,40}?) scored (\d{1,3})(?: points?)?(?: on\b|$)/#),
                  let points=Int(m.2) else {return nil}
            return (String(m.1).trimmingCharacters(in:.whitespaces),points)
        }
        let sentence=read.contains { $0.text.contains(" scored ") }
        guard let (name,points)=sentences.count==1 ? sentences.first : sentence ? nil : layout(read),points<=200 else {return nil}
        var info:[String:Any]=["kind":"pick","name":name,"points":points,"verdict":verdict]
        if let n=headerRound(raw) {info["round"]=n}
        // The line printed beside the name, just above "Points".
        let lines=read.filter { $0.text=="Points" }.compactMap { label -> Double? in
            let above=read.filter { b in
                let gap=label.rect.minY-b.rect.maxY
                return gap > -0.005 && gap < 0.03 && abs(b.rect.minX-label.rect.minX)<0.03 && b.text.wholeMatch(of:#/\d{1,2}(?:\.5)?/#) != nil
            }
            return above.count==1 ? Double(above[0].text):nil
        }
        if Set(lines).count==1 {info["line"]=lines[0]}
        // The hidden game it was: date, matchup and the box line, when read.
        let dates=Set(read.compactMap { date($0.text) })
        if dates.count==1 {info["date"]=dates.first!}
        let matchups=Set(read.compactMap { b -> String? in
            b.text.wholeMatch(of:#/[A-Z]{2,4} (?:vs\.?|@) [A-Z]{2,4}/#).map { String($0.0) }
        })
        if matchups.count==1 {info["matchup"]=matchups.first!}
        var line:[String:String]=[:]
        // Vision reads 3PT with a Cyrillic З and Р at times.
        for (key,label) in ["min":"MIN","fg":"FG","3pt":"3PT","ft":"FT"] {
            let labels=read.filter { $0.text.uppercased().replacingOccurrences(of:"З",with:"3").replacingOccurrences(of:"Р",with:"P")
                .replacingOccurrences(of:"Т",with:"T")==label }
            guard labels.count==1,let value=below(labels[0],read),
                  value.wholeMatch(of:#/\d{1,2}(?::\d{2})?|\d{1,2}\/\d{1,2}/#) != nil else {continue}
            line[key]=value
        }
        if !line.isEmpty {info["box"]=line}
        // 1.14.4: how many cleared, from the card itself, so a board is not lost
        // when See who won is never opened. "No other players cleared": nobody
        // but this card's player (2 boards on Dec 19). On a miss, "+N" left of
        // "See who won" is N more than the three faces shown: N+3 of the board
        // cleared (152 of 152 Dec 19 misses followed by their list). With fewer
        // than four there is no "+N", and then the card gives no count.
        if read.contains(where:{ $0.text.lowercased().trimmingCharacters(in:CharacterSet(charactersIn:"!. "))=="no other players cleared" }) {
            info["others"]=0
        } else if verdict=="missed" {
            let see=read.filter {$0.text.lowercased()=="see who won"}
            let more=see.count==1 ? read.compactMap { b -> Int? in
                guard abs(b.rect.midY-see[0].rect.midY)<0.03,b.rect.maxX<=see[0].rect.minX+0.005,
                      let m=b.text.trimmingCharacters(in:.whitespaces).wholeMatch(of:#/\+([1-6])/#) else {return nil}
                return Int(m.1)
            }:[]
            if more.count==1 {info["winners"]=more[0]+3}
        }
        return info
    }

    // A card with no sentence at all (a game without a free throw, Dec 19):
    // the name sits just above the matchup ("Elton Brand" over "LAC vs LAL")
    // and the points alone below the line and "Points", above the MIN and FG
    // labels, right of the middle. Exactly one of each, or nothing.
    private static func layout(_ read:[Box]) -> (String,Int)? {
        let matchups=read.filter { $0.text.wholeMatch(of:#/[A-Z]{2,4} (?:vs\.?|@) [A-Z]{2,4}/#) != nil }
        let labels=read.filter { $0.text=="Points" }
        let row=read.filter { ["MIN","FG"].contains($0.text) }
        guard matchups.count==1,labels.count==1,!row.isEmpty,let matchup=matchups.first,let label=labels.first else {return nil}
        let names=read.filter { b in
            let gap=matchup.rect.minY-b.rect.maxY
            return gap > -0.005 && gap < 0.03 && abs(b.rect.minX-matchup.rect.minX)<0.03 &&
                b.text.wholeMatch(of:#/[A-Za-zÀ-ÿĀ-žА-я'’.\- ]{3,40}/#) != nil
        }
        let top=row.map(\.rect.minY).min() ?? 0
        let points=read.compactMap { b -> Int? in
            guard b.rect.minY>label.rect.maxY-0.005,b.rect.maxY<top+0.005,b.rect.minX>0.4,
                  b.text.wholeMatch(of:#/\d{1,3}/#) != nil else {return nil}
            return Int(b.text)
        }
        guard names.count==1,points.count==1 else {return nil}
        return (names[0].text,points[0])
    }

    // See who won. Each name sits just above its "NN PTS".
    static func winners(_ raw:[[String:Any]]) -> [String:Any]? {
        let read=boxes(raw)
        let titles=Set(read.compactMap { b -> Int? in
            guard let m=b.text.lowercased().wholeMatch(of:#/round ?([1-8]) ?winners/#) else {return nil}
            return Int(m.1)
        })
        guard titles.count==1,let round=titles.first else {return nil}
        var info:[String:Any]=["kind":"winners","round":round]
        if let m=read.lazy.compactMap({ $0.text.lowercased().wholeMatch(of:#/(\d{1,2}) players? cleared (\d{1,2}(?:\.\d)?) this round/#) }).first,
           let count=Int(m.1),let line=Double(m.2),count<=10 {
            info["count"]=count
            info["line"]=line
        }
        let scores=read.compactMap { b -> (CGRect,Int)? in
            guard let m=b.text.uppercased().wholeMatch(of:#/(\d{1,3}) ?PTS/#),let p=Int(m.1),p<=200 else {return nil}
            return (b.rect,p)
        }
        var players=[[String:Any]]()
        for (rect,points) in scores {
            let above=read.filter { b in
                let gap=rect.minY-b.rect.maxY
                return gap > -0.005 && gap < 0.03 && abs(b.rect.minX-rect.minX)<0.03 &&
                    b.text.rangeOfCharacter(from:.letters) != nil && b.text.uppercased().wholeMatch(of:#/\d{1,3} ?PTS/#) == nil
            }
            guard above.count==1 else {continue}
            var player:[String:Any]=["name":above[0].text,"points":points]
            let dated=read.compactMap { b -> String? in
                let gap=b.rect.minY-rect.maxY
                guard gap > -0.005 && gap < 0.03 && abs(b.rect.minX-rect.minX)<0.03 else {return nil}
                return date(b.text)
            }
            if dated.count==1 {player["date"]=dated[0]}
            players.append(player)
        }
        info["players"]=players
        return info
    }

    // "ROUND 5 CLEARED": the screen after each round passed, before the next
    // board. Its ladder names every pick so far (1.14.4).
    static func cleared(_ raw:[[String:Any]]) -> Int? {
        let titles=Set(boxes(raw).compactMap { b -> Int? in
            guard let m=b.text.lowercased().wholeMatch(of:#/round ?([1-8]) ?cleared[!. ]*/#) else {return nil}
            return Int(m.1)
        })
        return titles.count==1 ? titles.first:nil
    }

    // 1.14.5 (round-label audit A, N1): "ROUND 0 CLEARED" (Vision reads "ROUND O
    // CLEARED"), the game's own off-by-one after R1 on Dec 20 at 1:53 PM, before
    // its R2 board shown as "Round 1 for 1.25x · Make 1 pick". The ladder book
    // takes it as R1 passed for that board. Rounds 1-8 read as before.
    static func clearedZero(_ raw:[[String:Any]]) -> Bool {
        cleared(raw) == nil && boxes(raw).contains { $0.text.lowercased().wholeMatch(of:#/round ?[0o] ?cleared[!. ]*/#) != nil }
    }

    // 1.14.5 (round-label audit B, S2): the same glitch later in the ladder. The
    // round just passed sits at the top ("Round 6"), as on every cleared screen,
    // but the banner is one behind ("ROUND 5 CLEARED", Dec 19 at 6:25 PM), and the
    // next board is shown one round low ("Round 6 for 20x", really Round 7).
    // Returns that top round, 2-8, when the banner is exactly one behind it
    // (Round 1 over ROUND 0 is clearedZero). Normal screens agree, so nil.
    static func clearedBehind(_ raw:[[String:Any]]) -> Int? {
        let read=boxes(raw)
        let tops=read.compactMap { b -> (Int,CGFloat)? in
            guard let m=b.text.lowercased().wholeMatch(of:#/round ?([1-8])/#),let n=Int(m.1) else {return nil}
            return (n,b.rect.minY)
        }
        let banners=read.filter { $0.text.lowercased().wholeMatch(of:#/round ?[1-8] ?cleared[!. ]*/#) != nil }
        guard let k=cleared(raw),banners.count>0,Set(tops.map(\.0)).count==1,let top=tops.first,
              top.0==k+1,(2...8).contains(top.0),tops.allSatisfy({ t in banners.allSatisfy { t.1<$0.rect.minY } }) else {return nil}
        return top.0
    }

    // The game's own result screens: a pick card, See who won, a round cleared
    // or the end of the run. Never a board.
    static func result(_ raw:[[String:Any]]) -> Bool {
        let read=boxes(raw)
        guard !read.contains(where:{ $0.text.lowercased()=="line to beat" }) else {return false}
        return read.contains { b in
            let t=b.text.lowercased().trimmingCharacters(in:CharacterSet(charactersIn:"!.®© "))
            return ["winner","missed","just missed","rounds won","payout"].contains(t) ||
                t.wholeMatch(of:#/game over|cashed ?out|round ?[1-8] ?(?:cleared|winners)|(?:[0-9][0-9.,]* ?[xх]|\$ ?[0-9][0-9.,]*) ?winner|play again.*/#) != nil
        }
    }

    // 1.14.4: where the cash-out tip goes on the game. The board's pinned
    // header has three columns: "Make 1 pick" over the pick slot (the picture
    // of the player just tapped, which Vision does not read, so the tip stays
    // out of that column), the line to beat with its number ("19.5 pts") under
    // it, and "Next payout" with the multiplier ("2X") under it. The tip goes
    // over the next payout, right of the line: cover is that label and
    // multiplier, which the tip hides whole ("Round 2 for 2x" above still
    // shows the multiplier); area is where it may grow, from the line's number
    // to the right edge, as tall as the header row, and touches no other box
    // read on this frame, so it can never cover a card, a hint or the line.
    // Normalized, top-left origin, as the boxes are. nil without a clear spot.
    static func tipSpot(_ raw:[[String:Any]]) -> (area:CGRect,cover:CGRect)? {
        let read=boxes(raw)
        let number=#/[0-9]{1,2}(?:[.,][0-9])? ?(?:pts?)?/#
        // Vision reads each label and the number or multiplier under it apart
        // (a spot on 5,867 of 5,867 boards on Dec 19); anything else gets none.
        let labels=read.filter {$0.text.lowercased().hasPrefix("line to beat")}
        guard labels.count==1,let label=labels.first,label.text.lowercased()=="line to beat",label.rect.maxY<0.4 else {return nil}
        func under(_ top:CGRect,_ fits:(String) -> Bool) -> [Box] {
            read.filter { b in
                let gap=b.rect.minY-top.maxY
                return gap > -0.005 && gap < 0.03 && b.rect.minX<top.maxX && b.rect.maxX>top.minX && fits(b.text.lowercased())
            }
        }
        let values=under(label.rect) {$0.wholeMatch(of:number) != nil}
        guard values.count==1,let value=values.first else {return nil}
        // "pts" read on its own, beside the number.
        let pts=read.filter { ["pt","pts"].contains($0.text.lowercased()) && $0.rect.minX>value.rect.minX &&
            $0.rect.midY>value.rect.minY && $0.rect.midY<value.rect.maxY }
        let line=([label.rect.maxX,value.rect.maxX]+pts.map(\.rect.maxX)).max()!
        let payouts=read.filter { $0.text.lowercased()=="next payout" && $0.rect.minX>line && abs($0.rect.midY-label.rect.midY)<0.02 }
        guard payouts.count==1,let payout=payouts.first else {return nil}
        // "2X", "1.25X", "100X"; Vision sometimes reads the X as Cyrillic or twice.
        let multipliers=under(payout.rect) {$0.wholeMatch(of:#/[0-9]{1,3}(?:[.,][0-9]{1,2})? ?[xх×]{1,2}/#) != nil}
        guard multipliers.count==1,let multiplier=multipliers.first else {return nil}
        let cover=payout.rect.union(multiplier.rect)
        // Hints of a card scrolled up to the header can sit 0.01 under the number.
        let top=min(label.rect.minY,cover.minY)-0.01, bottom=max(value.rect.maxY,cover.maxY)+0.005
        let area=CGRect(x:line+0.015,y:top,width:0.99-line-0.015,height:bottom-top)
        guard area.width>=cover.width+0.02,area.contains(cover) else {return nil}
        guard !read.contains(where:{ $0.rect.intersects(area) && $0.rect != payout.rect && $0.rect != multiplier.rect }) else {return nil}
        return (area,cover)
    }

    // Game Over, Cashed Out, the WINNER screen or a round cleared: the picks
    // named on each rung of the ladder.
    static func ladder(_ raw:[[String:Any]]) -> [[String:Any]] {
        let read=boxes(raw)
        // The end screen itself, not the pick card still fading out over it.
        guard read.contains(where:{ $0.text.lowercased().wholeMatch(of:#/(game over|cashed ?out|round ?[1-8] ?cleared|(?:[0-9][0-9.,]* ?[xх]|\$ ?[0-9][0-9.,]*) ?winner)[!. ]*/#) != nil }),
              !read.contains(where:{ $0.text.contains(#/scored \d{1,3} points?/#) }) else {return []}
        let rungs=read.compactMap { b -> (Int,CGRect)? in
            guard let m=b.text.wholeMatch(of:#/R([1-8])/#),let n=Int(m.1) else {return nil}
            return (n,b.rect)
        }
        guard Set(rungs.map(\.0)).count==rungs.count,rungs.count>=3 else {return []}
        let left=rungs.map(\.1.maxX).max() ?? 0
        var names=[Int:[String]]()
        for b in read where b.rect.minX>left+0.15 && b.rect.maxX<0.8 {
            let t=b.text
            // A name has letters and no digits: never a box line, multiplier or "1 pick".
            guard t.rangeOfCharacter(from:.letters) != nil,t.rangeOfCharacter(from:.decimalDigits) == nil,
                  t.lowercased().wholeMatch(of:#/\d* ?picks?|[0-9.,]+ ?[xх]|r[1-8]|points?( scored)?/#) == nil else {continue}
            let mid=b.rect.midY
            let near=rungs.filter { abs($0.1.midY-mid)<0.025 }
            guard near.count==1 else {continue}
            names[near[0].0,default:[]].append(t)
        }
        return names.keys.sorted().map { ["round":$0,"names":names[$0]!] }
    }
}

// A plain record of every result and end screen Lens read, and of the boards
// (their header says "Next payout"): the text Vision found with its place on
// screen, what Lens made of it and what the run list did. One JSON line per
// changed frame, one file per day, beside the ladder book, so a missed or
// misread end screen can be looked at afterwards. No images. A day's file
// holds up to 200 MB; past that the day goes on in end-screens-DAY_2.jsonl,
// _3 and so on (1.14.4; before, the rest of the day was dropped).
final class EndScreenLog {
    let folder:URL
    let limit:Int
    private let queue=DispatchQueue(label:"design.minime.chalklens.endscreens")
    private var last=""
    private var part=(day:"",number:1)
    // About 50 KB a game with positions to 3 decimals (Dec 19: 104 KB with
    // 17-digit ones), so about 4,000 games a file.
    static let limit=200_000_000
    // Enough for 10 GB a day; past it lines are dropped.
    static let parts=50

    init(folder:URL=EndScreenLog.location(),limit:Int=EndScreenLog.limit) {self.folder=folder;self.limit=limit}

    static func name(_ day:String,_ number:Int) -> String {
        number==1 ? "end-screens-\(day).jsonl" : "end-screens-\(day)_\(number).jsonl"
    }
    // A place on screen to 3 decimals, written as just that: a Double is
    // written with 17 digits (0.099000000000000005), half of every line.
    static func place(_ v:Double) -> NSDecimalNumber {
        let thousandths=(v*1000).rounded()
        guard thousandths.isFinite,abs(thousandths)<1e15 else {return NSDecimalNumber.zero}
        return NSDecimalNumber(mantissa:UInt64(abs(thousandths)),exponent:-3,isNegative:thousandths<0)
    }

    static func location() -> URL {
        if let custom=ProcessInfo.processInfo.environment["CHALK_END_LOG"],!custom.isEmpty {
            return URL(fileURLWithPath:(custom as NSString).expandingTildeInPath,isDirectory:true)
        }
        let id=Bundle.main.bundleIdentifier?.split(separator:".").last.map(String.init) ?? ""
        guard id.hasPrefix("workspace") || id.hasPrefix("share") else {
            return FileManager.default.temporaryDirectory.appendingPathComponent("chalk-lens-check-end-screens",isDirectory:true)
        }
        return FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent("Library/Application Support/Chalk Lens/End screens",isDirectory:true)
    }

    // Result, See who won and end screens, and boards: the board header's
    // "Next payout" matches "payout" (Dec 19: 86% of the bytes). The boards
    // are kept on purpose; the cash-out tip's spot was worked out from them.
    static func relevant(_ raw:[[String:Any]]) -> Bool {
        let text=raw.compactMap { ($0["t"] as? String)?.lowercased() }.joined(separator:" ")
        return text.contains(#/game over|cashed ?out|rounds won|payout|winners|scored \d{1,3} points|see who won|players who cleared|round ?[1-8] ?cleared|winner!|missed|play again/#)
    }

    func note(_ raw:[[String:Any]],_ parsed:[String:Any],now:Date=Date()) {
        let boxes=raw.compactMap { box -> [Any]? in
            guard let t=box["t"] as? String else {return nil}
            let n={ (k:String) -> NSDecimalNumber in
                Self.place((box[k] as? NSNumber)?.doubleValue ?? (box[k] as? Double) ?? 0)
            }
            return [t,n("x"),n("y"),n("w"),n("h")]
        }
        let text=boxes.map { "\($0[0])" }.joined(separator:"|")
        guard text != last else {return}
        last=text
        let stamp=ISO8601DateFormatter.string(from:now,timeZone:.current,formatOptions:[.withInternetDateTime,.withFractionalSeconds])
        let line:[String:Any]=["time":stamp,"boxes":boxes,"read":parsed,"retry":raw.last?["priorTerms"] != nil]
        guard JSONSerialization.isValidJSONObject(line),var data=try? JSONSerialization.data(withJSONObject:line,options:[.sortedKeys]) else {return}
        data.append(0x0a)
        let day=String(stamp.prefix(10)), bytes=data
        queue.async {
            do {
                try FileManager.default.createDirectory(at:self.folder,withIntermediateDirectories:true)
                // A relaunch goes on in the day's last part, not in the slack of
                // a full earlier one, so the parts stay in time order (upgrade recheck R1).
                if self.part.day != day {
                    let parts=(1...Self.parts).filter {FileManager.default.fileExists(atPath:self.folder.appendingPathComponent(Self.name(day,$0)).path)}
                    self.part=(day,parts.last ?? 1)
                }
                while self.part.number<=Self.parts {
                    let file=self.folder.appendingPathComponent(Self.name(day,self.part.number))
                    if !FileManager.default.fileExists(atPath:file.path) {
                        try bytes.write(to:file)
                        return
                    }
                    let handle=try FileHandle(forWritingTo:file)
                    defer {try? handle.close()}
                    if try handle.seekToEnd()+UInt64(bytes.count) <= UInt64(self.limit) {
                        try handle.write(contentsOf:bytes)
                        return
                    }
                    self.part.number+=1
                }
            } catch {}
        }
    }
}
