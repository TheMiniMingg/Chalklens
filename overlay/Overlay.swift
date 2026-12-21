import AppKit
import ScreenCaptureKit
import VideoToolbox

// Top-left normalized coordinates match Vision's converted text rectangles.
struct LiveCard: Codable {
    let name, pace, defense, minutes: String
    let era: Int
    let pid: Int?
    let ppg: Double?
    // What the ladder book matches on one card: player, era, hints and PPG to
    // 0.1. The PPG part is nil when it could not be read.
    struct BookKey:Hashable {
        let terms:String, ppg:Int?
        // A PPG missing on this frame contradicts nothing. One that is read must
        // equal the board's, so it never matches a board card without a PPG.
        func shows(_ card:BookKey) -> Bool {terms==card.terms && (ppg==nil || ppg==card.ppg)}
    }
    var bookKey:BookKey? {
        guard let pid else {return nil}
        let terms="\(pid)/\(era)/\(pace)/\(defense)/\(minutes)"
        guard let ppg else {return BookKey(terms:terms,ppg:nil)}
        guard ppg.isFinite,abs(ppg)<1000 else {return nil}
        return BookKey(terms:terms,ppg:Int((ppg*10).rounded()))
    }
}

struct Mark: Codable {
    let card: LiveCard
    var reason: String?
    let left, right, y, height: CGFloat
    var rate: Double?
    let line: Double
    var over, n: Int
    var estimate: Double? = nil
    var small: Bool? = nil
    // Bottom of the printed name and top of the first hint row, when both were read.
    var top: CGFloat? = nil, bottom: CGFloat? = nil
    // The panel's "Typical this round" (Realistic.rate) for this frame's round.
    // Only a ranked card without a problem carries one. It is what the badge
    // shows, and with H in tenths it sets the star and the outline (Rank).
    var typical: Double? = nil
    var validReading:Bool {
        guard n>=0, n<=9_007_199_254_740_991, over>=0, over<=n else {return false}
        if let estimate, n<3 || !estimate.isFinite || !(0...1).contains(estimate) {return false}
        if let typical, n<Mark.leastMatches || reason != nil || !typical.isFinite || !(0...1).contains(typical) {return false}
        if n==0 {return rate==nil}
        return reason==nil && rate==Double(over)/Double(n)
    }
    // Realistic.whole in the panel: Math.round(Number((100*x).toFixed(6))).
    // Six decimals first, so 64.4999… shows as the panel's 65, then halves up.
    var shownTypical:Int? {
        guard validReading,let typical,let six=Double(String(format:"%.6f",100*typical)) else {return nil}
        return Int(six.rounded(.toNearestOrAwayFromZero))
    }
    var displayedH:Int? {
        guard validReading,let rate else {return nil}
        // Match WebKit (100*rate).toFixed(1), including half-tenths.
        // Fused subtraction preserves the side of the decimal midpoint.
        let percent=100*rate, lower=Int(percent*10)
        return lower + ((-Double(lower)-0.5).addingProduct(10,percent) >= 0 ? 1 : 0)
    }
    // The panel's rule for the star (Ladder.leastMatches): a card with fewer
    // matched games keeps its counts, but is never the board's best or near it.
    static let leastMatches=5
    var rankedH:Int? {n>=Mark.leastMatches ? displayedH : nil}
    // Fewer than 10 games, or all or none of them cleared: orange in the panel.
    var lessSure:Bool {n<10 || n>0 && (over==n || over==0)}
    // The star's key, as Ladder.rank 'Typical' in the panel: the badge's whole
    // Typical, then H in tenths. Without Typical, H alone, the 1.14.0 rule.
    struct Rank: Equatable {
        let typical: Int?
        let h: Int
    }
    var rank:Rank? {rankedH.map {Rank(typical:shownTypical,h:$0)}}
    // The best key on a board. Any Typical decides it; only a board without one
    // falls back to H. The two rules never mix.
    static func best(_ keys:[Rank]) -> Rank? {
        let typed=keys.filter {$0.typical != nil}
        if !typed.isEmpty {return typed.max {($0.typical!,$0.h) < ($1.typical!,$1.h)}}
        return keys.max {$0.h < $1.h}
    }
    var identity:String? {card.pid.map {"\($0)/\(card.era)"}}

}

// Apply only after the stream token is verified. Never reuse a prior
// position or score. A scrolling board cannot change its own target.
struct LiveBoard {
    private var round: Int?
    private var line: Double?
    private var hints=[String:LiveCard]()
    private var scores=[String:Mark.Rank]()
    // 1.14.5: another line read on this board, and on how many frames in a row.
    private var other:(line:Double,frames:Int)?
    // 1.14.5: frames read at the board's line, for the fallback below.
    private var lineFrames=0
    var best:Mark.Rank? {Mark.best(Array(scores.values))}
    private(set) var warning: String?
    // 1.14.5: this frame read another line than the board's, so it was held:
    // no badges, and nothing for the panel or the book but a result screen.
    private(set) var held=false
    // The same other line on this many frames in a row is a new board.
    static let newLine=3
    static let misread="Line misread · board kept"

    mutating func accept(_ marks:[Mark], boxes:[[String:Any]]) -> [Mark] {
        held=false
        if Reader.hint(for:boxes).hasPrefix("Results") {
            self=LiveBoard()
            return []
        }
        // Only a positively identified round can carry state across frames.
        // A missing header still permits independent scoring of the visible cards.
        switch Reader.round(in:boxes) {
        case .known(let number):
            if round != number {self=LiveBoard()}
            round=number
        case .missing:
            self=LiveBoard()
        case .ambiguous:
            self=LiveBoard()
            warning="Conflicting round labels"
            return []
        }
        warning=nil
        guard let target=marks.first?.line else {scores.removeAll();return []}
        guard marks.allSatisfy({$0.line == target}) else {
            held=true
            warning=Self.misread
            return []
        }
        if let line,line != target {
            // 1.14.5: on Dec 20 single frames of a board read Line 18.5 as 10.5.
            // Each one wiped the panel's cards, and a board read that way might
            // never have all ten at once, so the book left its round out. Such a
            // frame is held and the board kept. Short-board audit A (S3/S4): a
            // misread line keeps the board's players, so cards of this board hold
            // the frame however long the misread lasts, and other players than
            // the ten a board can hold are a new board at once. Otherwise the same
            // other line on 3 frames in a row is a new board, and with this
            // board's players only once it was read on more frames than this
            // board's line (its first frame misread).
            let frames=(other?.line == target ? other?.frames ?? 0 : 0)+1
            let ids=Set(marks.compactMap(\.identity))
            let known=ids.filter {hints[$0] != nil}.count, fresh=ids.count-known
            let same=known>0 && 2*known >= ids.count
            let newBoard=(!same && fresh>0 && hints.count+fresh>10) ||
                (frames >= Self.newLine && (!same || frames > lineFrames))
            guard newBoard else {
                other=(target,frames)
                held=true
                warning=Self.misread
                return []
            }
            let number=round
            self=LiveBoard()
            round=number
        }
        other=nil
        lineFrames+=1
        var visible=[Mark]()
        let duplicate=Set(Dictionary(grouping:marks.compactMap(\.identity),by:{$0}).filter{$0.value.count>1}.keys)
        for var mark in marks {
            let c=mark.card
            guard let pid=c.pid else {visible.append(mark);continue}
            let key="\(pid)/\(c.era)"
            if let old=hints[key] {
                if c.pace != old.pace || c.defense != old.defense || c.minutes != old.minutes {
                    mark.rate=nil
                    mark.estimate=nil
                    mark.typical=nil
                    mark.over=0
                    mark.n=0
                    mark.reason="Check hints"
                }
            } else {
                guard hints.count<10 else {warning="Extra card · verify or reset";continue}
                line=target
                hints[key]=c
            }
            if duplicate.contains(key) {
                mark.n=0;mark.over=0;mark.rate=nil;mark.estimate=nil;mark.typical=nil;mark.reason="Check hints"
            }
            scores[key]=mark.rank
            visible.append(mark)
        }
        return visible
    }
}

