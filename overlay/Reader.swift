import Vision
import ImageIO

enum Reader {
    enum Round: Equatable {
        case missing, ambiguous, known(Int)
    }

    // Recovery runs Vision twice on the same pixels. Do not join those
    // reads into one sentence, or discard a contradiction from the first.
    static func retryEvidence(_ first:[[String:Any]],_ retry:[[String:Any]]) -> [[String:Any]] {
        let prior=round(in:first),current=round(in:retry)
        var evidence=retry
        if prior == .ambiguous || (prior != .missing && prior != current) {
            evidence.append(["t":"Round ?"])
        }
        evidence.append(["priorTerms":terms(in:first)])
        return evidence
    }

    static func round(in boxes:[[String:Any]]) -> Round {
        let text=boxes.compactMap { $0["t"] as? String }.joined(separator:" ").lowercased()
        let matches=text.matches(of:#/\bround\s*([1-8])\b(?![.,]\d)/#)
        let labels=text.matches(of:#/\bround(?=\b|\d)/#)
        guard !labels.isEmpty else {return .missing}
        let numbers=Set(matches.compactMap {Int($0.1)})
        guard matches.count==labels.count,numbers.count==1,let n=numbers.first else {return .ambiguous}
        return .known(n)
    }

    // The round and line stay pinned while the board scrolls. Only the
    // "PICK 1 PLAYER" heading above the first row scrolls away with it, so it
    // is the one proof that a frame starts at the top of the board.
    static func top(in boxes:[[String:Any]]) -> Bool {
        boxes.contains {
            ($0["t"] as? String ?? "").trimmingCharacters(in:.whitespacesAndNewlines).lowercased()
                .wholeMatch(of:#/pick\s+(?:1|2|one|two)\s+players?/#) != nil
        }
    }

    private static func bounds(_ box:[String:Any]) -> CGRect? {
        guard let x=box["x"] as? CGFloat, let y=box["y"] as? CGFloat,
              let w=box["w"] as? CGFloat, let h=box["h"] as? CGFloat,
              x>=0, y>=0, w>0, h>0, x+w<=1, y+h<=1 else {return nil}
        return CGRect(x:x,y:y,width:w,height:h)
    }

    // Vision may return a single M:SS or MM:SS box, or split at the colon.
    // The mask and pick parser must agree on exactly which boxes are a timer.
    static func clock(in boxes:[[String:Any]]) -> (rect:CGRect, indices:Range<Int>)? {
        var match:(rect:CGRect, indices:Range<Int>)?
        let text=boxes.map { ($0["t"] as? String ?? "").trimmingCharacters(in:.whitespacesAndNewlines) }
        for i in boxes.indices {
            guard text[i].wholeMatch(of:#/[0-9]{1,2}(?:\s*:\s*(?:[0-5][0-9])?)?/#) != nil,
                  var rect=bounds(boxes[i]),rect.minX>=0.68,rect.maxY<=0.18 else {continue}
            var token=text[i]
            for j in i..<min(i+3,boxes.count) {
                if j>i {
                    guard let next=bounds(boxes[j]), next.minX>=rect.maxX-0.002,
                          next.minX-rect.maxX<=rect.height*0.55,
                          abs(next.midY-rect.midY)<=rect.height*0.30 else {break}
                    rect=rect.union(next)
                    token+=" "+text[j]
                }
                guard rect.width<=0.22,rect.height<=0.09,rect.maxY<=0.18 else {break}
                if token.wholeMatch(of:#/[0-9]{1,2}\s*:\s*[0-5][0-9]/#) != nil {
                    guard match==nil else {return nil}
                    match=(rect,i..<(j+1))
                    break
                }
            }
        }
        guard let match else {return nil}
        // Two samples of antialiasing margin, as in build 21. Never cover
        // a second OCR field, even at the edge of the clock.
        let padded=match.rect.insetBy(dx:-2.0/216,dy:-2.0/360)
        for i in boxes.indices where !match.indices.contains(i) {
            if let other=bounds(boxes[i]),padded.intersects(other) {return nil}
        }
        return match
    }

    // A small red countdown may be absent from full-board OCR. Try the
    // same pixels once, cropped and enlarged. This cannot supply terms,
    // identity, scores or Runs evidence. Keep the same overlap guards.
    static func clockRegion(width:Int,height:Int) -> CGRect {
        let x=ceil(CGFloat(width)*0.68)
        return CGRect(x:x,y:0,width:CGFloat(width)-x,height:floor(CGFloat(height)*0.18))
    }
    static func clockEvidence(_ whole:[[String:Any]], crop:[[String:Any]],
                              width:Int,height:Int) -> [[String:Any]]? {
        guard width>0,height>0,!crop.isEmpty,crop.count<=3,clock(in:whole)==nil else {return nil}
        let rect=clockRegion(width:width,height:height)
        var evidence=whole
        for entry in crop {
            guard let r=bounds(entry),let text=entry["t"] as? String else {return nil}
            evidence.append(["t":text, "x":(rect.minX+r.minX*rect.width)/CGFloat(width),
                             "y":r.minY*rect.height/CGFloat(height),
                             "w":r.width*rect.width/CGFloat(width),"h":r.height*rect.height/CGFloat(height)])
        }
        guard let candidate=clock(in:evidence),candidate.indices==whole.count..<evidence.count else {return nil}
        return evidence
    }

    static func isolatedClock(_ image:CGImage, whole:[[String:Any]]) async -> [[String:Any]]? {
        guard let crop=image.cropping(to:clockRegion(width:image.width,height:image.height)),
              let extra=await magnifiedRead(crop) else {return nil}
        return clockEvidence(whole,crop:extra,width:image.width,height:image.height)
    }

    // Text that every board shows around its instructions. "How to play" and the
    // arrow beside it say nothing about the picks. "Make 1 pick", the "PICK 1
    // PLAYER" heading and the "SELECT 2 PLAYERS" button are instructions, but Vision
    // often reads a card's name or PPG right after them. Each is alone on its line,
    // apart from the other labels of the header or the cash-out button, so it is a
    // sentence of its own. An instruction that shares its line with any other text
    // keeps that text. Paired with Ladder.screenText.
    private static func screenText(_ boxes:[[String:Any]],_ words:inout [String]) {
        let rects=boxes.map(bounds)
        func besides(_ i:Int) -> [Int] {
            guard let r=rects[i] else {return []}
            return boxes.indices.filter {j in
                guard j != i,!words[j].isEmpty,let o=rects[j] else {return false}
                return abs(o.midY-r.midY)<max(o.height,r.height)/2
            }
        }
        let help=boxes.indices.filter {words[$0].wholeMatch(of:#/(?:v\s+)?(?:[1i]\s+)?how\s+to\s+play/#) != nil}
        for i in help {
            for j in besides(i) where words[j]=="v" {words[j]=""}
            words[i]=""
        }
        for i in boxes.indices where rects[i] != nil &&
            words[i].wholeMatch(of:#/make\s+(?:1|2|one|two)\s+picks?|(?:pick|select)\s+(?:a|1|2|one|two)\s+players?|select\s+(?:1|one)\s+more/#) != nil {
            guard besides(i).allSatisfy({words[$0].wholeMatch(of:#/line\s+to\s+beat|next\s+payout|cash\s*out\s+\d+(?:\.\d+)?\s*[x×хХ]/#) != nil}) else {continue}
            words[i]="\u{1f}"+words[i]+"\u{1f}"
        }
    }

    // Recognition order need not match screen order. A clock or the decimal
    // in a labelled card average can land immediately after "Make 1 pick".
    // Do not drop arbitrary digits, other boxes, or the rest of a sentence.
    private static func instructionText(_ boxes:[[String:Any]]) -> String {
        var words=boxes.map { ($0["t"] as? String ?? "").lowercased().trimmingCharacters(in:.whitespacesAndNewlines) }
        if let timer=clock(in:boxes) {
            for i in timer.indices {words[i]=""}
        }
        for i in boxes.indices {
            guard let r=bounds(boxes[i]),r.minY>=0.18 else {continue}
            if words[i].wholeMatch(of:#/[0-5]?[0-9][.,][0-9]\s+avg\.?\s*ppg/#) != nil {
                words[i]=""
            } else if words[i].wholeMatch(of:#/[0-5]?[0-9][.,][0-9]/#) != nil,
                      i+1<words.count,words[i+1].wholeMatch(of:#/avg\.?\s*ppg/#) != nil,
                      let label=bounds(boxes[i+1]),label.minY>=r.midY,
                      label.minY-r.maxY<=r.height, label.minX<=r.midX, r.midX<=label.maxX {
                words[i]=""
                words[i+1]=""
            }
        }
        screenText(boxes,&words)
        return words.joined(separator:" ")
    }

    // Only labelled numbers cross the bridge. An unreadable cash or
    // next-payout label is a conflict, never an implicit guide match.
    static func terms(in boxes:[[String:Any]]) -> [String:[Double]] {
        let text=boxes.compactMap { $0["t"] as? String }.joined(separator:" ").lowercased()
        var out=[String:[Double]]()
        for m in text.matches(of:#/\b(cash\s*out|next\s+payout)\b(?:\s*[:=]?\s*(\d+(?:\.\d+)?)\s*[x×хХ])?/#) {
            let key=m.1.hasPrefix("cash") ? "now":"next"
            let v=m.2.flatMap {Double($0)} ?? -1
            out[key,default:[]].append(v.isFinite ? v : -1)
        }
        for m in text.matches(of:#/\bround\s*[1-8]\s+(?:for\s+)?(\d+(?:\.\d+)?)\s*[x×хХ]/#) {
            let v=Double(m.1) ?? -1
            out["next",default:[]].append(v.isFinite ? v : -1)
        }
        let evidence=pickEvidence(in:instructionText(boxes),entry:round(in:boxes) == .known(1))
        if !evidence.picks.isEmpty {out["picks"]=evidence.picks}
        if !evidence.remaining.isEmpty {out["remaining"]=evidence.remaining}
        if let prior=boxes.last?["priorTerms"] as? [String:[Double]] {
            for (key,values) in prior {
                out[key,default:[]].append(contentsOf:values)
            }
        }
        return out
    }

    // Paired with Ladder.pickEvidence. Reject unconsumed quantities or
    // conditions even when Vision splits them across adjacent text boxes.
    private static func pickEvidence(in raw:String,entry:Bool) -> (picks:[Double],remaining:[Double]) {
        let text=raw.precomposedStringWithCompatibilityMapping.lowercased()
        // Bare R1 payout belongs to the header. Leave the full two-pick instruction for validation.
        let fields=#"\b(?:round\s+1\s+1\.25\s*[x×хХ](?=\s+make\s+2\s+picks\b)|round\s*[1-8](?:\s+for\s+\d+(?:\.\d+)?\s*[x×хХ])?|(?:cash\s*out|next\s+payout)\s*[:=]?\s*\d+(?:\.\d+)?\s*[x×хХ]|line(?:\s+to\s+beat)?\s*[:=]?\s*\d+(?:[.,]\d+)?(?:\s*pts)?|[0-9]{2}:[0-5]\d|(?:19|20)\d{2}\s*[-–—]\s*(?:\d{2}|\d{4})|avg\.?\s*ppg)(?!\w)"#
        let cue=#"\b(?:p\s*ick(?:s|ing)?|selections?|select|choose|choices?|make|take|lock\s+in|players?|cards?)\b"#
        let valid=#"\b(?:(?:(?:make|select|choose|pick|take|lock\s+in|requires?)\s+(?:exactly\s+)?)?(a|one|1|two|2)\s+(?:picks?|selections?|choices?|players?|cards?)(?:\s+required)?|(?:pick|select|choose)\s+(?:exactly\s+)?(one|1|two|2)|(?:picks?|selections?|players?|cards?)\s+(?:required\s+)?(one|1|two|2))\b"#
        guard let regex=try? NSRegularExpression(pattern:valid) else {return ([-1],[])}
        var counts=[Double](),remaining=[Double]()
        for var part in text.replacingOccurrences(of:fields,with:"\u{1f}",options:.regularExpression).components(separatedBy:"\u{1f}") {
            guard part.range(of:cue,options:.regularExpression) != nil else {
                if part.range(of:#"\b(?:required|needed|mandatory|remaining|more|additional)\b"#,options:.regularExpression) != nil {counts.append(-1)}
                continue
            }
            if entry {
                let progress=#"\b(?:pick|select|choose)\s+(?:one|1)\s+more\b"#
                while let range=part.range(of:progress,options:.regularExpression) {
                    remaining.append(1)
                    part.replaceSubrange(range,with:" ")
                }
            }
            part=part.replacingOccurrences(of:"[:=]",with:" ",options:.regularExpression)
            let start=counts.count
            let words=part as NSString
            for match in regex.matches(in:part,range:NSRange(part.startIndex...,in:part)) {
                for i in 1..<match.numberOfRanges where match.range(at:i).location != NSNotFound {
                    let token=words.substring(with:match.range(at:i))
                    counts.append(token=="two" || token=="2" ? 2:1)
                }
            }
            let rest=part.replacingOccurrences(of:valid,with:" ",options:.regularExpression)
            if rest.range(of:#"[^\s,•·.!]"#,options:.regularExpression) != nil {
                if !rest.contains("•") {counts.removeLast(counts.count-start)}
                counts.append(-1)
            }
        }
        return (counts,remaining)
    }

    static func hint(for boxes:[[String:Any]]) -> String {
        let text=boxes.compactMap { $0["t"] as? String }.joined(separator:" ").lowercased()
        if text.isEmpty {return "No text detected"}
        if text.range(of:#"round\s*\d+\s*(cleared|winners)|\b(results|winners)\b|current payout|players cleared|just missed|game over|play again|game in progress|skip to 4th quarter|scored \d+ points|fg\s+3pt\s+ft"#,
                      options:.regularExpression) != nil {
            return "Results · waiting for next board"
        }
        if text.contains("line to beat") {return "Show names, years and all hints"}
        return "Waiting for line and cards"
    }

    // A cold Vision initialization can take much longer than a normal read.
    // Prime it once with a bundled sample, without capturing a window. Keep
    // only the newest live frame while the user can still stop or use Preview.
    @MainActor private static var warmup:Task<Bool,Never>?
    @MainActor private(set) static var ready=false
    @MainActor static func prepare(in bundle:Bundle = .main) {
        guard warmup == nil,
              let url=bundle.url(forResource:"Preview-1",withExtension:"png")
        else {return}
        warmup=Task.detached(priority:.userInitiated) {
            guard let source=CGImageSourceCreateWithURL(url as CFURL,nil),
                  let image=CGImageSourceCreateImageAtIndex(source,0,nil) else {return false}
            return (try? recognize(image).isEmpty) == false
        }
    }

    @MainActor static var preparing:Bool {warmup != nil}
    @MainActor static func waitForWarmup() async {
        guard let task=warmup else {return}
        ready=await task.value
        warmup=nil
    }

    static func read(_ image: CGImage) async throws -> [[String:Any]] {
        try await withCheckedThrowingContinuation { continuation in
            DispatchQueue.global(qos:.userInitiated).async {
                continuation.resume(with:Result {try recognize(image)})
            }
        }
    }

    static func magnifiedRead(_ image:CGImage) async -> [[String:Any]]? {
        await Task.detached(priority: .userInitiated) {
            guard max(image.width,image.height) <= 2400,
                  let surface=CGContext(data:nil,width:image.width*2,height:image.height*2,
                    bitsPerComponent:8,bytesPerRow:0,space:CGColorSpaceCreateDeviceRGB(),
                    bitmapInfo:CGImageAlphaInfo.premultipliedLast.rawValue) else {return nil}
            surface.interpolationQuality = .high
            surface.draw(image,in:CGRect(x:0,y:0,width:surface.width,height:surface.height))
            guard let scaled=surface.makeImage() else {return nil}
            return try? recognize(scaled)
        }.value
    }

    static func recognize(_ image: CGImage) throws -> [[String: Any]] {
        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        request.recognitionLanguages = ["en-US"]
        request.usesLanguageCorrection = false
        request.minimumTextHeight = 0.005
        // A live ScreenCaptureKit stream can stall the default Vision device.
        // Prefer the CPU for these small, infrequent, single-window reads.
        if let devices = try? request.supportedComputeStageDevices {
            for (stage, options) in devices {
                for device in options {
                    if case .cpu = device {request.setComputeDevice(device, for:stage)}
                }
            }
        }
        try VNImageRequestHandler(cgImage: image).perform([request])
        return (request.results ?? []).compactMap { result -> [String: Any]? in
            guard let best = result.topCandidates(1).first else { return nil }
            let rect = result.boundingBox
            return ["t": best.string, "x": rect.minX, "y": 1-rect.maxY,
                    "w": rect.width, "h": rect.height]
        }
    }
}
