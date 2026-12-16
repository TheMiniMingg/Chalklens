import Vision
import ImageIO

enum Reader {
    enum Round: Equatable {
        case missing, ambiguous, known(Int)
    }

    static func round(in boxes:[[String:Any]]) -> Round {
        let text=boxes.compactMap { $0["t"] as? String }.joined(separator:" ").lowercased()
        let matches=text.matches(of:#/\bround\s*([1-8])\b/#)
        let labels=text.matches(of:#/\bround(?=\b|\d)/#)
        guard !labels.isEmpty else {return .missing}
        let numbers=Set(matches.compactMap {Int($0.1)})
        guard matches.count==labels.count,numbers.count==1,let n=numbers.first else {return .ambiguous}
        return .known(n)
    }

    static func hint(for boxes:[[String:Any]]) -> String {
        let text=boxes.compactMap { $0["t"] as? String }.joined(separator:" ").lowercased()
        if text.isEmpty {return "No text detected"}
        if text.range(of:#"round\s*\d+\s*(cleared|winners)|\b(results|winners)\b|current payout|players cleared|just missed|game over|play again|game in progress|skip to 4th quarter"#,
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
    @MainActor static func prepare() {
        guard warmup == nil,
              let url=Bundle.main.url(forResource:"Preview-1",withExtension:"png")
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