// One line: the rate, or its count when a rate would mislead. A solved card has
// its tag on the same line. The width between OCR anchors can be much smaller
// than the width of the card, and the height is the gap between its texts.
// 1.14.3: the board's best card (the panel's ★) draws a "★" before the value
// when it fits at that size, like the SOLVED tag, so value() never changes.
@MainActor
struct BadgeLayout {
    let text: NSAttributedString
    let tag: NSAttributedString?
    var star: NSAttributedString? = nil
    let width, height: CGFloat
    static let green=NSColor(srgbRed:0.30,green:0.95,blue:0.45,alpha:1)
    static let dark=NSColor(srgbRed:0.05,green:0.12,blue:0.08,alpha:1)

    static func value(_ mark:Mark) -> String {
        guard mark.validReading else {return "Invalid"}
        guard mark.rate != nil, mark.n > 0 else {
            return ["0 matches":"0 games","History unavailable":"No log","No games":"No data","Check hints":"Hints?"][mark.reason ?? ""] ?? "Name?"
        }
        // The realistic chance, in whole percent like the panel. A raw match
        // rate keeps its tenth, so the two never look alike.
        if let typical=mark.shownTypical {return "\(typical)%"}
        // A percentage of one to four games would look like a rating. Show the count.
        if mark.over>0 && mark.over<mark.n, let h=mark.rankedH {return String(h/10)+"."+String(h%10)+"%"}
        return "\(mark.over)/\(mark.n)"
    }

    static func make(_ mark:Mark, space:CGFloat, size:CGFloat, color:NSColor,
                     room:CGFloat = .infinity, solved:Bool=false, star:Bool=false) -> BadgeLayout? {
        guard space >= 32 else {return nil}
        // A less-sure ★ also gets a 2 pt orange ring (BadgeView.ring), so its
        // glyph needs 4 more points to stay clear of it.
        let ring:CGFloat=star && mark.rate != nil && mark.lessSure ? 4:0
        func fit(_ value:String,_ ink:NSColor,_ tag:String? = nil) -> BadgeLayout? {
            let tag=tag.map {NSAttributedString(string:$0,attributes:[.foregroundColor:dark,
                .font:NSFont.systemFont(ofSize:9,weight:.heavy)])}
            let extra=tag.map {ceil($0.size().width)+4} ?? 0
            let sizes=Array(stride(from:size,through:9,by:-0.5))+[CGFloat(9)]
            // Narrower letters only where 9 points still do not fit.
            let fonts=sizes.map {(NSFont.monospacedDigitSystemFont(ofSize:$0,weight:.bold),CGFloat(8))} +
                [(NSFont.systemFont(ofSize:9,weight:.bold,width:.condensed),CGFloat(4)),
                 (NSFont.systemFont(ofSize:9,weight:.bold,width:.compressed),CGFloat(3))]
            for (font,edges) in fonts where font.pointSize==9 || font.capHeight+5<=room {
                let text=NSAttributedString(string:value,attributes:[.foregroundColor:ink,.font:font])
                let w=ceil(text.size().width)+extra
                let height=floor(min(ceil(text.size().height)+3,max(10,room)))
                // The ★ only at the size the value fits without it: no room, no glyph.
                let glyph=star ? NSAttributedString(string:"★",attributes:[.foregroundColor:ink,.font:font]) : nil
                if let glyph,w+ceil(glyph.size().width)+2+edges+ring<=space {
                    return BadgeLayout(text:text,tag:tag,star:glyph,width:min(space,w+ceil(glyph.size().width)+2+10+ring),height:height)
                }
                if w+edges<=space {
                    return BadgeLayout(text:text,tag:tag,width:min(space,w+10),height:height)
                }
            }
            return nil
        }
        let value=value(mark)
        if solved {
            // Without room for either tag the whole badge turns green.
            return fit(value,color,"SOLVED") ?? fit(value,color,"✓") ?? fit(value,dark) ?? fit("—",dark)
        }
        return fit(value,color) ?? fit("—",color)
    }

    func draw(in rect:NSRect) {
        // Center the digits themselves, so a low badge never clips them.
        func draw(_ line:NSAttributedString,_ x:CGFloat) {
            let font=line.attribute(.font,at:0,effectiveRange:nil) as! NSFont
            line.draw(at:NSPoint(x:x,y:rect.midY+font.capHeight/2-font.ascender))
        }
        let pill=tag.map {ceil($0.size().width)+2} ?? 0, extra=tag==nil ? 0 : pill+2
        let glyph=star.map {ceil($0.size().width)+2} ?? 0
        let x=rect.midX-(text.size().width+extra+glyph)/2
        if let tag {
            let h=min(13,rect.height-4)
            BadgeLayout.green.setFill()
            NSBezierPath(roundedRect:NSRect(x:x,y:rect.midY-h/2,width:pill,height:h),xRadius:3,yRadius:3).fill()
            draw(tag,x+1)
        }
        if let star {draw(star,x+extra)}
        draw(text,x+extra+glyph)
    }
}

