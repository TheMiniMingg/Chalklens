// Verify file: WebKit persistence across processes without using the app's
// website data store, real user boards, or any screen or capture APIs.
import WebKit
@main struct StorageCheck {
    @MainActor static func main() async throws {
        _ = NSApplication.shared
        if CommandLine.arguments.count == 1 {
            let id=UUID()
            var passed=true
            for phase in ["write","read"] {
                let child=Process()
                child.executableURL=Bundle.main.executableURL!
                child.arguments=[phase,id.uuidString]
                try child.run()
                child.waitUntilExit()
                if child.terminationStatus != 0 {passed=false;break}
            }
            // Start WebKit's main run loop in the coordinator before removal.
            let isolated=WKWebViewConfiguration()
            isolated.websiteDataStore = .nonPersistent()
            let coordinator=WKWebView(frame:.zero,configuration:isolated)
            try await WKWebsiteDataStore.remove(forIdentifier:id)
            withExtendedLifetime(coordinator) {}
            guard passed else {throw CocoaError(.coderInvalidValue)}
            print("Verified no board decision restored on restart, cross-process local history and removed the isolated WebKit test store")
            return
        }
        let config=WKWebViewConfiguration()
        config.websiteDataStore=WKWebsiteDataStore(forIdentifier:UUID(uuidString:CommandLine.arguments[2])!)
        let view=WKWebView(frame:CGRect(x:0,y:0,width:350,height:560),configuration:config)
        let page=URL(fileURLWithPath:"build/ChalkLens.app/Contents/Resources/ChalkLens.html")
        view.loadFileURL(page,allowingReadAccessTo:page)
        for _ in 0..<300 {
            try await Task.sleep(nanoseconds:100_000_000)
            if !view.isLoading {break}
        }
        let write=CommandLine.arguments[1]=="write"
        let result=try await view.evaluateJavaScript("""
          (()=>{
            const restart=!($('offerRound').value||/goes on at|Favors/.test($('step').textContent));
            if(!restart)return 'restored a board decision';
            if (\(write)) {
              if(journal.records.length) return 'expected empty test store';
              receive(C.readText('Line 15.5\\nKobe Bryant 2005-10 Med Elite Med',roster));
              $('reset').click();
            }
            if(journal.warning||journal.records.length!==1)return journal.warning||'missing snapshot';
            $('pastView').click();
            $('pastRows').querySelector('button').click();
            if($('timeline')||!$('sheet').innerText.includes('13 / 13'))return 'bad snapshot';
            $('showGames').click();
            if($('log').querySelectorAll('tbody tr').length!==13)return 'missing rows';
            $('close').click();$('activeView').click();showBoard(boards[3]);
            $('offerRound').value='2';$('offerRound').onchange();
            // 1.14.1: the Board view shows the need line, never a verdict or a tick.
            if(!/^Holding \\$6\\.25 · (Play safe goes on at 61|Max EV goes on at 47)%\\+$/.test($('step').innerText))return 'unexpected need line '+$('step').innerText;
            if($('confirmOffers')||$('confirmLive'))return 'tick still present';
            return 'ok';
          })()
          """)
        guard result as? String == "ok" else {
            FileHandle.standardError.write(Data("History check failed: \(result ?? "unknown")\n".utf8))
            exit(1)
        }
        if write {try await Task.sleep(nanoseconds:2_000_000_000)}
        print("Isolated WebKit",CommandLine.arguments[1],"passed")
    }
}
