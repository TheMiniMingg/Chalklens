import AppKit
import ScreenCaptureKit
import AVFoundation
import SwiftUI

// ScreenCaptureKit writes a silent movie directly. No access to input events,
// card text, app controls, network, or the rest of the display.
@MainActor
final class Recording: NSObject, ObservableObject, SCContentSharingPickerObserver,
                       SCRecordingOutputDelegate, SCStreamDelegate {
    enum State { case ready, choosing, starting, recording, finishing }
    @Published var state = State.ready
    @Published var message = "Choose the Chalkboard window in macOS to start."
    @Published var elapsed = 0
    @Published var last: URL?
    private let picker = SCContentSharingPicker.shared
    private var stream: SCStream?
    private var output: SCRecordingOutput?
    private var file: URL?
    private var timer: Timer?
    private var timeout: Task<Void,Never>?
    #if RECORDER_CHECK
    private let folder = Bundle.main.bundleURL.deletingLastPathComponent()
        .appendingPathComponent("recorder-test", isDirectory:true)
    func recordOwnWindow(_ target: SCWindow) async {
        guard target.owningApplication?.processID == ProcessInfo.processInfo.processIdentifier else {return}
        state = .choosing
        await begin(SCContentFilter(desktopIndependentWindow:target))
    }
    #else
    private let folder = Bundle.main.bundleURL.deletingLastPathComponent()
        .deletingLastPathComponent().appendingPathComponent("recordings", isDirectory: true)

    #endif

    func choose() {
        guard state == .ready else { return }
        guard NSRunningApplication.runningApplications(withBundleIdentifier:ChalkboardWindow.bundleID)
            .contains(where:{!$0.isTerminated && !$0.isHidden}) else {
            message="Open Chalkboard and make its window visible first."
            return
        }
        state = .choosing
        message = "Waiting for you to share one window…"
        var config = SCContentSharingPickerConfiguration()
        config.allowedPickerModes = [.singleWindow]
        // The system picker can redact the selected window's owner. Exclude
        // other apps up front, including the recorder itself.
        config.excludedBundleIDs = Array(Set(NSWorkspace.shared.runningApplications
            .compactMap { $0.bundleIdentifier }.filter { $0 != ChalkboardWindow.bundleID }))
        config.allowsChangingSelectedContent = false
        picker.defaultConfiguration = config
        picker.add(self)
        picker.isActive = true
        picker.present(using: .window)
    }

    private func watch(_ session:SCStream, message:String) {
        timeout?.cancel()
        timeout=Task { [weak self] in
            try? await Task.sleep(for:.seconds(15))
            guard !Task.isCancelled, let self, self.stream === session else {return}
            self.reset(message)
            try? await session.stopCapture()
        }
    }

    private func reset(_ status: String) {
        timeout?.cancel()
        timeout=nil
        timer?.invalidate()
        timer = nil
        picker.remove(self)
        picker.isActive = false
        stream = nil
        output = nil
        file = nil
        state = .ready
        message = status
    }

    private func begin(_ filter: SCContentFilter) async {
        guard state == .choosing else { return }
        // The picker may omit ownership. Require the same matching window
        // ID or unambiguous visible Chalkboard geometry as Lens.
        guard ChalkboardPicker.identify(filter) != nil,
              filter.contentRect.width>0, filter.contentRect.height>0 else {
            reset("Select a single Chalkboard window. No recording was started.")
            return
        }
        state = .starting
        message = "Starting the recording…"
        let config = SCStreamConfiguration()
        let size = filter.contentRect.size
        let scale = min(CGFloat(filter.pointPixelScale), 2160/max(size.width,size.height))
        config.width = max(2,Int(size.width*scale)/2*2)
        config.height = max(2,Int(size.height*scale)/2*2)
        config.minimumFrameInterval = CMTime(value: 1, timescale: 6)
        config.showsCursor = false
        config.capturesAudio = false
        config.captureMicrophone = false
        config.ignoreShadowsSingleWindow = true
        let session = SCStream(filter: filter, configuration: config, delegate: self)
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true,
                                                   attributes: [.posixPermissions: 0o700])
            let movie = SCRecordingOutputConfiguration()
            let stamp = ISO8601DateFormatter().string(from: Date()).replacingOccurrences(of: ":", with: "")
            let url = folder.appendingPathComponent("practice-\(stamp)-\(UUID().uuidString.prefix(6)).partial.mp4")
            movie.outputURL = url
            movie.outputFileType = .mp4
            let sink = SCRecordingOutput(configuration: movie, delegate: self)
            try session.addRecordingOutput(sink)
            file = url
            stream = session
            output = sink
            watch(session,message:"Recording did not start. Check the window and try again.")
            try await session.startCapture()
            if stream !== session {try? await session.stopCapture()}
        } catch {
            guard state == .starting, stream == nil || stream === session else {return}
            reset("Could not start. " + error.localizedDescription)
        }
    }

    func stop() {
        if state == .choosing {
            reset("Cancelled. No video recorded.")
            return
        }
        guard let stream, state == .recording || state == .starting else { return }
        state = .finishing
        message = "Saving the recording…"
        timer?.invalidate()
        watch(stream,message:"Saving timed out. Check recordings for a partial file.")
        Task {
            do { try await stream.stopCapture() }
            catch { if self.stream === stream { reset("Recording interrupted. Check recordings for a partial file.") } }
        }
    }

    nonisolated func contentSharingPicker(_ picker: SCContentSharingPicker, didUpdateWith filter: SCContentFilter, for stream: SCStream?) {
        Task { @MainActor in
            if self.state == .choosing { await self.begin(filter) }
            else if let stream, self.stream === stream { self.stop() }
        }
    }
    nonisolated func contentSharingPicker(_ picker: SCContentSharingPicker, didCancelFor stream: SCStream?) {
        Task { @MainActor in if self.state == .choosing { self.reset("Cancelled. No video recorded.") } }
    }
    nonisolated func contentSharingPickerStartDidFailWithError(_ error: Error) {
        Task { @MainActor in if self.state == .choosing { self.reset(error.localizedDescription) } }
    }
    nonisolated func recordingOutputDidStartRecording(_ sink: SCRecordingOutput) {
        Task { @MainActor [self] in
            guard self.output === sink, self.state == .starting else { return }
            self.timeout?.cancel()
            self.state = .recording
            self.message = "Show all ten cards, your picks and the results. Pause briefly on each screen."
            self.elapsed = 0
            let start = Date()
            self.timer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in
                Task { @MainActor in
                    guard let self, self.state == .recording else { return }
                    self.elapsed = Int(Date().timeIntervalSince(start))
                    if self.elapsed >= 1800 { self.stop() }
                }
            }
        }
    }
    nonisolated func recordingOutputDidFinishRecording(_ sink: SCRecordingOutput) {
        Task { @MainActor in
            guard self.output === sink, let url = self.file else { return }
            let final = url.deletingPathExtension().deletingPathExtension().appendingPathExtension("mp4")
            do {
                let attributes = try FileManager.default.attributesOfItem(atPath: url.path)
                guard (attributes[.size] as? NSNumber)?.intValue ?? 0 > 0 else {
                    self.reset("Empty recording. Try again."); return
                }
                let asset=AVURLAsset(url:url)
                let duration=try await asset.load(.duration).seconds
                let tracks=try await asset.loadTracks(withMediaType:.video)
                let audio=try await asset.loadTracks(withMediaType:.audio)
                guard self.output === sink else {return}
                guard duration.isFinite,duration>0,!tracks.isEmpty,audio.isEmpty else {
                    self.reset("Video could not be verified. Check recordings for the partial file.")
                    return
                }
                try FileManager.default.moveItem(at: url, to: final)
                self.last = final
                self.reset("Saved in Chalkboard/recordings. Ready for review.")
            } catch {
                if self.output === sink {self.reset("Could not finalize video. Check the recordings folder.")}
            }
        }
    }
    nonisolated func recordingOutput(_ sink: SCRecordingOutput, didFailWithError error: Error) {
        Task { @MainActor in if self.output === sink { self.reset("Recording failed. " + error.localizedDescription) } }
    }
    nonisolated func stream(_ stream: SCStream, didStopWithError error: Error) {
        Task { @MainActor in
            guard self.stream === stream else { return }
            self.state = .finishing
            self.message = "Sharing ended. Checking the file…"
            self.timer?.invalidate()
            self.watch(stream,message:"Interrupted. Check the recordings folder for a partial file.")
        }
    }
}