final class BadgeView: NSView {
    override var isFlipped: Bool { true }
    var best:Mark.Rank?
    var emphasize=true { didSet {needsDisplay=true} }
    enum Outline {case top, near}
    // Yellow is the panel's ★ and teal its ◆. With Typical on the board: the
    // best whole Typical (ties by H), and within 2 points of it. Without:
    // the best H, and within 5.0 points of it. 1.14.3 (declutter): the ★
    // badge is filled yellow with near-black text and a "★" when it fits, the
    // ◆ badge is tinted teal with a 2 pt teal ring, and every other badge has
    // white text and no ring, so the eye goes straight to the two that matter.
    // A ★ on fewer than 10 games or all/none cleared gets a 2 pt orange ring.
    static let starFill=NSColor.systemYellow
    static let nearFill=NSColor(srgbRed:0x17/255.0,green:0x30/255.0,blue:0x34/255.0,alpha:0.98)
    static let plainFill=NSColor(srgbRed:0.057,green:0.106,blue:0.088,alpha:0.98)
    func outline(_ mark:Mark) -> Outline? {
        guard emphasize,let best,let key=mark.rank else {return nil}
        if key==best {return .top}
        if let top=best.typical {
            guard let typical=key.typical,top-typical<=2,(typical,key.h)<=(top,best.h) else {return nil}
            return .near
        }
        guard key.typical==nil,best.h-key.h<=50,key.h<=best.h else {return nil}
        return .near
    }
    // The 2 pt ring inside a badge: teal on ◆, and orange on a ★ that is less
    // sure (its text stays near-black on yellow, so the ring carries the
    // panel's warning onto the game). A SOLVED ★ needs none.
    func ring(_ mark:Mark) -> NSColor? {
        switch outline(mark) {
        case .near?: return .systemTeal
        case .top?: return mark.rate != nil && mark.lessSure && !isSolved(mark) ? .systemOrange : nil
        case nil: return nil
        }
    }
    // A solved answer belongs to one set of marks. Every clear or new frame
    // replaces the marks, so it can never outlive the cards it was read from.
    var marks: [Mark] = [] { didSet {
        solved=[]
        // The cash-out tip belongs to one board: no marks or another line takes it down.
        if let tip=cashTip, marks.isEmpty || marks.contains(where:{$0.line != tip.line}) {cashTip=nil}
        needsDisplay = true
    } }
    var solved=Set<LiveCard.BookKey>() { didSet { if solved != oldValue {needsDisplay=true} } }
    func isSolved(_ mark:Mark) -> Bool {
        guard mark.reason != "Check hints", let key=mark.card.bookKey else {return false}
        return solved.contains(where:key.shows)
    }
    // The last board the ladder book confirmed, and its answer. New marks that
    // all belong to that board keep the tag while the panel checks the frame,
    // so it does not blink. One card without a name beside them is allowed for
    // 3 frames in a row. Any other published frame forgets the board.
    struct SolvedBoard {let round:Int, line:Double, cards:Set<LiveCard.BookKey>, answer:Set<LiveCard.BookKey>}
    private(set) var confirmed:SolvedBoard?
    private var unnamed=0
    private func shows(_ board:SolvedBoard) -> Bool {
        let named=marks.filter {$0.card.pid != nil}, blank=marks.count-named.count
        guard !named.isEmpty,blank<=1,marks.count<=10,marks.allSatisfy({$0.line==board.line}),
              named.allSatisfy({$0.reason != "Check hints" && $0.card.bookKey.map {board.cards.contains(where:$0.shows)}==true})
        else {return false}
        unnamed=blank==0 ? 0 : unnamed+1
        return unnamed<=3
    }
    func showSolved(_ board:SolvedBoard) {
        guard !marks.isEmpty,marks.allSatisfy({$0.line==board.line}) else {return}
        confirmed=board.cards.count==10 && board.answer.isSubset(of:board.cards) ? board : nil
        solved=board.answer
    }
    // Right after new marks, before they are drawn.
    func keepSolved(round:Int) {
        guard let board=confirmed else {return}
        if board.round==round,shows(board) {solved=board.answer} else {confirmed=nil}
    }
    func forgetSolved() {confirmed=nil;solved=[]}
    // 1.14.3: a card clicked in the panel blinks a white ring around its badge
    // three times, so the eye finds it on the game. Display only: no mark,
    // outline or badge changes, and a card not on screen shows nothing.
    private var flashing:String?
    private var flashStep=0
    private var flashTimer:Timer?
    private static func flashKey(_ card:LiveCard) -> String {(card.pid.map {String($0)} ?? card.name)+"/\(card.era)"}
    func flash(_ card:LiveCard) {
        flashTimer?.invalidate()
        flashing=Self.flashKey(card)
        flashStep=0
        needsDisplay=true
        let tick=Timer(timeInterval:0.22,repeats:true){[weak self] _ in
            Task { @MainActor in self?.flashTick() }
        }
        flashTimer=tick
        RunLoop.main.add(tick,forMode:.common)
    }
    private func flashTick() {
        guard flashing != nil else {return}
        flashStep+=1
        if flashStep>=6 {flashTimer?.invalidate();flashTimer=nil;flashing=nil}
        needsDisplay=true
    }
    // 1.14.4: the panel's cash-out tip, also on the game. The user asked for
    // it at the top, next to the line to beat. Display only: the panel decides
    // with the same rules as before (all ten cards read, cashing clearly beats
    // going on in the chosen mode), and Lens passes it on only for the frame
    // on screen. It sits over "Next payout", right of the line's number
    // (GameScreens.tipSpot, found by Lens), so it never covers a card or the
    // pick slot; without that spot, on the top edge where the hint goes.
    // quiet: "Under the need" (1.14.4), the best below the need but not by the
    // tip's 5 points: drawn the same, in the soft text colour, not amber.
    struct CashTip: Equatable {let title:String, detail:String, round:Int, line:Double; var quiet=false}
    var cashTip:CashTip? { didSet { if cashTip != oldValue {needsDisplay=true} } }
    // area: where the tip may go; cover: the next payout's label and
    // multiplier, which it hides whole. Normalized, top-left origin.
    struct TipSpot: Equatable {let area:CGRect, cover:CGRect}
    // From the last board frame with a clear spot. The header is pinned, so it
    // holds while the cards scroll.
    var tipSpot:TipSpot? { didSet { if tipSpot != oldValue && cashTip != nil {needsDisplay=true} } }
    // The panel's fired tip: warm brown, solid so the payout under it does
    // not show through, the title in its --warn amber.
    static let tipFill=NSColor(srgbRed:0x30/255.0,green:0x28/255.0,blue:0x1f/255.0,alpha:1)
    static let tipEdge=NSColor(srgbRed:0x60/255.0,green:0x4b/255.0,blue:0x32/255.0,alpha:1)
    static let tipWarn=NSColor(srgbRed:1,green:0xbf/255.0,blue:0x73/255.0,alpha:1)
    static let tipSoft=NSColor(srgbRed:0xe9/255.0,green:0xdc/255.0,blue:0xcb/255.0,alpha:1)
    static let tipDim=NSColor(srgbRed:0xb8/255.0,green:0xad/255.0,blue:0x9f/255.0,alpha:1)
    // Under the need with no tip: a grey box, so it never reads as a cash-out (whole-UI recheck).
    static let quietFill=NSColor(srgbRed:0x24/255.0,green:0x27/255.0,blue:0x2a/255.0,alpha:1)
    static let quietEdge=NSColor(srgbRed:0x4a/255.0,green:0x50/255.0,blue:0x56/255.0,alpha:1)
    // Lines are drawn centred in rect, top to bottom.
    struct TipLayout {let rect:NSRect, lines:[NSAttributedString]}
    // Over the next payout, as big as it fits (the user asked for it bigger):
    // the title up to 20 pt with the detail under it at about three quarters
    // of that; else the title alone or on two lines ("Cash out" over "$6.25"),
    // whichever fits the bigger title (alone first at the same size). First at
    // 13 pt or more, then down to 9 pt. The box always hides the whole label
    // and multiplier, is centred on them and stays inside the area.
    static func tipLayout(_ tip:CashTip,spot:TipSpot?,in bounds:NSRect) -> TipLayout? {
        func text(_ words:String,_ size:CGFloat,_ weight:NSFont.Weight,_ color:NSColor) -> NSAttributedString {
            NSAttributedString(string:words,attributes:[.font:NSFont.systemFont(ofSize:size,weight:weight),.foregroundColor:color])
        }
        func points(_ r:CGRect) -> NSRect {
            NSRect(x:r.minX*bounds.width,y:r.minY*bounds.height,width:r.width*bounds.width,height:r.height*bounds.height)
        }
        let lead=tip.quiet ? tipSoft:tipWarn, soft=tip.quiet ? tipDim:tipSoft
        if let spot,bounds.width>0,bounds.height>0 {
            let area=points(spot.area), cover=points(spot.cover).insetBy(dx:-4,dy:-3)
            func detail(_ size:CGFloat) -> CGFloat {max(9,min(size-2,(size*1.5).rounded()/2))}
            var tries:[[NSAttributedString]]=[]
            for sizes in [Array(stride(from:CGFloat(20),through:13,by:-0.5)),Array(stride(from:CGFloat(12.5),through:9,by:-0.5))] {
                for size in sizes {tries.append([text(tip.title,size,.bold,lead),text(tip.detail,detail(size),.medium,soft)])}
                // 1.14.4 (UI recheck): size by size, so "Cash out $250" on two
                // lines at 19 pt wins over one line at 13 pt.
                let cut=tip.title.lastIndex(of:" ")
                for size in sizes {
                    tries.append([text(tip.title,size,.bold,lead)])
                    if let cut {
                        let first=String(tip.title[..<cut]), second=String(tip.title[tip.title.index(after:cut)...])
                        tries.append([text(first,size,.bold,lead),text(second,size,.bold,lead)])
                    }
                }
            }
            for lines in tries {
                let width=lines.map {ceil($0.size().width)}.max() ?? 0, height=lines.map {ceil($0.size().height)}.reduce(0,+)
                let box=NSSize(width:max(width+14,cover.width),height:max(height+6,cover.height))
                guard box.width<=area.width,box.height<=area.height else {continue}
                let x=min(max(cover.midX-box.width/2,area.minX),area.maxX-box.width)
                let y=min(max(cover.midY-box.height/2,area.minY),area.maxY-box.height)
                return TipLayout(rect:NSRect(x:x,y:y,width:box.width,height:box.height).integral,lines:lines)
            }
        }
        // The top edge, one line, where the hint goes.
        for words in [tip.title+" · "+tip.detail,tip.title] {
            let title=text(words,13,.bold,lead), t=title.size()
            let rect=NSRect(x:(bounds.width-t.width-18)/2,y:4,width:ceil(t.width)+18,height:max(24,ceil(t.height)+6)).integral
            if bounds.insetBy(dx:4,dy:0).contains(rect) {return TipLayout(rect:rect,lines:[title])}
        }
        return nil
    }
    private func drawTip() {
        guard let tip=cashTip,!marks.isEmpty,marks.allSatisfy({$0.line==tip.line}),
              let layout=Self.tipLayout(tip,spot:tipSpot,in:bounds) else {return}
        let path=NSBezierPath(roundedRect:layout.rect.insetBy(dx:0.5,dy:0.5),xRadius:7,yRadius:7)
        (tip.quiet ? Self.quietFill:Self.tipFill).setFill()
        path.fill()
        (tip.quiet ? Self.quietEdge:Self.tipEdge).setStroke()
        path.lineWidth=1
        path.stroke()
        var y=layout.rect.midY-layout.lines.map {ceil($0.size().height)}.reduce(0,+)/2
        for line in layout.lines {
            let size=line.size()
            line.draw(at:NSPoint(x:(layout.rect.midX-size.width/2).rounded(),y:y))
            y+=ceil(size.height)
        }
    }
    var hint:String? { didSet {needsDisplay=true} }
    override func draw(_ dirtyRect: NSRect) {
        super.draw(dirtyRect)
        if let hint, marks.isEmpty {
            let style:[NSAttributedString.Key:Any]=[
                .foregroundColor:NSColor(srgbRed:0.75,green:1,blue:0.57,alpha:1),
                .font:NSFont.systemFont(ofSize:11,weight:.medium)]
            let size=(hint as NSString).size(withAttributes:style)
            let rect=NSRect(x:(bounds.width-size.width-18)/2,y:4,width:size.width+18,height:21).integral
            if bounds.contains(rect) {
                NSColor(srgbRed:0.057,green:0.106,blue:0.088,alpha:0.96).setFill()
                NSBezierPath(roundedRect:rect,xRadius:10,yRadius:10).fill()
                (hint as NSString).draw(at:NSPoint(x:rect.minX+9,y:rect.midY-size.height/2),withAttributes:style)
            }
        }
        for mark in marks {
            guard let (rect,layout,_)=badge(mark) else {continue}
            let outline=outline(mark), ring=self.ring(mark), line:CGFloat=ring == nil ? 0:2
            // The ring stays inside the badge, clear of the name and the hints.
            let bubble = NSBezierPath(roundedRect:rect.insetBy(dx:line/2,dy:line/2),
                                      xRadius:min(8,rect.height/2),yRadius:min(8,rect.height/2))
            // SOLVED with no room for its tag turns the whole badge green, ★ or not.
            (isSolved(mark) && layout.tag==nil ? BadgeLayout.green :
                outline == .top ? Self.starFill : outline == .near ? Self.nearFill : Self.plainFill).setFill()
            bubble.fill()
            if let ring {
                ring.setStroke()
                bubble.lineWidth=line
                bubble.stroke()
            }
            layout.draw(in:rect)
            if let flashing, flashStep%2==0, Self.flashKey(mark.card)==flashing {
                let around=rect.insetBy(dx:-4,dy:-4), radius=min(12,around.height/2)
                let ring=NSBezierPath(roundedRect:around,xRadius:radius,yRadius:radius)
                NSColor.white.setStroke()
                ring.lineWidth=3
                ring.stroke()
            }
        }
        drawTip()
    }
    // Beside the years, inside the gap from the name to the first hint row. On
    // the line of the years when the frame does not give that gap.
    func badge(_ mark:Mark) -> (rect:NSRect,layout:BadgeLayout,color:NSColor)? {
        let top = outline(mark) == .top
        // Near-black on the yellow ★ (an orange ring warns, see ring); orange
        // for few games or all/none cleared, as in the panel.
        let color = mark.rate == nil ? NSColor.lightGray : top ? BadgeLayout.dark :
            (mark.lessSure ? NSColor.systemOrange : NSColor.white)
        let space = mark.right*bounds.width - mark.left*bounds.width
        let size = min(18, max(10, mark.height * bounds.height * 1.08))
        var middle=mark.y*bounds.height, room=CGFloat.infinity
        if let top=mark.top, let bottom=mark.bottom, bottom>top {
            middle=(top+bottom)/2*bounds.height
            room=(bottom-top)*bounds.height-2
        }
        guard let layout=BadgeLayout.make(mark,space:space,size:size,color:color,room:room,solved:isSolved(mark),star:top) else {return nil}
        let rect = NSRect(x:mark.right*bounds.width-layout.width,y:(middle-layout.height/2).rounded(),
                          width:layout.width,height:layout.height)
        return bounds.contains(rect) ? (rect,layout,color) : nil
    }
}

