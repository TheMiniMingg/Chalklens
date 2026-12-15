// Compile only with RECORDER_CHECK. Capture this process's animated test window.
import AppKit
import ScreenCaptureKit

@main @MainActor final class RecordCheck: NSObject, NSApplicationDelegate {
    private let session = Recording()
    private let window=NSWindow(contentRect:NSRect(x:80,y:120,width:300,height:305),
                                styleMask:[.titled,.closable],backing:.buffered,defer:false)
    private let label=NSTextField(labelWithString:"Waiting for test…")

    static func main() {
        let app=NSApplication.shared
        let controller=RecordCheck()
        app.setActivationPolicy(.regular)
        app.delegate=controller
        withExtendedLifetime(controller){app.run()}
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender:NSApplication) -> Bool {true}
    func applicationDidFinishLaunching(_ notification:Notification) {
        window.isReleasedWhenClosed=false
        window.title="Chalk Recorder Self Test"
        label.frame=NSRect(x:16,y:70,width:268,height:130)
        label.lineBreakMode = .byWordWrapping
        label.maximumNumberOfLines=5
        window.contentView?.addSubview(label)
        window.makeKeyAndOrderFront(nil)
        Task {
            let result: String
            do {result=try await check()}
            catch {result=error.localizedDescription}
            window.title=result
            label.stringValue=result
            let url=Bundle.main.bundleURL.deletingLastPathComponent().appendingPathComponent("recorder-check.log")
            try? result.write(to:url,atomically:true,encoding:.utf8)
        }
    }
    private func check() async throws -> String {
        try await Task.sleep(for:.milliseconds(500))
        let own=try await SCShareableContent.currentProcess
        guard let source=own.windows.first(where:{Int($0.windowID)==window.windowNumber}) else {
            return "No test window found"
        }
        await session.recordOwnWindow(source)
        for i in 0..<48 {
            if session.state == .ready {return session.message}
            label.stringValue="Test frame \(i)"
            window.backgroundColor=i%2==0 ? .systemGreen : .systemBlue
            try await Task.sleep(for:.milliseconds(250))
            if session.elapsed>=3 {break}
        }
        guard session.state == .recording, session.elapsed>=3 else {
            session.stop()
            return "Recorder failed to start"
        }
        session.stop()
        for _ in 0..<160 where session.state != .ready {try await Task.sleep(for:.milliseconds(100))}
        guard let video=session.last, session.state == .ready else {return session.message}
        let index=Process()
        index.executableURL=Bundle.main.bundleURL.deletingLastPathComponent().appendingPathComponent("index-review")
        index.arguments=[video.path,"--ocr"]
        try index.run()
        while index.isRunning {try await Task.sleep(for:.milliseconds(100))}
        let dir=video.deletingPathExtension()
        guard index.terminationStatus==0 else {return "Saved video but index failed"}
        let rows=try String(contentsOf:dir.appendingPathComponent("index.tsv"),encoding:.utf8).split(separator:"\n")
        guard rows.count>=2 else {return "Too few distinct video frames"}
        for row in rows {
            let jpg=dir.appendingPathComponent(String(row.prefix(while:{$0 != "\t"})))
            guard NSImage(contentsOf:jpg) != nil, FileManager.default.fileExists(atPath:jpg.deletingPathExtension().appendingPathExtension("json").path) else {
                return "Missing frame or OCR output"
            }
        }
        return "Passed · silent MP4, \(rows.count) indexed frames and OCR"
    }
}
