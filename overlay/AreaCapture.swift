import AppKit

/// Use the macOS crosshair. Only a user-drawn rectangle can produce a result.
/// This operation never enumerates windows, starts a stream or reads the clipboard.
@MainActor
final class AreaCapture {
    enum Outcome {
        case selected(NSImage)
        case noImage
        case failed(String)
    }
    private var process: Process?
    private var folder: URL?
    var active: Bool { folder != nil }

    func begin(completion: @escaping (Outcome) -> Void) {
        guard !active else { return }
        let dir = FileManager.default.temporaryDirectory
            .appendingPathComponent("chalk-area-" + UUID().uuidString, isDirectory: true)
        let file = dir.appendingPathComponent("selection.png")
        do {
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: false,
                                                    attributes: [.posixPermissions: 0o700])
            folder = dir
            let capture = Process()
            capture.executableURL = URL(fileURLWithPath: "/usr/sbin/screencapture")
            capture.arguments = ["-i", "-s", "-x", "-t", "png", file.path]
            capture.standardOutput = FileHandle.nullDevice
            capture.standardError = FileHandle.nullDevice
            capture.terminationHandler = { [weak self] finished in
                Task { @MainActor in
                    guard let self, self.process === finished else { return }
                    let result = Self.result(file, status: finished.terminationStatus)
                    self.cleanUp()
                    completion(result)
                }
            }
            process = capture
            try capture.run()
        } catch {
            cleanUp()
            completion(.failed("Could not open the selection tool. Use ⌃⇧⌘4, then Paste."))
        }
    }

    static func result(_ file: URL, status: Int32) -> Outcome {
        guard FileManager.default.fileExists(atPath: file.path) else {
            // Escape and some macOS permission denials both return no file.
            return .noImage
        }
        guard status == 0, let bytes = try? Data(contentsOf: file),
              let image = NSImage(data: bytes), image.isValid else {
            return .failed("Could not read the selection. Try ⌃⇧⌘4, then Paste.")
        }
        guard image.size.width >= 24 && image.size.height >= 24 else {
            return .failed("Select a larger area with the line, names, years and hints.")
        }
        return .selected(image)
    }

    func cancel() {
        if let process, process.isRunning { process.terminate() }
        cleanUp()
    }

    private func cleanUp() {
        if let folder { try? FileManager.default.removeItem(at: folder) }
        folder = nil
        process = nil
    }
}
