import AppKit
import ScreenCaptureKit

// Use the native app's bundle identifier. Window names can change with the
// screen being shown, and other apps may contain "Chalkboard" in a title.
enum ChalkboardWindow {
    #if RECORDER_CHECK
    static let bundleID = "design.minime.chalkrecorder.selftest"
    #else
    static let bundleID = "com.taild"
    #endif
    static let accessMessage = "Allow Chalk Lens in Screen & System Audio Recording, then reopen Lens if macOS asks."

    // Window Server bounds are global points with y increasing downward
    // from the primary display's upper left. NSScreen frames use AppKit
    // points. A bounding union would admit the gaps between displays.
    static func displayFrame(_ bounds:CGRect, screens:[CGRect]) -> CGRect? {
        func valid(_ r:CGRect) -> Bool {
            !r.isNull && !r.isInfinite && r.size.width > 0 && r.size.height > 0 &&
                [r.minX,r.minY,r.maxX,r.maxY].allSatisfy { $0.isFinite }
        }
        guard let primary=screens.first,valid(primary),valid(bounds) else {return nil}
        let frame=CGRect(x:bounds.minX,y:primary.maxY-bounds.maxY,width:bounds.width,height:bounds.height)
        guard valid(frame),screens.contains(where:{ valid($0) && !frame.intersection($0).isEmpty }) else {return nil}
        return frame
    }

    @MainActor static func visibleFrame(id:CGWindowID, owner:pid_t?) -> (frame:CGRect,pid:pid_t)? {
        guard let rows=CGWindowListCopyWindowInfo(.optionIncludingWindow,id) as? [[String:Any]],
              let info=rows.first, (info[kCGWindowNumber as String] as? NSNumber)?.uint32Value == id,
              info[kCGWindowIsOnscreen as String] as? Bool == true,
              let pid=(info[kCGWindowOwnerPID as String] as? NSNumber)?.int32Value, pid>0,
              owner==nil || owner==pid,
              let raw=info[kCGWindowBounds as String] as? NSDictionary,
              let bounds=CGRect(dictionaryRepresentation:raw),
              let frame=displayFrame(bounds,screens:NSScreen.screens.map(\.frame)) else {return nil}
        return (frame,pid)
    }

    struct Candidate {
        let id: CGWindowID
        let bundle: String?
        let layer: Int
        let onScreen: Bool
        let frame: CGRect
    }

    static func choose(_ candidates: [Candidate], bundle: String = bundleID) -> CGWindowID? {
        candidates.filter {
            $0.bundle == bundle && $0.onScreen && $0.layer == 0 &&
            $0.frame.width >= 200 && $0.frame.height >= 280
        }.max { a,b in
            a.frame.width * a.frame.height < b.frame.width * b.frame.height
        }?.id
    }

    static func select(_ windows: [SCWindow], bundle: String = bundleID) -> SCWindow? {
        let candidates = windows.map {
            Candidate(id:$0.windowID,bundle:$0.owningApplication?.bundleIdentifier,
                      layer:$0.windowLayer,onScreen:$0.isOnScreen,frame:$0.frame)
        }
        guard let id = choose(candidates,bundle:bundle) else {return nil}
        return windows.first {$0.windowID == id}
    }

    enum AccessError: Error { case denied }

    // Never request a broad grant from launch, manual scans or reconnects.
    // Picker sessions carry their own authorization and never call locate().
    @MainActor static func locate() async throws -> SCWindow? {
        guard CGPreflightScreenCaptureAccess() else {throw AccessError.denied}
        let owners = NSRunningApplication.runningApplications(withBundleIdentifier:bundleID)
            .filter { !$0.isTerminated && !$0.isHidden }
        guard !owners.isEmpty else {return nil}
        let content = try await SCShareableContent.excludingDesktopWindows(true,onScreenWindowsOnly:true)
        let ids = Set(owners.map(\.processIdentifier))
        let screens=NSScreen.screens.map(\.frame)
        return select(content.windows.filter { window in
            guard let pid=window.owningApplication?.processID else {return false}
            return ids.contains(pid) && displayFrame(window.frame,screens:screens) != nil
        })
    }

    static func capture(_ window:SCWindow) async throws -> CGImage {
        let filter=SCContentFilter(desktopIndependentWindow:window)
        let config=SCStreamConfiguration()
        let scale=max(2,CGFloat(filter.pointPixelScale))
        config.width=max(1,Int(window.frame.width * scale))
        config.height=max(1,Int(window.frame.height * scale))
        config.showsCursor=false
        config.capturesAudio=false
        config.ignoreShadowsSingleWindow=true
        return try await SCScreenshotManager.captureImage(contentFilter:filter,configuration:config)
    }
}

