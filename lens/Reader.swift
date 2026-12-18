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

    // Only labelled numbers cross the bridge. An unreadable cash or
    // next-payout label is a conflict, never an implicit guide match.
    static func terms(in boxes:[[String:Any]]) -> [String:[Double]] {
        let text=boxes.compactMap { $0["t"] as? String }.joined(separator:" ").lowercased()
        var out=[String:[Double]]()
        for m in text.matches(of:#/\b(cash\s*out|next\s+payout)\b(?:\s*[:=]?\s*(\d+(?:\.\d+)?)\s*[x×])?/#) {
            let key=m.1.hasPrefix("cash") ? "now":"next"
            let v=m.2.flatMap {Double($0)} ?? -1
            out[key,default:[]].append(v.isFinite ? v : -1)
        }
        for m in text.matches(of:#/\bround\s*[1-8]\s+(?:for\s+)?(\d+(?:\.\d+)?)\s*[x×]/#) {
            let v=Double(m.1) ?? -1
            out["next",default:[]].append(v.isFinite ? v : -1)
        }
        let evidence=pickEvidence(in:text,entry:round(in:boxes) == .known(1))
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
        let fields=#"\b(?:round\s+1\s+1\.25\s*[x×](?=\s+make\s+2\s+picks\b)|round\s*[1-8](?:\s+for\s+\d+(?:\.\d+)?\s*[x×])?|(?:cash\s*out|next\s+payout)\s*[:=]?\s*\d+(?:\.\d+)?\s*[x×]|line(?:\s+to\s+beat)?\s*[:=]?\s*\d+(?:[.,]\d+)?(?:\s*pts)?|[0-9]{2}:[0-5]\d|(?:19|20)\d{2}\s*[-–—]\s*(?:\d{2}|\d{4})|avg\.?\s*ppg)(?!\w)"#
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
