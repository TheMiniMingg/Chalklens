import AppKit
import WebKit

@main
struct Launcher {
    @MainActor static func main() {
        let app = NSApplication.shared
        let controller = Lens(page: Bundle.main.url(forResource:"ChalkLens",withExtension:"html")!,
                              store: .default(), canCapture: CGPreflightScreenCaptureAccess)
        app.setActivationPolicy(.regular)
        app.delegate = controller
        withExtendedLifetime(controller) {app.run()}
    }
}
