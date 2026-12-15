// Generate a private, timestamped review index from finished local captures.
// No live frames, app access, or automatic database writes.
import AVFoundation
import AppKit
import Vision

func ocr(_ image: CGImage) throws -> [[Any]] {
    let request = VNRecognizeTextRequest()
    request.recognitionLanguages = ["en-US"]
    request.recognitionLevel = .fast
    request.usesLanguageCorrection = false
    try VNImageRequestHandler(cgImage:image).perform([request])
    return (request.results ?? []).compactMap { item in
        guard let best = item.topCandidates(1).first else { return nil }
        let rect = item.boundingBox
        return [best.string,Int(1000*rect.midX),Int(1000*(1-rect.midY))]
    }
}

@main struct Index {
    static func main() async throws {
        let args = CommandLine.arguments
        guard args.count >= 2, !args[1].hasSuffix(".partial.mp4") else {
            print("Supply a finalized MP4 path and optional sampling interval in seconds."); exit(2)
        }
        let url = URL(fileURLWithPath: args[1])
        let folder = url.deletingPathExtension()
        let interval = args.count > 2 ? Double(args[2])! : 0.5
        let video = AVURLAsset(url:url)
        let duration = try await video.load(.duration).seconds
        let tracks = try await video.loadTracks(withMediaType: .video)
        let audio = try await video.loadTracks(withMediaType: .audio)
        guard let track = tracks.first, audio.isEmpty, interval > 0 else { print("Use silent video only.");exit(2) }
        print(url.lastPathComponent, duration, try await track.load(.naturalSize), "silent")
        try FileManager.default.createDirectory(at:folder,withIntermediateDirectories:true,attributes:[.posixPermissions:0o700])
        let reader = try AVAssetReader(asset:video)
        let sink = AVAssetReaderTrackOutput(track:track,outputSettings:[
            kCVPixelBufferPixelFormatTypeKey as String: Int(kCVPixelFormatType_32BGRA)])
        sink.alwaysCopiesSampleData = false
        reader.add(sink)
        guard reader.startReading() else {print(String(describing: reader.error));exit(1)}
        var next = 0.0, previous = [UInt8](), frames = 0, failed = false
        var index = ""
        let ctx = CIContext(options:[.useSoftwareRenderer:true])
        while let sample = sink.copyNextSampleBuffer() {
            let seconds = sample.presentationTimeStamp.seconds
            guard seconds >= next, let pixel = sample.imageBuffer else {continue}
            next = seconds + interval - 0.035
            try autoreleasepool {
                let w = CVPixelBufferGetWidth(pixel), h = CVPixelBufferGetHeight(pixel)
                CVPixelBufferLockBaseAddress(pixel,.readOnly)
                let ptr = CVPixelBufferGetBaseAddress(pixel)!.assumingMemoryBound(to: UInt8.self)
                let stride = CVPixelBufferGetBytesPerRow(pixel)
                var thumb = [UInt8]()
                for y in Swift.stride(from:0,to:h,by:max(1,h/128)) {
                    for x in Swift.stride(from:0,to:w,by:max(1,w/64)) { thumb.append(ptr[y*stride+x*4+1]) }
                }
                CVPixelBufferUnlockBaseAddress(pixel,.readOnly)
                let change = previous.isEmpty ? 1 : Double(zip(previous,thumb).filter { abs(Int($0)-Int($1)) > 30 }.count)/Double(thumb.count)
                if change < 0.007 {return}
                previous = thumb
                let stamp = String(format:"%07d", Int((seconds*1000).rounded()))
                let frame = CIImage(cvPixelBuffer:pixel)
                guard let image = ctx.createCGImage(frame, from: frame.extent) else { throw CocoaError(.fileReadCorruptFile) }
                let bitmap = NSBitmapImageRep(cgImage:image)
                let file = folder.appendingPathComponent(stamp+".jpg")
                try bitmap.representation(using:.jpeg,properties:[.compressionFactor:0.90])!.write(to:file)
                if !failed && args.contains("--ocr") {
                    do {
                        let text = try ocr(image)
                        let out = try JSONSerialization.data(withJSONObject:text)
                        try out.write(to:folder.appendingPathComponent(stamp+".json"))
                    } catch { failed = true; print("Use visual review. Text recognition unavailable.",error) }
                }
                frames += 1
                index += "\(stamp).jpg\t\(seconds)\t\(change)\n"
            }
        }
        guard reader.status == .completed, frames > 0 else { print(String(describing:reader.error)); exit(1) }
        try index.write(to:folder.appendingPathComponent("index.tsv"),atomically:true,encoding:.utf8)
        print(frames,"review frames saved")
    }
}