// One accepted set of marks can expose one set of results in WebKit.
// An animated menu, a failed read or more motion before the next result
// must not restart the shield or supersede its pending acknowledgement.
struct LivePresentation {
    private(set) var generation = 0
    private(set) var exposed = false
    mutating func publish(hasMarks:Bool) {
        if hasMarks {exposed=true}
    }
    mutating func invalidate() -> Int? {
        guard exposed else {return nil}
        exposed=false
        generation+=1
        return generation
    }
    mutating func stop() {exposed=false}
}

// Opt-in local QA only. Fixed event categories, never pixels, OCR strings,
// identities or evaluations. No files. Keep I/O off the capture and main queues.
final class LiveTrace {
    static let active:LiveTrace? = CommandLine.arguments.contains("--lens-live-trace") ? LiveTrace():nil
    private let lock=NSLock()
    private let writer=DispatchQueue(label:"design.minime.chalklens.trace")
    private var remaining=180
    func note(_ tag:String) {
        lock.withLock {
            guard remaining>0 else {return}
            remaining-=1
            let line="Lens \(DispatchTime.now().uptimeNanoseconds/1_000_000)ms \(tag)\n"
            writer.async {try? FileHandle.standardError.write(contentsOf:Data(line.utf8))}
        }
    }
}

// The stream supplies pixels from one application window, with no audio.
private final class Frames: NSObject, SCStreamOutput, SCStreamDelegate {
    let queue = DispatchQueue(label:"design.minime.chalklens.video",qos:.userInitiated)
    private var previous = [UInt8]()
    private var previousSize = CGSize.zero
    // A pixel buffer proves stream activity only. Never infer that the
    // upstream board is current, or renew from a timer or an idle status.
    static let maxGap:Duration = .seconds(15)
    private var previousPixel:ContinuousClock.Instant?
    private let received:(ContinuousClock.Instant)->Void

    // Compare against the last frame submitted for OCR, not the frame just
    // before this one. On this dark board, text and digits are bright. Ignore
    // dark pulses and tiny surface noise but catch even a single changed digit.
    private static let width=216, height=360
    // The fixed button bar (SUBMIT, CASH OUT) has a looping shine and holds no
    // card, line or hint. Any change of the board itself also shows above it.
    // The shine fills rows 327..<352 in the recordings. The margin allows for a
    // layout that sits up to 6 rows higher or lower.
    static let buttons=320..<360
    // Suppress redraw only in one OCR-confirmed top-right clock. The
    // previously masked corner also contained instructions and prices.
    // The clock stays put between frames, so keep it until the next reading.
    private var clock:CGRect?
    func setClock(_ boxes:[[String:Any]],token:Int) {
        let timer=Reader.clock(in:boxes).map { match in
            let box=match.rect
            return CGRect(x:box.minX*CGFloat(Self.width),y:box.minY*CGFloat(Self.height),
                          width:box.width*CGFloat(Self.width),height:box.height*CGFloat(Self.height))
                .insetBy(dx:-2,dy:-2)
        }
        lock.withLock {if token==serial {clock=timer}}
    }
    private static func sameBoard(_ pixels:[UInt8], _ reference:[UInt8],clock:CGRect?) -> Bool {
        guard pixels.count == reference.count else {return false}
        if pixels == reference {return true}
        var differences=0
        for i in pixels.indices where !buttons.contains(i/width) {
            let a=pixels[i], b=reference[i]
            if max(a,b)>=90 && abs(Int(a)-Int(b))>=16 {
                if let clock,clock.contains(CGPoint(x:i%width,y:i/width)) {continue}
                differences+=1
                if differences>=3 {return false}
            }
        }
        return true
    }
    // A newer frame can reach the stream queue while the main thread is
    // scoring the previous one. Invalidate its token before copying pixels.
    private let lock=NSLock()
    #if STABILITY_CHECK
    private var buffers=0
    var observed:Int {lock.withLock { buffers }}
    #endif
    private var serial=0
    var stamp: Int { lock.withLock { serial } }
    private let invalidate:(ContinuousClock.Instant)->Void
    private func advance() -> Int {
        let token=lock.withLock { serial+=1;return serial }
        invalidate(.now)
        return token
    }
    private let deliver: (CGImage?, Int) -> Void
    private let ended: (Error) -> Void