// Keep the OS authorization tied to the exact filter returned by the picker.
// Window metadata is used only to align the transparent panel.
@available(macOS 15.2, *)
@MainActor
final class ChalkboardPicker: NSObject, SCContentSharingPickerObserver {
    struct Selection {
        let filter: SCContentFilter
        let id: CGWindowID
        let pid: pid_t
        let bounds: CGRect
    }
    private let picker = SCContentSharingPicker.shared
    private var pending = false
    private var complete: ((Selection?, String?) -> Void)?
    func present(_ callback: @escaping (Selection?,String?) -> Void) {
        guard !pending else { return }
        pending = true
        complete = callback
        var config = SCContentSharingPickerConfiguration()
        config.allowedPickerModes = [.singleWindow]
        config.allowsChangingSelectedContent = false
        config.excludedBundleIDs = Array(Set(NSWorkspace.shared.runningApplications
            .compactMap { $0.bundleIdentifier }.filter { $0 != ChalkboardWindow.bundleID }))
        picker.defaultConfiguration = config
        picker.add(self)
        picker.isActive = true
        picker.present(using: .window)
    }

    func close() {
        complete = nil
        pending = false
        picker.remove(self)
        picker.isActive = false
    }

    private func finish(_ choice: Selection?, _ error: String? = nil) {
        guard pending else { return }
        let callback = complete
        pending = false
        complete = nil
        callback?(choice,error)
    }

    static func identify(_ filter: SCContentFilter) -> Selection? {
        guard filter.style == .window, filter.includedWindows.count <= 1 else {return nil}
        let selected = filter.includedWindows.first
        if let owner = selected?.owningApplication?.bundleIdentifier, !owner.isEmpty,
           owner != ChalkboardWindow.bundleID { return nil }
        let owners = Set(NSRunningApplication.runningApplications(withBundleIdentifier:ChalkboardWindow.bundleID)
            .filter { !$0.isTerminated && !$0.isHidden }.map { $0.processIdentifier })
        guard !owners.isEmpty else {return nil}
        let wanted = selected?.windowID ?? 0
        let options: CGWindowListOption = wanted != 0 ? .optionIncludingWindow : .optionOnScreenOnly
        guard let rows = CGWindowListCopyWindowInfo(options, wanted) as? [[String:Any]] else {return nil}
        let choices: [Selection] = rows.compactMap { info in
            guard let pid=(info[kCGWindowOwnerPID as String] as? NSNumber)?.int32Value, owners.contains(pid),
                  let id=(info[kCGWindowNumber as String] as? NSNumber)?.uint32Value,
                  (wanted == 0 || wanted == id),
                  (info[kCGWindowLayer as String] as? NSNumber)?.intValue == 0,
                  info[kCGWindowIsOnscreen as String] as? Bool == true,
                  let bounds=info[kCGWindowBounds as String] as? NSDictionary,
                  let rect=CGRect(dictionaryRepresentation:bounds),
                  rect.width >= 200, rect.height >= 280,
                  ChalkboardWindow.displayFrame(rect,screens:NSScreen.screens.map(\.frame)) != nil else {return nil}
            if wanted == 0 {
                // macOS can redact the selected window. Only accept an unambiguous
                // visible Chalkboard window with the selected point dimensions.
                let size = filter.contentRect.size
                guard abs(rect.width-size.width) <= 2, abs(rect.height-size.height) <= 2 else {return nil}
            }
            return Selection(filter:filter,id:id,pid:pid,bounds:rect)
        }
        return choices.count == 1 ? choices.first : nil
    }

    nonisolated func contentSharingPicker(_ picker: SCContentSharingPicker, didUpdateWith filter: SCContentFilter, for stream: SCStream?) {
        Task { @MainActor in
            guard self.pending else {return}
            guard let choice = Self.identify(filter) else {
                self.finish(nil,"Select the main Chalkboard window. No other window can be used.")
                return
            }
            self.finish(choice)
        }
    }
    nonisolated func contentSharingPicker(_ picker: SCContentSharingPicker, didCancelFor stream: SCStream?) {
        Task { @MainActor in self.finish(nil,"The window picker closed before connecting.") }
    }
    nonisolated func contentSharingPickerStartDidFailWithError(_ error:Error) {
        Task { @MainActor in self.finish(nil,error.localizedDescription) }
    }
}