struct RecorderView: View {
    @ObservedObject var session: Recording
    var body: some View {
        let live = session.state == .recording
        let choosing = session.state == .choosing
        let starting = session.state == .starting
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Image(systemName: live ? "record.circle.fill" : "rectangle.on.rectangle")
                    .foregroundStyle(live ? Color.red : Color.mint)
                Text(live ? "Recording Chalkboard" : "Practice review").font(.headline)
                Spacer()
                if live { Text(String(format:"%02d:%02d", session.elapsed/60, session.elapsed%60)).monospacedDigit() }
            }
            Text(session.message).fixedSize(horizontal: false, vertical: true).frame(minHeight: 36, alignment: .top)
            HStack {
                Button(live ? "Stop & save" : choosing || starting ? "Cancel" : "Choose window") {
                    if session.state == .ready { session.choose() } else { session.stop() }
                }.buttonStyle(.borderedProminent).tint(live ? .red : .accentColor)
                 .disabled(session.state == .finishing)
                if let last = session.last {
                    Button("Show last video") { NSWorkspace.shared.activateFileViewerSelecting([last]) }
                }
            }
            Text("Video only  ·  No round logging  ·  Stops at 30 min").font(.caption).foregroundStyle(.secondary)
        }.padding(18).frame(width: 350)
    }
}

#if !RECORDER_CHECK
@main @MainActor
final class Application: NSObject, NSApplicationDelegate, NSWindowDelegate {
    private let session = Recording()
    private var window: NSWindow!
    static func main() {
        let app = NSApplication.shared
        let controller = Application()
        app.setActivationPolicy(.regular)
        app.delegate = controller
        withExtendedLifetime(controller) { app.run() }
    }
    func applicationDidFinishLaunching(_ notification: Notification) {
        window = NSWindow(contentViewController: NSHostingController(rootView: RecorderView(session:session)))
        window.title = "Chalk Recorder"
        window.styleMask = [.titled,.closable,.miniaturizable]
        window.isReleasedWhenClosed = false
        window.delegate = self
        let frame = NSScreen.main!.visibleFrame
        window.setFrameTopLeftPoint(NSPoint(x:frame.minX+18,y:frame.maxY-16))
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps:true)
    }
    func windowShouldClose(_ sender: NSWindow) -> Bool {
        if session.state != .ready { session.stop(); return false }
        return true
    }
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        if session.state != .ready { session.stop(); return .terminateCancel }
        return .terminateNow
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
}
#endif