    init(received:@escaping (ContinuousClock.Instant)->Void,
         invalidate:@escaping (ContinuousClock.Instant)->Void,
         deliver:@escaping (CGImage?, Int) -> Void, ended:@escaping (Error) -> Void) {
        self.received=received
        self.invalidate=invalidate
        self.deliver=deliver
        self.ended=ended
    }

    func stream(_ stream:SCStream, didStopWithError error:Error) { ended(error) }

    func stream(_ stream:SCStream, didOutputSampleBuffer buffer:CMSampleBuffer, of type:SCStreamOutputType) {
        guard type == .screen, buffer.isValid,
              let frames=CMSampleBufferGetSampleAttachmentsArray(buffer,createIfNecessary:false) as? [[SCStreamFrameInfo:Any]],
              let raw=frames.first?[.status] as? Int, let status=SCFrameStatus(rawValue:raw) else {return}
        if status == .idle {return}
        // A stationary board may only send a .started frame followed by idle.
        guard status == .complete || status == .started, let pixels=buffer.imageBuffer else {
            previous=[]; deliver(nil,advance()); return
        }
        var image: CGImage?
        guard VTCreateCGImageFromCVPixelBuffer(pixels,options:nil,imageOut:&image)==noErr, let image else {
            previous=[]; deliver(nil,advance()); return
        }
        acceptImage(image)
    }

    // Window creation or a transition can produce placeholder surfaces.
    // These are below Vision's minimum size and supply no freshness.
    static func usable(_ image:CGImage) -> Bool {image.width>2 && image.height>2}
    func acceptImage(_ image:CGImage) {
        guard Self.usable(image) else {previous=[];deliver(nil,advance());return}
        let w=Self.width,h=Self.height
        var thumb=[UInt8](repeating:0,count:w*h)
        thumb.withUnsafeMutableBytes { bytes in
            let ctx=CGContext(data:bytes.baseAddress,width:w,height:h,bitsPerComponent:8,bytesPerRow:w,
                              space:CGColorSpaceCreateDeviceGray(),bitmapInfo:0)
            ctx?.interpolationQuality = .low
            ctx?.draw(image,in:CGRect(x:0,y:0,width:w,height:h))

        }
        let size=CGSize(width:image.width,height:image.height)
        #if STABILITY_CHECK
        lock.withLock {buffers+=1}
        #endif
        let now=ContinuousClock.now
        if let previousPixel, now-previousPixel >= Self.maxGap {previous=[]}
        previousPixel=now
        received(now)
        let timer=lock.withLock {clock}
        if size==previousSize && Self.sameBoard(thumb,previous,clock:timer) {
            if let trace=LiveTrace.active,timer != nil,!Self.sameBoard(thumb,previous,clock:nil) {
                trace.note("clock-only suppressed token=\(stamp)")
            }
            return
        }
        let token=advance()
        if let trace=LiveTrace.active {
            let reason=previous.isEmpty ? "start/gap" : (size==previousSize ? "pixels":"resize")
            var bands=[0,0,0,0]
            if previous.count==thumb.count {
                for k in thumb.indices {
                    guard max(thumb[k],previous[k])>=90,abs(Int(thumb[k])-Int(previous[k]))>=16 else {continue}
                    let y=k/w
                    bands[y<65 ? (k%w>=147 ? 0:1):(y<180 ? 2:3)]+=1
                }
            }
            trace.note("change token=\(token) reason=\(reason) clockMask=\(timer != nil) pixelCounts=\(bands)")
        }
        // A captured CGImage may still reference a reusable stream surface.
        // Detach changed frames before passing them to the slower Vision queue.
        guard let context=CGContext(data:nil,width:image.width,height:image.height,
                                    bitsPerComponent:8,bytesPerRow:0,space:CGColorSpaceCreateDeviceRGB(),
                                    bitmapInfo:CGImageAlphaInfo.premultipliedLast.rawValue) else {
            previous=[]; deliver(nil,advance()); return
        }
        context.draw(image,in:CGRect(x:0,y:0,width:image.width,height:image.height))
        guard let copy=context.makeImage() else {previous=[];deliver(nil,advance());return}
        previous=thumb
        previousSize=size
        deliver(copy,token)
    }
}

@MainActor
final class Overlay {
    typealias Read = ([[String:Any]]) async throws -> [Mark]
    let panel = NSPanel(contentRect:.zero,styleMask:[.borderless,.nonactivatingPanel],
                        backing:.buffered,defer:false)
    private let view=BadgeView()
    private var stream: SCStream?
    private var frames: Frames?
    #if STABILITY_CHECK
    var frameCounts:(Int,Int) {(frames?.observed ?? 0,frames?.stamp ?? 0)}
    var lastImage:ContinuousClock.Instant? {lastPixel}
    func injectPlaceholder() {
        guard let frames else {return}
        frames.queue.async {
            let ctx=CGContext(data:nil,width:2,height:2,bitsPerComponent:8,bytesPerRow:0,
                space:CGColorSpaceCreateDeviceRGB(),bitmapInfo:CGImageAlphaInfo.premultipliedLast.rawValue)!
            frames.acceptImage(ctx.makeImage()!)
        }
    }
    func suspendDelivery(_ suspend:Bool) throws {
        guard let stream, let frames else {throw CocoaError(.fileNoSuchFile)}
        if suspend {try stream.removeStreamOutput(frames,type:.screen)}
        else {try stream.addStreamOutput(frames,type:.screen,sampleHandlerQueue:frames.queue)}
    }
    #endif
    private var lastPixel:ContinuousClock.Instant?
    private var waitingForCards=false
    private var timer: Timer?
    private var watcher: Task<Void,Never>?
    private var activity: NSObjectProtocol?
    private var initialRead: Task<Void,Never>?
    private var snapshot: (() async throws -> CGImage)?
    private var timeout: Task<Void,Never>?
    private var connection=UUID()
    private var revision=0
    private var submitted=0
    private var worker: Task<Void,Never>?
    private var clockRecovery: Task<Void,Never>?
    private var latest: CGImage?
    private var stopped=false
    private var board=LiveBoard()
    #if STREAM_CHECK
    private(set) var diagnostic="waiting" {
        didSet {Check.note(diagnostic)}
    }
    #endif
    // Publish only frames that survived the revision/connection checks.
    var accepted: (([Mark], [[String:Any]]) -> Void)?
    // A result screen read from a frame that a newer one replaced while Vision
    // read it (1.14.4). The WINNER card, ROUND N CLEARED and the end screens
    // animate, so every read of them was superseded and dropped: 0 WINNER cards
    // and 41 of 254 Game Overs read on Dec 19. Their text still tells the run
    // list and the ladder book what happened. Never a board, badges or a status:
    // Lens keeps only the result screens (GameScreens.result) and drops the rest.
    var glimpsed: (([[String:Any]]) -> Void)?
    // A frame LiveBoard held because it read another line (1.14.5): its text
    // goes to Runs, the End screens log and, on a result screen, the book, but
    // never to the panel, so the cards read on this board stay current.
    var held: (([[String:Any]]) -> Void)?
    var invalidated:(()->Void)?
    var interrupted:(()->Void)?
    #if STABILITY_CHECK
    private(set) var detected:ContinuousClock.Instant?
    private(set) var clearedAt:ContinuousClock.Instant?
    var badgeCount:Int {view.marks.count}
    #endif
    private let report: (String,Bool) -> Void
    private let analyze: Read
    private let isForeground: (pid_t) -> Bool
    private let exit: (String?) -> Void
    private var isPickedWindow=false
    private var targetID:CGWindowID?
    private var owner:pid_t?
    private var demo: NSWindow?
    typealias PreviewPage = (image:NSImage, boxes:[[String:Any]])
    private var pages=[PreviewPage]()
    private var page=0
    private let sample=NSImageView()
    private let pageLabel=NSTextField(labelWithString:"")
    private var pageButtons=[NSButton]()
    private var item: NSStatusItem?

