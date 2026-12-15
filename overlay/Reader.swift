import Vision

enum Reader {
    static func read(_ image: CGImage) async throws -> [[String:Any]] {
        try await withCheckedThrowingContinuation { continuation in
            DispatchQueue.global(qos:.userInitiated).async {
                continuation.resume(with:Result {try recognize(image)})
            }
        }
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
