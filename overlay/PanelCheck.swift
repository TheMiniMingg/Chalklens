// Local offscreen WebKit and JSCore smoke test of the final signed resources.
// The bridge ignores requests. No screen access, network, or game interaction.
import WebKit
@MainActor final class Sink: NSObject, WKScriptMessageHandler {
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {}
}
@main struct PanelCheck {
    @MainActor static func main() async throws {
        let reference=CommandLine.arguments.contains("--reference")
        let folder=reference ? "checks/build15/" : "build/"
        let root=URL(fileURLWithPath:folder+"ChalkLens.app/Contents/Resources", isDirectory:true)
        let scorer=try Scoring(modelURL:root.appendingPathComponent("model.cjs"),
                               dataURL:root.appendingPathComponent("overlay-data.json"))
        var values=[Int]()
        for i in 1...5 {
            let bytes=try Data(contentsOf:root.appendingPathComponent("Preview-\(i).json"))
            let boxes=try JSONSerialization.jsonObject(with:bytes) as! [[String:Any]]
            let marks=try scorer.score(boxes:boxes,extra:[],sample:"rs").marks
            values += marks.map {Int(($0.rate!*1000).rounded())}
        }
        // Card 4 is 733 (11/15) since the 2000-05 minutes fix moved a Cassell game into Med.
        guard values == [895,882,875,733,944,897,800,833,875,903] else {throw CocoaError(.coderInvalidValue)}
        print("JSCore verified 10 bundled preview histories")
        _ = NSApplication.shared
        let config=WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.userContentController.add(Sink(),name:"lens")
        let view=WKWebView(frame:CGRect(x:0,y:0,width:358,height:274),configuration:config)
        let file=root.appendingPathComponent("ChalkLens.html")
        view.loadFileURL(file,allowingReadAccessTo:file)
        for _ in 0..<300 {
            try await Task.sleep(nanoseconds:100_000_000)
            if !view.isLoading {break}
        }
        func run(_ js:String) async throws {
            let result=try await view.evaluateJavaScript("""
              (()=>{
                const check=(ok,msg)=>{if(!ok)throw Error(msg)};
                const size=()=>[innerWidth,innerHeight,document.body.scrollWidth,document.body.scrollHeight];
                \(js)
                check(document.body.scrollWidth<=innerWidth,'Horizontal overflow');
                return JSON.stringify(size());
              })()
              """)
            print("WebKit viewport and content",result ?? "no result")
        }
        func snapshot(_ name:String) async throws {
            let image=try await view.takeSnapshot(configuration:nil)
            let buffer=NSBitmapImageRep(data:image.tiffRepresentation!)!
            let output=reference ? "checks/build15/" : "checks/"
            try buffer.representation(using:.png,properties:[:])!.write(to:URL(fileURLWithPath:output+name+".png"))
        }
        try await run("""
          window.configureLens('1.14.0',true,true);
          check($('version').textContent.includes('1.14.0'),'version');
        """)
        view.frame.size=CGSize(width:358,height:700)
        try await run("""
          window.overlayStatus('Connected · Waiting for cards');
          for(let k=0;k<120;k++)window.liveFrame([],0,false);
          check($('liveRows').hidden&&$('liveScenario').hidden,'no card disclosures while idle');
          // 1.14.3: Stop overlay is under ⋯, which sits in the fixed top bar.
          check($('liveMore').getBoundingClientRect().bottom<=36&&$('liveMore').offsetHeight>0&&$('liveStop'),'stop reachable during idle');
          const rows=boards[3].cards.map(card=>{
            const r=C.analyze(roster,card,15.5);
            return {card,line:15.5,...r.exact,estimate:r.assessment.rate};
          });
          window.liveFrame(rows,1,false);
          check($('liveCoverage').textContent.includes('10 rated'),'live coverage');
          check($('liveBody').getBoundingClientRect().top>=36&&$('liveRows').getBoundingClientRect().top>=36,'rates below the top bar');
          // 1.14.3: Pts SD is one of the Stats, off by default.
          check(!document.querySelector('.liveRow .pointsSD'),'base live list without Stats');
          $('viewStats').click();
          const visibleSD=[...document.querySelectorAll('.liveRow .pointsSD b')];
          check(visibleSD.length===10&&visibleSD.every(x=>x.innerText.startsWith('Pts SD ')&&x.offsetHeight>0),'live points SD');
          check(visibleSD[0].getBoundingClientRect().bottom<innerHeight,'first live SD in viewport');
          $('viewStats').click();
          window.invalidateLive(1);
          check($('liveRows').hidden&&$('liveScenario').hidden&&$('liveMore').offsetHeight>0,'clear retains controls');
          window.liveFrame(rows,1,false,{},1);
          check(!$('liveRows').innerText.includes('Est '),'Est default');
          $('liveEst').click();
          check($('liveRows').innerText.includes('Est '),'Est opt in');
          window.liveFrame(rows,1,false);
          check(journal.records.length===1 && journal.records[0].offers.length===10,'deduplicate live');
          window.liveFrame([],1,true);
          check($('liveCoverage').hidden && !$('liveRows').innerText,'reset');
          window.overlayEnded();
        """)
        view.frame.size=CGSize(width:334,height:440)
        try await run("""
          $('dashboard').click();
          showBoard(boards[3],'3');
          check($('coverage').innerText.includes('10 rated'),'review coverage');
          check(!$('rows').innerText.includes('Est '),'history only');
          check($('rows').innerText.includes('Pts SD ')&&$('rows').querySelectorAll('.pointsSD').length===10,'board SD');
          $('view').click();
          $('sort').value='estimate';$('sort').onchange();
          check($('rows').innerText.includes('Est '),'compare');
          check($('rows').scrollWidth<=$('scroller').clientWidth,'review width');
        """)
        guard let screen=NSScreen.main else {throw CocoaError(.coderInvalidValue)}
        let compact=NSSize(width:356,height:min(558,screen.visibleFrame.height-56))
        let style:NSWindow.StyleMask=[.titled,.resizable,.closable,.miniaturizable]
        let frame=NSWindow.frameRect(forContentRect:NSRect(origin:.zero,size:compact),styleMask:style)
        print("Visible screen",screen.visibleFrame.size,"scale",screen.backingScaleFactor,"native frame",frame.size,"content",compact)
        view.frame.size=compact
        try await run("""
          $('sort').value='slot';
          window.lensResult({text:'Line 15.5\\nKobe Bryant 2005-10 Med Elite Med'});
          detail(0);
          check($('sheet').innerText.includes('13 / 13'),'full era');
          $('gameDate').value='2010-01-03';$('gameDate').onchange();
          check($('sheet').innerText.includes('Prior seasons only'),'dated');
          check(!$('dateResult').innerText.includes('Excluded by defense')&&!$('timeline'),'no auto reveal');
          $('revealDate').click();
          check($('dateResult').innerText.includes('Excluded by defense'),'reveal');
          $('showGames').click();
          check([...$('log').querySelectorAll('tbody tr')].every(tr=>tr.firstChild.textContent.slice(0,10)<'2009-07-01'),'prior rows only');
          $('gameDate').value='';$('gameDate').onchange();
          check(!$('timeline')&&!$('dateResult').innerText.includes('Excluded by defense'),'date reset');
          $('close').click();
          $('plus').click();
          $('sample').value='six';$('sample').onchange();
          const original=$('rows').innerHTML;
          $('pastView').click();
          check(journal.records.length===4&&!journal.warning,'samples and line snapshots '+journal.warning);
          chooseBoard(2);
          $('pastRows').querySelector('button').click();
          check($('sheet').innerText.includes('13 / 13')&&$('sheet').innerText.includes('15.5'),'frozen line');
          check(!$('log')&&!$('timeline')&&!$('gameTip')&&!$('opp')&&!$('scoring'),'no spoiler DOM');
          document.querySelector('.derive summary').click();
          check($('sheet').innerText.includes('0.5')&&$('sheet').innerText.includes('Wilson')&&!$('timeline'),'math has no rows');
          $('showGames').click();
          check($('log').querySelectorAll('tbody tr').length===13,'evidence count');
          check($('log').querySelectorAll('td[data-label="Shot tail"]').length===13,'shot inputs');
          $('scoringTab').click();
          check(!$('scoring').hidden&&$('gameTip').innerText,'scores');
          $('showGames').click();
          check(!$('log')&&!$('timeline'),'conceal rows');
          $('close').click();
          $('activeView').click();
          check($('rows').innerHTML===original&&$('sample').value==='six','history preserved board');
          $('pastView').click();
          $('scope').value='S35';$('scope').onchange();
          check($('pastBoard').options.length===33,'S35 source');
          check($('pastRows').querySelectorAll('button').length===10,'all offers');
          check($('pastRows').innerText.includes('9/12')&&$('pastRows').innerText.includes('72.7%'),'recorded H and Est');
          $('pastRows').querySelector('button').click();
          check(!$('showGames') && !$('comparison').innerText,'no silent replay');
          $('reconstruct').click();
          check($('comparison').innerText.includes('Reconstructed now'),'separate replay');
          check($('sheetTitle').textContent==='Kenyon Martin','Kenyon fixture');
        """)
        try await snapshot("kenyon-detail")
        try await run("""
          const math=document.querySelector('#comparison .derive');
          math.querySelector('summary').click();
          math.scrollIntoView();
          $('sheet').scrollTop-=55;
        """)
        try await snapshot("kenyon-filters")
        for size in [compact,NSSize(width:334,height:440)] {
            view.frame.size=size
            try await run("""
              const math=document.querySelector('#comparison .derive');
              const ppg=math.querySelector('.ppgInputs')||[...math.querySelectorAll('p')].find(p=>p.textContent.includes('Same-minutes mean'));
              ppg.scrollIntoView();
              $('sheet').scrollTop-=60;
              check(!$('timeline')&&!$('log'),'math remains score-free');
              check($('sheet').scrollWidth<=$('sheet').clientWidth,'sheet overflow');
            """)
            if !reference {
                try await run("""
                  const text=$('comparison').innerText;
                  check(text.includes('≈ 15.77 PPG')&&!text.includes('15.772058'),'rounded PPG');
                  check(text.includes('15.2 PPG')&&text.includes('73.3%'),'card and Est');
                  const style=el=>getComputedStyle(el);
                  const math=document.querySelector('#comparison .derive');
                  check(parseFloat(style(math).fontSize)>=13,'math type');
                  for(const element of math.querySelectorAll('p,.ppgInputs,.funnel>div,.equation')){
                    check(element.scrollWidth<=element.clientWidth+1,'math overflow '+element.className);
                  }
                  const box=math.querySelector('.ppgInputs').getBoundingClientRect();
                  check(box.top>=$('sheetTitle').getBoundingClientRect().bottom&&box.bottom<innerHeight,'visible PPG panel');
                """)
            }
            try await snapshot(size==compact ? "kenyon-ppg" : "kenyon-minimum")
        }
        view.frame.size=compact
        try await run("""
          $('showGames').click();
          check($('log')&&$('timeline'),'replayed evidence');
          $('nextCard').click();
          check(!$('log')&&!$('timeline')&&!$('sheet').innerText.includes('Reconstructed now'),'player reset');
          $('close').click();
          $('newer').click();
          const round=$('pastBoard').value;
          $('activeView').click();$('pastView').click();
          check(round==='1' && $('pastBoard').value===round,'return to selected round');
          $('searchHistory').value='Towns';$('searchHistory').oninput();
          check($('pastRows').querySelector('.found')&&$('pastRows').querySelectorAll('button').length===10,'search preserves board');
          $('searchHistory').value='';$('searchHistory').oninput();
          $('pastRows').querySelector('button').click();
          check($('sheet').scrollWidth<=$('sheet').clientWidth,'detail width');
        """)
        try await run("""
          $('close').click();
          check($('pastRows').scrollWidth<=$('pastRows').clientWidth,'no history overflow');
        """)
        try await snapshot("history")
        try await run("""
          $('activeView').click();
          detail(0);
        """)
        try await snapshot("player")
        try await run("""
          document.querySelector('.derive summary').click();
          document.querySelector('.derive').scrollIntoView();
          $('sheet').scrollTop-=54;
        """)
        try await snapshot("calculation")
        try await run("""
          document.querySelector('.derive summary').click();
          $('showGames').click();
          $('log').scrollIntoView();
          $('sheet').scrollTop-=55;
          check($('log').scrollWidth<=$('log').clientWidth,'narrow evidence layout');
        """)
        try await snapshot("evidence")
        view.reload()
        for _ in 0..<300 {
            try await Task.sleep(nanoseconds:100_000_000)
            if !view.isLoading {break}
        }
        try await run("""
          $('homeHistory').click();
          check(journal.records.length===4,'persist across reload');
          check(!$('past').hidden && !$('log') && !$('timeline'),'history home');
          $('scope').value='Local';$('scope').onchange();
          $('deleteBoard').click();$('confirmRemove').click();
          check(journal.records.length===3,'delete one');
          $('autoSave').click();$('activeView').click();
          window.lensResult({text:'Line 15.5\\nKobe Bryant 2005-10 Med Elite Med'});
          check(journal.records.length===3,'save control');
        """)
        print("Offscreen WebKit launcher, live, board, Est, dated review and reset passed")
        view.frame.size=CGSize(width:1000,height:660)
        let explorer=root.appendingPathComponent("Chalkboard.html")
        view.loadFileURL(explorer,allowingReadAccessTo:explorer)
        for _ in 0..<300 {
            try await Task.sleep(nanoseconds:100_000_000)
            if !view.isLoading {break}
        }
        try await run("""
          check($('database').hidden&&!$('recordRows').rows.length&&!$('rows').rows.length,'database reveal gate');
          $('showDatabase').click();
        """)
        for _ in 0..<300 {
            try await Task.sleep(nanoseconds:100_000_000)
            if (try await view.evaluateJavaScript("document.getElementById('roundFilter').options.length===9")) as? Bool == true {break}
        }
        try await run("""
          document.querySelector('[data-view="rounds"]').click();
          const rows=()=>[...$('recordRows').rows].map(r=>[...r.cells].map(c=>c.textContent));
          const viaSheet=rows().filter(c=>c[10]==='Winners sheet');
          check(viaSheet.length===5 && viaSheet.every(c=>c[7]==='Yes' && c[8]==='2' && Number(c[11])>0),'winner provenance');
          const choose=(id,value)=>{$(id).value=value;$(id).dispatchEvent(new Event('input'))};
          const verify=(total,missing,picks)=>{
            const grid=rows(), summary=$('logSummary').textContent;
            check(grid.length===total && grid.filter(c=>c[5]==='—').length===missing,'visible unknown scores');
            check(summary.includes(total+' rows · '+missing+' unknown scores · '+picks+' picks (2 unscored)'),summary);
          };
          verify(96,2,96);
          choose('logScope','all');
          verify(120,2,120);
          choose('logKind','all');
          verify(591,279,120);
          choose('logScope','playtest');
          verify(420,166,96);
          choose('logKind','picks');
          verify(96,2,96);
          choose('logKind','all');
          $('roundFilter').value='8';
          drawRecords();
          const paul=rows().find(c=>c[2]==='Chris Paul');
          const pierce=rows().find(c=>c[2]==='Paul Pierce');
          check(paul[7]==='No' && [5,6,10,11].every(i=>paul[i]==='—'),'unobserved alternative');
          check(pierce[5]==='17' && pierce[6]==='miss' && pierce[10]==='Direct reveal','observed miss');
        """)
        print("Saved rounds verified five selected winners, Chris Paul unknown and Paul Pierce direct")
        print("Both samples, My picks and All observations matched table counts through filter changes")
    }
}