    init(isForeground:@escaping (pid_t) -> Bool = { NSWorkspace.shared.frontmostApplication?.processIdentifier == $0 },
         status:@escaping (String,Bool) -> Void = {_,_ in},
         analyze:@escaping Read, exit:@escaping (String?) -> Void) {
        self.report=status
        self.isForeground=isForeground
        self.analyze=analyze
        self.exit=exit
        panel.contentView=view
        panel.level = .floating
        panel.isOpaque=false
        panel.backgroundColor = .clear
        panel.hasShadow=false
        panel.ignoresMouseEvents=true
        panel.hidesOnDeactivate=false
        panel.collectionBehavior=[.canJoinAllSpaces,.fullScreenAuxiliary,.ignoresCycle]
        panel.isReleasedWhenClosed=false
        let item=NSStatusBar.system.statusItem(withLength:NSStatusItem.variableLength)
        item.button?.title="◼ Lens"
        item.button?.toolTip="Click to stop historical rates"
        item.button?.target=self
        item.button?.action = #selector(done)
        self.item=item
    }
    @objc private func done() { exit(nil) }

    // Re-discover the window only while disconnected. While attached the
    // position timer consults just that window's ID.
    func follow(_ locate:@escaping () async throws -> SCWindow?) {
        guard watcher==nil && !stopped else {return}
        waiting()
        watcher=Task { [weak self] in
            var failures=0
            while !Task.isCancelled {
                guard let self,!self.stopped else {return}
                if self.stream == nil {
                    do {
                        self.watch("Window search timed out. Try again or select a window manually.")
                        let window=try await locate()
                        self.clearTimeout()
                        guard !self.stopped && !Task.isCancelled else {return}
                        if let window, ChalkboardWindow.visibleFrame(id:window.windowID,
                            owner:window.owningApplication?.processID) != nil {try await self.start(window)}
                        failures=0
                    } catch {
                        guard !self.stopped && !Task.isCancelled else {return}
                        if self.handleStop(error) {return}
                        self.disconnect()
                        failures+=1
                        if failures>=4 {
                            self.exit("Could not connect to Chalkboard. Reopen the app and try again.")
                            return
                        }
                    }
                }
                try? await Task.sleep(nanoseconds:1_000_000_000)
            }
        }
    }

    private func waiting() {
        report("Waiting for a visible Chalkboard window.",false)
        item?.button?.title="◼ Lens · Waiting"
        item?.button?.toolTip="Open Chalkboard to connect. Click to stop waiting."
    }

    private func handleStop(_ error:Error) -> Bool {
        // macOS Stop Sharing and permission revocation must end the session.
        let code=(error as? SCStreamError)?.code
        if code == .userStopped {
            exit(nil)
            return true
        }
        if error is ChalkboardWindow.AccessError || code == .userDeclined {
            exit(ChalkboardWindow.accessMessage)
            return true
        }
        return false
    }

    private func endActivity() {
        if let activity {ProcessInfo.processInfo.endActivity(activity)}
        activity=nil
    }

    // Pending operations have separate deadlines. A healthy stream can
    // deliver unchanged pixels without scheduling another OCR operation.
    private func watch(_ reason:String, seconds:Int=15) {
        timeout?.cancel()
        timeout=Task { [weak self] in
            try? await Task.sleep(for:.seconds(seconds))
            guard !Task.isCancelled, let self, !self.stopped else {return}
            self.exit(reason)
        }
    }

    private func clearTimeout() {
        timeout?.cancel()
        timeout=nil
    }

    private func disconnect() {
        clearTimeout()
        if isPickedWindow {
            exit("Chalkboard sharing ended. Show the overlay again to reconnect.")
            return
        }
        endActivity()
        connection=UUID()
        initialRead?.cancel()
        initialRead=nil
        snapshot=nil
        timer?.invalidate()
        timer=nil
        lastPixel=nil
        targetID=nil
        owner=nil
        if let stream {Task {try? await stream.stopCapture()}}
        stream=nil
        frames=nil
        board=LiveBoard()
        invalidated?()
        changed(nil)
        interrupted?()
        accepted?([],[])
        waiting()
    }

    @available(macOS 15.2, *)
    func followSelected(_ choice: ChalkboardPicker.Selection) async {
        guard !stopped, watcher == nil, stream == nil else {return}
        isPickedWindow=true
        do {
            try await start(choice.filter, id:choice.id, pid:choice.pid)
        } catch {
            if !stopped && !handleStop(error) {exit("Could not start the shared window. " + error.localizedDescription)}
        }
    }

    private func start(_ window:SCWindow) async throws {
        try await start(SCContentFilter(desktopIndependentWindow:window), id:window.windowID,
                        pid:window.owningApplication?.processID)
    }

    private func start(_ filter:SCContentFilter, id:CGWindowID, pid:pid_t?) async throws {
        guard let source=ChalkboardWindow.visibleFrame(id:id,owner:pid) else {disconnect();return}
        let current=UUID()
        connection=current
        targetID=id
        owner=source.pid
        watch("Chalkboard sent no readable frames. Bring it to the front and reconnect.")
        report("Found Chalkboard. Waiting for the first frame…",false)
        item?.button?.title="◼ Lens · Connecting"
        item?.button?.toolTip="Click to stop historical rates"
        let cfg=SCStreamConfiguration()
        let scale=min(3,max(2,CGFloat(filter.pointPixelScale)))
        cfg.width=max(3,Int(source.frame.width*scale))
        cfg.height=max(3,Int(source.frame.height*scale))
        cfg.preservesAspectRatio=false
        cfg.scalesToFit=true
        cfg.showsCursor=false
        cfg.ignoreShadowsSingleWindow=true
        cfg.ignoreGlobalClipSingleWindow=true
        cfg.capturesAudio=false
        cfg.pixelFormat=kCVPixelFormatType_32BGRA
        cfg.minimumFrameInterval=CMTime(value:1,timescale:24)
        cfg.queueDepth=4
        submitted=0
        waitingForCards=false
        let sink=Frames(received:{ [weak self] instant in
            DispatchQueue.main.async {
                guard let self,!self.stopped,self.connection==current else {return}
                self.expireIfSilent(at:instant)
                self.lastPixel=instant
            }
        },invalidate:{ [weak self] instant in
            // Enqueue before copying a full-resolution image. Never wait
            // for debounce, Vision, scoring, or a change of status text.
            DispatchQueue.main.async {
                guard let self,!self.stopped,self.connection==current else {return}
                self.revision+=1
                self.latest=nil
                self.view.marks=[]
                self.view.hint=nil
                if self.panel.isVisible {self.panel.orderOut(nil)}
                self.invalidated?()
                #if STABILITY_CHECK
                self.detected=instant
                self.clearedAt = .now
                #endif
            }
        },deliver:{ [weak self] image,token in
            DispatchQueue.main.async {
                guard let self,!self.stopped,self.connection==current,self.frames?.stamp==token else {return}
                self.submitted=token
                self.changed(image)
            }
        },ended:{ [weak self] error in
            Task { @MainActor in
                guard let self,!self.stopped,self.connection==current else {return}
                if !self.handleStop(error) {self.disconnect()}
            }
        })
        self.frames=sink
        let stream=SCStream(filter:filter,configuration:cfg,delegate:sink)
        self.stream=stream
        try stream.addStreamOutput(sink,type:.screen,sampleHandlerQueue:sink.queue)
        try await stream.startCapture()
        guard !stopped,connection==current else {try? await stream.stopCapture();return}
        // Lens has no visible key window while the target is in front.
        // Keep the OCR loop responsive without preventing Mac sleep.
        activity=ProcessInfo.processInfo.beginActivity(options:.userInitiatedAllowingIdleSystemSleep,
                                                       reason:"Show player estimates while Chalkboard is visible")
        track()
        guard !stopped,connection==current else {return}
        // Some windows are already idle when the stream starts. Seed just
        // that window once, and discard the result if newer pixels arrived.
        snapshot={try await SCScreenshotManager.captureImage(contentFilter:filter,configuration:cfg)}
        guard current==connection,worker==nil,view.marks.isEmpty else {return}
        readIfIdle(after:650_000_000)
    }

