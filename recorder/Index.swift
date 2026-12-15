// Build a private review index from a finished local video. No live capture.
import AVFoundation
import AppKit
import Vision

private struct Failure: LocalizedError {
    let errorDescription: String?
    init(_ message: String) { errorDescription=message }
}

private struct Options {
    static let usage = "Usage: index-review movie.mp4 [seconds] [--ocr] [--output new-folder] [--ffmpeg /path/to/ffmpeg]"
    let url, destination: URL
    var interval = 0.5
    var recognize = false
    var ffmpeg: URL?

    init(_ arguments:[String]) throws {
        var args=arguments[...]
        guard let name=args.popFirst(), name.lowercased().hasSuffix(".mp4"),
              !name.lowercased().hasSuffix(".partial.mp4") else {
            throw Failure("Use a finalized MP4. " + Self.usage)
        }
        url=URL(fileURLWithPath:name)
        var output=url.deletingPathExtension()
        var hasInterval=false
        while let arg=args.popFirst() {
            switch arg {
            case "--ocr": recognize=true
            case "--output", "--ffmpeg":
                guard let path=args.popFirst(),!path.isEmpty,!path.hasPrefix("--") else {throw Failure(Self.usage)}
                if arg=="--output" {output=URL(fileURLWithPath:path)}
                else {ffmpeg=URL(fileURLWithPath:path)}
            default:
                guard !hasInterval,let n=Double(arg),n.isFinite,n>0 else {throw Failure(Self.usage)}
                interval=n
                hasInterval=true
            }
        }
        destination=output
    }
}

