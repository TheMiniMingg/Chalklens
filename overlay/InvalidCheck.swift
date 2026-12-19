// Exercise reload and rendering of a deliberately corrupt local record.
// The original package is only read. Use a disposable in-memory WK store.
import WebKit
@main struct InvalidCheck {
    @MainActor static func main() async throws {
        _ = NSApplication.shared
        let config=WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        let view=WKWebView(frame:CGRect(x:0,y:0,width:334,height:440),configuration:config)
        let base=CommandLine.arguments.contains("--base")
        let root=base ? "../ChalkLens-1.12.1/" : ""
        let page=URL(fileURLWithPath:root+"build/ChalkLens.app/Contents/Resources/ChalkLens.html").absoluteURL
        func load() async throws {
            view.loadFileURL(page,allowingReadAccessTo:page)
            for _ in 0..<300 {
                try await Task.sleep(nanoseconds:100_000_000)
                if !view.isLoading {return}
            }
            throw CocoaError(.fileReadUnknown)
        }
        try await load()
        let bytes=try await view.evaluateJavaScript("""
          (()=>{
            receive(C.readText('Line 15.5\\nKobe Bryant 2005-10 Med Elite Med',roster));
            const b=structuredClone(journal.records[0]);
            b.id='invalid';b.time++;b.offers[0].result.assessment.rate=1.25;
            localStorage.setItem('chalk.lens.evaluation.1.invalid',JSON.stringify(b));
            const bad=structuredClone(b);
            bad.id='live';bad.time--;
            bad.offers[0].result={error:'Original calculation inputs unavailable'};
            bad.offers[0].live={n:3,over:9,rate:.75,estimate:.72};
            localStorage.setItem('chalk.lens.evaluation.1.live',JSON.stringify(bad));
            const nested=structuredClone(journal.records[0]);
            nested.id='nested';
            const p=nested.offers[0].result.paceSample;
            p.under+=p.over;p.over=0;p.rate=0;
            if(!nested.offers[0].result.exact.over)throw Error('expected positive clears');
            if(!\(base))localStorage.setItem('chalk.lens.evaluation.1.nested',JSON.stringify(nested));
            return JSON.stringify(b)+JSON.stringify(bad)+(\(base)?'':JSON.stringify(nested))
          })()
        """) as! String
        try await load()
        let output=try await view.evaluateJavaScript("""
          (()=>{
            $('pastView').click();
            const liveIndex=filteredBoards.findIndex(b=>b.id==='live');
            if(liveIndex>=0)chooseBoard(liveIndex);
            const impossible=$('pastRows').textContent.includes('9/3');
            chooseBoard(0);
            const row=$('pastRows').querySelector('button');
            row.click();
            return [journal.records.length,journal.warning,row.innerText,$('sheet').innerText.includes('125.0%'),
              localStorage.getItem('chalk.lens.evaluation.1.invalid')+localStorage.getItem('chalk.lens.evaluation.1.live')+(localStorage.getItem('chalk.lens.evaluation.1.nested')||''),
              impossible];
          })()
        """) as! [Any]
        print(base ? "1.12.1" : "candidate",output.prefix(4))
        guard output[4] as? String == bytes, output[0] as? Int == (base ? 3 : 1),
              (output[1] as! String).isEmpty == base, (output[2] as! String).contains("125.0%")==base,
              output[3] as? Bool == base, output[5] as? Bool == base else {exit(1)}
        print("9/3 rendered",output[5],"Raw invalid records unchanged (including nested count in candidate), valid neighbor retained.")
    }
}