    private func readIfIdle(after delay:UInt64) {
        guard let snapshot else {return}
        initialRead?.cancel()
        let first=revision,current=connection,token=submitted
        initialRead=Task { [weak self] in
            try? await Task.sleep(nanoseconds:delay)
            guard let self,!Task.isCancelled,current==self.connection,self.revision==first else {return}
            let seed=try? await snapshot()
            guard !Task.isCancelled,current==self.connection,self.revision==first,
                  self.frames?.stamp==token,let seed else {return}
            guard Frames.usable(seed) else {self.changed(nil);return}
            self.lastPixel = .now
            self.changed(seed)
        }
    }

    // The bundled samples have known labels. Live frames always use Vision.
    func preview(_ images:[PreviewPage]) {
        guard let image=images.first?.image else {return}
        pages=images
        let size=NSSize(width:380,height:380*image.size.height/image.size.width)
        let bounds=NSRect(x:0,y:0,width:size.width,height:size.height+44)
        let win=NSWindow(contentRect:bounds,styleMask:[.titled,.closable],
                         backing:.buffered,defer:false)
        win.appearance=NSAppearance(named:.darkAqua)
        win.isReleasedWhenClosed=false
        let host=NSView(frame:bounds)
        sample.frame=NSRect(origin:NSPoint(x:0,y:44),size:size)
        sample.imageScaling = .scaleAxesIndependently
        host.addSubview(sample)
        panel.contentView=nil
        view.frame=sample.frame
        host.addSubview(view)
        pageLabel.frame=NSRect(x:115,y:13,width:150,height:18)
        pageLabel.alignment = .center
        pageLabel.textColor = .secondaryLabelColor
        host.addSubview(pageLabel)
        for step in [-1,1] {
            let button=NSButton(title:step<0 ? "Previous" : "Next",target:self,action:#selector(turnPage(_:)))
            button.frame=NSRect(x:step<0 ? 10 : size.width-110,y:6,width:100,height:32)
            button.tag=step
            button.keyEquivalent=step<0 ? "\u{f702}" : "\u{f703}"
            button.keyEquivalentModifierMask=[]
            host.addSubview(button)
            pageButtons.append(button)
        }
        win.contentView=host
        win.center()
        win.makeKeyAndOrderFront(nil)
        demo=win
        track()
        showPage(0)
    }

    func bringPreviewForward() {demo?.makeKeyAndOrderFront(nil)}

    @objc private func turnPage(_ button:NSButton) {showPage(page+button.tag)}

    private func showPage(_ index:Int) {
        guard !stopped, pages.indices.contains(index) else {return}
        page=index
        let image=pages[index].image
        demo?.title="Chalk Lens · Reading sample…"
        sample.image=image
        pageLabel.stringValue="Sample \(index+1) of \(pages.count)"
        for button in pageButtons {button.isEnabled=pages.indices.contains(index+button.tag)}
        changed(image.cgImage(forProposedRect:nil,context:nil,hints:nil))
    }

    private func track() {
        let tick=Timer(timeInterval:0.10,repeats:true){[weak self] _ in
            Task { @MainActor in self?.position() }
        }
        timer=tick
        RunLoop.main.add(tick,forMode:.common)
        position()
    }

    // Check on the position timer, before publication, and when a buffer
    // arrives after a gap (including wake). Never carry the old batch into
    // a resumed stream, even if the pixels are identical.
    private func expireIfSilent(at now:ContinuousClock.Instant = .now) {
        guard let lastPixel, now-lastPixel >= Frames.maxGap else {return}
        self.lastPixel=nil
        revision+=1
        latest=nil
        board=LiveBoard()
        view.marks=[]
        view.hint=nil
        panel.orderOut(nil)
        invalidated?()
        interrupted?()
        accepted?([],[])
        waitingForCards=false
        report("Stream stale · no image for 15s · reset or rescan",false)
        item?.button?.title="◼ Lens · Stale"
    }

    private func position() {
        guard !stopped else {return}
        let frame:NSRect
        if let demo {
            guard demo.isVisible else {exit(nil); return}
            return
        } else {
            guard let id=targetID else {return}
            expireIfSilent()
            // Check source loss even while newer frames queue or a different
            // app has focus. Covering the window alone leaves it connected.
            guard let source=ChalkboardWindow.visibleFrame(id:id,owner:owner) else {disconnect();return}
            if submitted != frames?.stamp || !isForeground(source.pid) {
                if panel.isVisible {panel.orderOut(nil)}
                return
            }
            frame=source.frame
        }
        guard !view.marks.isEmpty || view.hint != nil else {if panel.isVisible {panel.orderOut(nil)};return}
        if frame != panel.frame {panel.setFrame(frame,display:true)}
        if !panel.isVisible {
            view.displayIfNeeded()
            panel.orderFrontRegardless()
        }
    }

    private func changed(_ image:CGImage?) {
        guard !stopped else {return}
        revision+=1
        latest=image
        #if STREAM_CHECK
        diagnostic="frame \(revision) · \(image?.width ?? 0) px"
        #endif
        // Hide the badges immediately. Idle status lives in the controls.
        view.marks=[]
        view.hint=nil
        if panel.isVisible {panel.orderOut(nil)}
        if demo == nil && targetID != nil {
            if image == nil {
                waitingForCards=false
                item?.button?.title="◼ Lens · Paused"
                report("Waiting for a readable frame from Chalkboard.",false)
            } else if !waitingForCards {
                waitingForCards=true
                item?.button?.title="◼ Lens · Connected"
                report("Connected · Waiting for cards",false)
            }
        }
        if image == nil, targetID != nil {
            board=LiveBoard()
            interrupted?()
            accepted?([],[])
        }
        if image == nil, targetID != nil, timeout == nil {
            watch("Chalkboard stopped sending readable frames. Bring it to the front and reconnect.")
        }
        if worker != nil || image == nil {return}
        worker=Task { [weak self] in
            guard let self else {return}
            defer {self.worker=nil}
            while !self.stopped, self.latest != nil {
                // Sample the newest frame after the delay. Restarting a
                // debounce on every update starved Vision on animated screens.
                try? await Task.sleep(nanoseconds:75_000_000)
                if self.demo == nil && Reader.preparing && !self.stopped {
                    self.watch("Text recognition did not start. Use Open board for manual entry.",seconds:180)
                    self.showHint("Starting text recognition…")
                    self.position()
                    let original=self.connection
                    await Reader.waitForWarmup()
                    guard !self.stopped else {return}
                    guard self.connection==original else {continue}
                    self.clearTimeout()
                    if self.latest==nil {
                        self.watch("No readable frame. Bring Chalkboard to the front and reconnect.")
                    }
                }
                guard !self.stopped, let frame=self.latest else {continue}
                let key=self.revision, link=self.connection, token=self.submitted
                self.latest=nil
                do {
                    #if STREAM_CHECK
                    self.diagnostic="reading frame \(key)"
                    #endif
                    self.watch("Reading the cards timed out. Try again or open a screenshot in Open board.")
                    let boxes:[[String:Any]]
                    if self.demo != nil {
                        boxes=self.pages[self.page].boxes
                    } else {
                        boxes=try await Reader.read(frame)
                    }
                    #if STREAM_CHECK
                    self.diagnostic="read \(boxes.count) boxes on frame \(key)"
                    #endif
                    guard !self.stopped,link==self.connection else {continue}
                    // Superseded: only a result screen's text goes on (see glimpsed).
                    let glimpse={ [weak self] in
                        guard let self,self.demo == nil,!self.stopped,link==self.connection,self.targetID != nil else {return}
                        self.glimpsed?(boxes)
                    }
                    self.demo?.title="Chalk Lens · Calculating…"
                    if let frames=self.frames {
                        guard token==frames.stamp, key==self.revision else {glimpse();continue}
                        // Do not wait for the scoring model or on-demand lookup.
                        // Clock-only ticks can otherwise cancel that very lookup.
                        frames.setClock(boxes,token:token)
                    }
                    var marks=try await self.analyze(boxes)
                    let acceptedBoxes:[[String:Any]]
                    // A static board may never send a second frame. Re-read
                    // the SAME pixels once at a larger scale if Vision missed
                    // the line or hints. No new capture or permission request.
                    if self.demo == nil, marks.isEmpty, key==self.revision,
                       Reader.hint(for:boxes)=="Show names, years and all hints",
                       let enlarged=await Reader.magnifiedRead(frame),key==self.revision,
                       !self.stopped, link==self.connection {
                        acceptedBoxes=Reader.retryEvidence(boxes,enlarged)
                        self.frames?.setClock(acceptedBoxes,token:token)
                        marks=try await self.analyze(enlarged)
                    } else {acceptedBoxes=boxes}
                    guard !self.stopped,link==self.connection else {continue}
                    self.clearTimeout()
                    if self.latest == nil && key != self.revision && self.targetID != nil && self.view.hint == nil {
                        self.watch("Chalkboard stopped sending readable frames. Bring it to the front and reconnect.")
                    }
                    // No overlay or message from superseded recognition.
                    guard key==self.revision else {glimpse();continue}
                    guard self.frames == nil || self.frames?.stamp == token else {glimpse();continue}
                    self.expireIfSilent()
                    guard key==self.revision else {continue}
                    if self.demo == nil {
                        // The window can move while Vision or scoring runs.
                        guard let id=self.targetID,ChalkboardWindow.visibleFrame(id:id,owner:self.owner) != nil
                            else {self.disconnect();continue}
                        marks=self.board.accept(marks,boxes:acceptedBoxes)
                        if self.board.held {
                            // No badges on a held frame, as on a misread line before.
                            self.view.hint=nil
                            self.view.marks=[]
                            self.showHint(self.board.warning ?? LiveBoard.misread)
                            self.held?(acceptedBoxes)
                            continue
                        }
                        if !marks.isEmpty,Reader.clock(in:acceptedBoxes)==nil,
                           let frames=self.frames,self.clockRecovery==nil {
                            // Only a confirmed board can request the small fallback.
                            // Do not delay showing it or queue multiple crop reads.
                            self.clockRecovery=Task { [weak self,weak frames] in
                                defer {self?.clockRecovery=nil}
                                guard let evidence=await Reader.isolatedClock(frame,whole:acceptedBoxes),
                                      let self,!self.stopped,self.connection==link,self.revision==key,
                                      let frames,frames.stamp==token else {return}
                                frames.setClock(evidence,token:token)
                                LiveTrace.active?.note("isolated clock token=\(token)")
                            }
                        }
                    }
                    self.view.hint=nil
                    self.view.best=self.demo == nil ? self.board.best : Mark.best(marks.compactMap(\.rank))
                    self.view.marks=marks
                    if self.demo == nil {
                        if self.board.warning?.hasPrefix("Extra card")==true {
                            self.accepted?([],[])
                        } else {
                            self.accepted?(marks,acceptedBoxes)
                        }
                        let count=marks.compactMap { $0.rate }.count
                        if marks.isEmpty {
                            let hint=Reader.hint(for:acceptedBoxes)
                            // Ordinary idle frames share one quiet state. Keep result
                            // receipts and warnings available in the controls.
                            self.showHint(self.board.warning ?? (hint.hasPrefix("Results") ? hint : "Waiting for cards"))
                        } else {
                            self.waitingForCards=false
                            let line = String(format:"%g",marks[0].line)
                            let state=count==0 ? "Connected · Check the cards below" :
                                "Connected · " + String(count) + (count==1 ? " rate" : " rates") + " over " + line
                            self.report(self.board.warning.map{"Connected · " + $0} ?? state,count>0)
                            self.item?.button?.title = count > 0 ? "◼ Lens · >" + line : "◼ Lens · Connected"
                            self.panel.title = "Chalk Lens · " + state
                        }
                    }
                    self.demo?.title=marks.isEmpty ? "Chalk Lens · No complete sample cards" : "Chalk Lens · Sample"
                    self.item?.button?.toolTip=marks.isEmpty ? "No complete cards and line visible. Click to stop." : "Click to stop historical rates"
                    self.position()
                } catch {
                    if key==self.revision && !self.stopped {
                        self.exit("Could not read the image. " + error.localizedDescription)
                    }
                }
            }
        }
    }
    private func showHint(_ hint:String) {
        // A source with no marks should never acquire a floating window
        // just because OCR completed. Keep status in Lens itself.
        view.hint=nil
        if panel.isVisible {panel.orderOut(nil)}
        #if STREAM_CHECK
        diagnostic=hint
        #endif
        let state="Connected · " + hint
        report(state,false)
        item?.button?.title="◼ Lens · Connected"
        panel.title="Chalk Lens · " + state
    }

    func emphasizeHistory(_ on:Bool) {view.emphasize=on}

    // Only for the marks on screen now, all on this line.
    func showSolved(_ answer:[LiveCard],of board:[LiveCard],round:Int,line:Double) {
        guard !stopped else {return}
        view.showSolved(.init(round:round,line:line,cards:Set(board.compactMap(\.bookKey)),
                              answer:Set(answer.compactMap(\.bookKey))))
    }
    func keepSolved(round:Int) {if !stopped {view.keepSolved(round:round)}}
    func forgetSolved() {view.forgetSolved()}
    func flash(_ card:LiveCard) {if !stopped {view.flash(card)}}
    func cashTip(_ tip:BadgeView.CashTip?) {view.cashTip=stopped ? nil:tip}
    // Lens finds the spot on each accepted board (GameScreens.tipSpot); a frame
    // without one keeps the last, since the header is pinned.
    func placeTip(_ spot:BadgeView.TipSpot?) {if let spot,!stopped {view.tipSpot=spot}}

    func resetBoard() {
        board=LiveBoard()
        // Invalidate any in-flight read along with the old badges.
        revision+=1
        latest=nil
        view.marks=[]
        view.forgetSolved()
        view.cashTip=nil
        showHint("Scroll to read the board")
        position()
        readIfIdle(after:100_000_000)
    }

    func stop() {
        guard !stopped else {return}
        stopped=true
        clearTimeout()
        endActivity()
        initialRead?.cancel()
        initialRead=nil
        snapshot=nil
        watcher?.cancel()
        watcher=nil
        connection=UUID()
        revision+=1
        latest=nil
        view.marks=[]
        view.hint=nil
        timer?.invalidate()
        worker?.cancel()
        if let stream {Task {try? await stream.stopCapture()}}
        stream=nil;frames=nil
        if let item {NSStatusBar.system.removeStatusItem(item)}
        item=nil
        demo?.close()
        panel.orderOut(nil)
    }
}