private func ocr(_ image: CGImage) throws -> [[Any]] {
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

private struct Review {
    let folder: URL
    var recognize: Bool
    var previous=[UInt8]()
    var frames=0
    var index=""
    var ocrUnavailable=false

    mutating func add(_ image:CGImage, seconds:Double, jpeg:URL?=nil) throws {
        let width=64, height=128
        var thumb=[UInt8](repeating:0,count:width*height)
        try thumb.withUnsafeMutableBytes { bytes in
            guard let ctx=CGContext(data:bytes.baseAddress,width:width,height:height,
                bitsPerComponent:8,bytesPerRow:width,space:CGColorSpaceCreateDeviceGray(),
                bitmapInfo:0) else {throw Failure("Cannot prepare the review image.")}
            ctx.draw(image,in:CGRect(x:0,y:0,width:width,height:height))
        }
        let change=previous.isEmpty ? 1 : Double(zip(previous,thumb).filter {
            abs(Int($0)-Int($1)) > 30
        }.count)/Double(thumb.count)
        guard change >= 0.007 else {return}
        previous=thumb
        let stamp=String(format:"%07lld",Int64((seconds*1000).rounded()))
        let file=folder.appendingPathComponent(stamp+".jpg")
        if let jpeg {
            try FileManager.default.moveItem(at:jpeg,to:file)
        } else {
            guard let bytes=NSBitmapImageRep(cgImage:image).representation(using:.jpeg,
                    properties:[.compressionFactor:0.90]) else {throw Failure("Could not encode frame " + stamp)}
            try bytes.write(to:file,options:.withoutOverwriting)
        }
        if recognize && !ocrUnavailable {
            let text: [[Any]]?
            do {text=try ocr(image)}
            catch {ocrUnavailable=true; text=nil; print("Text recognition unavailable. Saving a visual index only.")}
            if let text {
                try JSONSerialization.data(withJSONObject:text).write(to:folder.appendingPathComponent(stamp+".json"))
            }
        }
        frames+=1
        index+="\(stamp).jpg\t\(seconds)\t\(change)\n"
    }

    mutating func read(_ video:AVAsset, track:AVAssetTrack, interval:Double) throws {
        let reader=try AVAssetReader(asset:video)
        let sink=AVAssetReaderTrackOutput(track:track,outputSettings:[
            kCVPixelBufferPixelFormatTypeKey as String:Int(kCVPixelFormatType_32BGRA)])
        sink.alwaysCopiesSampleData=false
        guard reader.canAdd(sink) else {throw Failure("Unsupported video track.")}
        reader.add(sink)
        guard reader.startReading() else {throw reader.error ?? Failure("Cannot open video.")}
        let ctx=CIContext(options:[.useSoftwareRenderer:true])
        var next=0.0
        while let sample=sink.copyNextSampleBuffer() {
            let seconds=sample.presentationTimeStamp.seconds
            guard seconds.isFinite, seconds>=next, let pixel=sample.imageBuffer else {continue}
            next=seconds+interval
            try autoreleasepool {
                let frame=CIImage(cvPixelBuffer:pixel)
                guard let image=ctx.createCGImage(frame,from:frame.extent) else {throw Failure("Unreadable frame.")}
                try add(image,seconds:seconds)
            }
        }
        guard reader.status == .completed else {
            throw Failure((reader.error?.localizedDescription ?? "Video read failed.") +
                          " Retry with --ffmpeg /path/to/ffmpeg for software decoding.")
        }
    }

    // Explicit fallback for Macs where AVAssetReader cannot decode the MP4.
    // Use the actual presentation time in ms, never the nominal capture fps.
    mutating func readWithFFmpeg(_ executable:URL, source:URL, interval:Double) throws {
        let fm=FileManager.default
        let samples=folder.appendingPathComponent("samples")
        try fm.createDirectory(at:samples,withIntermediateDirectories:false)
        let task=Process()
        task.executableURL=executable
        task.currentDirectoryURL=samples
        task.arguments=["-nostdin","-v","error","-xerror","-threads","2","-protocol_whitelist","file",
            "-i",source.path,"-map","0:v:0","-vf","select=isnan(prev_selected_t)+gte(t-prev_selected_t\\,\(interval))",
            "-fps_mode","passthrough","-q:v","2","-enc_time_base","1:1000","-frame_pts","1","%07d.jpg"]
        try task.run()
        task.waitUntilExit()
        guard task.terminationStatus==0 else {throw Failure("FFmpeg could not decode this video.")}
        for file in try fm.contentsOfDirectory(at:samples,includingPropertiesForKeys:nil).sorted(by:{$0.path<$1.path}) {
            try autoreleasepool {
                guard let ms=Int(file.deletingPathExtension().lastPathComponent), ms>=0,
                      let image=NSImage(contentsOf:file)?.cgImage(forProposedRect:nil,context:nil,hints:nil)
                else {throw Failure("Unreadable sample " + file.lastPathComponent)}
                try add(image,seconds:Double(ms)/1000,jpeg:file)
            }
        }
        try fm.removeItem(at:samples)
    }
}

@main struct Index {
    static func main() async {
        let options: Options
        do {options=try Options(Array(CommandLine.arguments.dropFirst()))}
        catch {print(error.localizedDescription); exit(2)}
        do {try await run(options)}
        catch {FileHandle.standardError.write(Data(("index-review: "+error.localizedDescription+"\n").utf8)); exit(1)}
    }

    private static func run(_ options:Options) async throws {
        let fm=FileManager.default
        guard fm.isReadableFile(atPath:options.url.path) else {throw Failure("Cannot read " + options.url.path)}
        guard !fm.fileExists(atPath:options.destination.path) else {
            throw Failure("Review folder already exists. Use --output with a new folder to keep the previous review intact.")
        }
        let video=AVURLAsset(url:options.url)
        let tracks=try await video.loadTracks(withMediaType:.video)
        let audio=try await video.loadTracks(withMediaType:.audio)
        guard let track=tracks.first,audio.isEmpty else {throw Failure("Use a silent video only.")}
        let duration=try await video.load(.duration).seconds
        guard duration.isFinite,duration>0 else {throw Failure("Video is empty or unfinished.")}
        print(options.url.lastPathComponent,duration,try await track.load(.naturalSize),"silent")
        let stage=options.destination.deletingLastPathComponent().appendingPathComponent(".index-"+UUID().uuidString)
        try fm.createDirectory(at:stage,withIntermediateDirectories:false,attributes:[.posixPermissions:0o700])
        defer {try? fm.removeItem(at:stage)}
        var review=Review(folder:stage,recognize:options.recognize)
        if let executable=options.ffmpeg {
            try review.readWithFFmpeg(executable,source:options.url,interval:options.interval)
        } else {
            try review.read(video,track:track,interval:options.interval)
        }
        guard review.frames>0 else {throw Failure("No video frames found.")}
        try review.index.write(to:stage.appendingPathComponent("index.tsv"),atomically:true,encoding:.utf8)
        try fm.moveItem(at:stage,to:options.destination)
        print(review.frames,"review frames saved in",options.destination.path)
    }
}
