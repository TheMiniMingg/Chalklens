// AppKit production controller, nonpersistent store, bundled Vision warm-up only.
// Reproduce the reported Free screen labels with substitute current cards.
import WebKit

@main struct LadderCheck {
    struct Failure:Error {let message:String}
    @MainActor static func main() {
        let app=NSApplication.shared
        app.setActivationPolicy(.accessory)
        Task {
            do {try await exercise();exit(0)}
            catch {print("Native scenario failed",error,(error as NSError).userInfo);exit(1)}
        }
        app.run()
    }
    @MainActor static func exercise() async throws {
        let bundle=Bundle(url:URL(fileURLWithPath:"build/ChalkLens.app"))!
        Reader.prepare(in:bundle)
        await Reader.waitForWarmup()
        guard Reader.ready else {throw Failure(message:"Vision warm-up failed")}
        let lens=Lens(page:bundle.url(forResource:"ChalkLens",withExtension:"html")!,
                      store:.nonPersistent(),canCapture:{false})
        lens.prepareWindow()
        lens.loadPanel()
        let window=lens.window!
        window.title="Lens · local test"
        for _ in 0..<300 {
            if lens.panelState != .loading {break}
            try await Task.sleep(for:.milliseconds(50))
        }
        guard lens.panelState == .ready else {throw Failure(message:"page failed")}
        let view=lens.web!
        for _ in 0..<60 {
            if try await lens.web.evaluateJavaScript("$('version').innerText.includes('OCR ready')") as? Bool == true {break}
            try await Task.sleep(for:.milliseconds(50))
        }
        guard try await lens.web.evaluateJavaScript("$('version').innerText.includes('OCR ready')") as? Bool == true else {
            throw Failure(message:"Missing OCR ready status")
        }
        print("Packaged sample passed Vision warm-up and panel showed OCR ready")
        func js(_ code:String) async throws {
            let result=try await view.evaluateJavaScript("""
            (()=>{
              const check=(v,msg)=>{if(!v)throw Error(msg)};
              const click=id=>$(id).click();
              const change=(id,v)=>{$(id).value=v;$(id).onchange()};
              \(code)
              for(const id of ['scenario','liveScenario','scroller','rows','liveRows','sheet','boardContext']){
                const el=$(id);
                if(el.clientWidth)check(el.scrollWidth<=el.clientWidth+1,'overflow '+id);
              }
              check(document.body.scrollWidth<=innerWidth,'horizontal overflow');
              return [innerWidth,innerHeight,$('scroller').clientHeight,$('step').innerText,$('liveStep').textContent];
            })()
            """)
            print(result ?? "no result")
        }
        func snapshot(_ name:String) async throws {
            try await Task.sleep(for:.milliseconds(200))
            let image=try await view.takeSnapshot(configuration:nil)
            let rep=NSBitmapImageRep(data:image.tiffRepresentation!)!
            try rep.representation(using:.png,properties:[:])!.write(to:URL(fileURLWithPath:"checks/"+name+".png"))
        }
        // Wait for something the page does on its own, such as the ladder
        // book's reply that the need line waits for.
        func until(_ condition:String,_ label:String) async throws {
            for _ in 0..<100 {
                if try await view.evaluateJavaScript(condition) as? Bool == true {return}
                try await Task.sleep(for:.milliseconds(50))
            }
            throw Failure(message:label)
        }
        try await js("click('dashboard');")
        try await Task.sleep(for:.milliseconds(250))
        window.orderFrontRegardless()
        try await js(#"""
          // The need line is the only go-on line. No verdict and no tick anywhere.
          window.noVerdict=id=>!/(Favors|Break-even ·|Assessed only|top (H|Est|Typical) |Suppose p)/.test($(id).textContent);
          window.needLine=id=>/^Holding \$[0-9.]+ · (Play safe|Max EV) needs [0-9]+%\+$/.test($(id).textContent);
          window.liveGo=()=>!$('liveCash').hidden&&/needs [0-9]+%|Cash-out tip/.test($('liveCash').innerText);
          check(!$('confirmOffers')&&!$('confirmLive')&&!$('confirmOffersLabel')&&!$('confirmLiveLabel'),'no tick in the page');
          const raw=boards[3].cards.map(c=>c.name+' '+c.era+'-'+(c.era+5)+' '+c.pace+' '+c.defense+' '+c.minutes).join('\n');
          window.tryTerms=text=>window.lensResult({text:'Round 2 CASH OUT 1.25X Next payout 2X '+text+'\nLine 15.5\n'+raw});
          for(const [phrase,allowed] of [['Pick 1+',false],['Pick 1 & 2',false],['Pick 1 then 2',false],
            ['Make 1 pick 2 required',false],['Make 2 picks',false],['Choose 2 players',false],['Make one pick',true],
            ['Select a player',true],['Make TWO picks',false],['Make ? picks',false],['Pick 1/2',false],
            ['Select a player Make 2 picks',false],['Make 1 pick',true],['',false]]){
            click('reset');tryTerms(phrase);
            check(cards.length===10,'ten offers '+phrase);
            check(needLine('step')===allowed,'need line '+phrase+': '+$('step').textContent);
            check(noVerdict('step'),'no verdict '+phrase);
            if(allowed)check($('step').textContent==='Holding $6.25 · Play safe needs 61%+',$('step').textContent);
            else check(/no comparison/.test($('step').textContent),'blocked '+phrase);
          }
          click('reset');tryTerms('Make 2 picks');tryTerms('Select a player');
          check(!needLine('step')&&$('step').innerText.includes('Conflicting'),'two imported pages');
          click('plus');change('offerRound','2');
          check(!needLine('step')&&$('step').innerText.includes('Conflicting'),'cannot edit away requirement');
          click('reset');tryTerms('Make 2 picks');
          check($('step').innerText.includes('Multiple picks')&&!needLine('step'),'blocked summary');
        """#)
        try await snapshot("import-blocked")
        print("Packaged import: 14 wording cases, conflicting pages and line edit passed")
        try await js("click('reset');")
        try await js(#"""
          check(innerWidth===356,'production board size');
          window.testOffer='Round 2\nLine 22.5\nCASH OUT 1.25X\nSELECT A PLAYER\nNext payout 2X\nAl Harrington 2005-10 Med Avg High';
          window.lensResult({text:testOffer});
          // The need depends on the rung only. "Typical 1/10" says Lens is still reading.
          check(line===22.5&&needLine('step')&&noVerdict('step')&&$('basis').innerText==='Typical 1/10',
            $('step').innerText+' | '+$('basis').innerText);
          check(!$('basis').innerText.includes('$6.25 / $10'),'no one-step figure in the basis');
          click('dismiss');
        """#)
        try await snapshot("partial")
        try await js(#"""
          window.lensResult({text:testOffer+'\nPaul Pierce 2000-05 Fast Weak High\nAnthony Edwards 2020-25 Slow Elite High\nDamian Lillard 2020-25 Fast Weak High\nAllen Iverson 2005-10 Slow Elite High'});
          click('dismiss');
          // ★ on the best whole-% Typical, ◆ within 2 points: Pierce 70% leads Edwards 67%.
          const marks=[...document.querySelectorAll('.quickCard')].map(x=>x.dataset.rank||'');
          check(marks.join(',')===',top,,,',JSON.stringify(marks));
          check($('basis').innerText==='Typical 5/10'&&needLine('step')&&$('rankKey').textContent.includes('Best Typical'),'5/10');
        """#)
        try await snapshot("within-five")
        try await js("""
          click('ladderMath');
          const math=$('stepEquation')?.innerText||'';
          check(math.includes('Play safe needs 61%+')&&math.includes('Max EV needs 47%+')&&
            math.includes('One step only: $6.25 ÷ $10 = 62.5%. This ignores later rounds.')&&
            $('sheet').innerText.includes('Al Harrington')&&$('sheet').innerText.includes('Paul Pierce')&&
            /Typical [0-9]+% · (below need|at or above need)/.test(math)&&
            !$('sheet').innerText.includes('Suppose p equals'),'need math on a partial board');
        """)
        try await snapshot("one-step")
        try await js("""
          click('close');
          change('sort','estimate');
          check($('step').innerText.includes('Est')&&$('rankKey').textContent.includes('Best Est')&&noVerdict('step'),'Est comparison');
          click('pastView');
          check(!$('scenario').getClientRects().length,'History never used for offers');
          click('activeView');change('sort','slot');
          $('rows').querySelector('[data-index="1"]').click();click('edit');click('remove');
          check($('basis').innerText==='Typical 4/10'&&needLine('step')&&
            $('rows').innerText.includes('65.2%'),'remove leader');
          click('reset');
          check(!$('scenario').getClientRects().length,'reset stale tips');
          showBoard(boards[3],'3');change('offerRound','2');
          check(!needLine('step')&&$('step').innerText.includes('no comparison'),'example blocked');
          showBoard(boards[3]);change('offerRound','2');
          check(needLine('step')&&noVerdict('step')&&!$('basis').innerText,'complete 10/10');
          check($('step').innerText==='Holding $6.25 · Play safe needs 61%+','R2 Play safe');
          click('tipEV');
          check($('step').innerText==='Holding $6.25 · Max EV needs 47%+','R2 Max EV');
          click('tipSafe');
          change('offerRound','3');
          check($('step').innerText==='Holding $10 · Play safe needs 62%+','R3 Play safe');
          click('plus');check(!needLine('step')&&noVerdict('step'),'a line change asks for the rung again');
          showBoard(boards[3]);change('offerRound','2');
          change('sample','six');check(noVerdict('step')&&$('rankKey').textContent.includes('Best H'),'six-minute sample');
          change('sample','rs');click('pastView');
          click('activeView');check(noVerdict('step'),'History return');
          window.lensResult({cancelled:true});
          check(noVerdict('step'),'capture cancelled');
          click('dismiss');click('reset');
          check(noVerdict('step')&&!needLine('step'),'board reset');
          showBoard(boards[3]);change('offerRound','2');
          check(needLine('step'),'need line again');
          // Since 1.14.0 the ten cards scroll at the default size. The last one must be reachable.
          console.log('ten cards',$('rows').scrollHeight,'in',$('scroller').clientHeight);
          $('scroller').scrollTop=9999;
          check($('rows').lastChild.getBoundingClientRect().bottom<=$('scroller').getBoundingClientRect().bottom+1,'last card reachable at default size');
          $('scroller').scrollTop=0;
        """)
        try await snapshot("ten")
        window.setContentSize(NSSize(width:334,height:440))
        try await Task.sleep(for:.milliseconds(200))
        try await js("""
          change('sort','estimate');
          check(noVerdict('step')&&$('rankKey').textContent.includes('Best Est'),'metric change');
          check($('scroller').clientHeight>=90,'scroll height');
          $('scroller').scrollTop=9999;
          check($('rows').lastChild.getBoundingClientRect().bottom<=$('scroller').getBoundingClientRect().bottom+1,'last row');
        """)
        try await snapshot("minimum")
        try await js("""
          change('plan','other');
          check($('step').innerText.includes('unavailable')&&!needLine('step'),'schedule');
          change('plan','guide');change('offerRound','1');
          check($('step').innerText==='No cash yet · need 2 hits from different teams'&&!needLine('step'),'entry');
          change('offerRound','9');
          check($('step').innerText==='R8 banked · ladder complete','complete ladder');
          click('return');
        """)
        try await Task.sleep(for:.milliseconds(200))
        window.setContentSize(NSSize(width:356,height:700))
        try await Task.sleep(for:.milliseconds(180))
        let boxes=["Round 2","Line to beat 22.5","CASH OUT 1.25X","SELECT A PLAYER","Next payout 2X"].map{["t":$0]}
        let terms=Reader.terms(in:boxes)
        guard Reader.round(in:boxes) == .known(2),terms==["now":[1.25],"next":[2],"picks":[1]],
              Reader.round(in:boxes+[["t":"Round 3"]]) == .ambiguous,
              Reader.round(in:[["t":"Round 2.5"]]) == .ambiguous else {throw Failure(message:"OCR terms")}
        let json=String(decoding:try JSONSerialization.data(withJSONObject:terms),as:UTF8.self)
        try await js("""
          window.overlayStatus('Connected');
          window.fakeRows=C.readText(testOffer,roster).cards.map(card=>{
            card.ppg=Number(C.findPlayer(roster,card.name,card.era).ppg.toFixed(1));
            const r=C.analyze(roster,card,22.5);
            return {card,line:22.5,...r.exact,estimate:r.assessment.rate};
          });
          window.liveFrame(fakeRows,2,false,\(json));
          check(!$('liveStep').textContent&&$('liveBasis').textContent==='Typical 1/10'&&
            $('liveCash').hidden&&noVerdict('liveStep'),'1/10 live');
        """)
        try await snapshot("free-live")
        try await js(#"""
          const more="Al Jefferson 2010-15\nAndre Iguodala 2005-10\nAndre Miller 2000-05\nAndrew Bogut 2005-10\nAndrew Wiggins 2015-20\nAnfernee Simons 2020-25\nAnthony Davis 2010-15\nAustin Reaves 2020-25\nBen Gordon 2005-10";
          const make=card=>{
            card.ppg=Number(C.findPlayer(roster,card.name,card.era).ppg.toFixed(1));
            const r=C.analyze(roster,card,22.5);
            return {card,line:22.5,...r.exact,estimate:r.assessment.rate};
          };
          window.allRows=[...fakeRows,...C.readText(more.split('\n').map(v=>v+' Med Avg High').join('\n'),roster).cards.map(make)];
          window.full=()=>liveFrame(allRows,2,false,{now:[1.25],next:[2],picks:[1]});
          window.steady=()=>{full();full();full();};
          full();
          // One frame is not a steady read: the need line waits.
          check(noVerdict('liveStep')&&!$('liveStep').textContent&&$('liveCash').hidden,'one frame of 10 waits');
          check(!$('liveRows').innerText.includes('Est'),'no Est on live rows with the switch off');
          steady();
        """#)
        try await until("liveGo()","need line after a steady read")
        try await js(#"""
          check($('liveCash').innerText==='Holding $6.25 · Play safe needs 61%+',$('liveCash').innerText);
          check(!$('liveStep').textContent&&!$('liveBasis').textContent&&noVerdict('liveStep'),'need line only');
          check($('liveKey').textContent==='★ Best Typical   ◆ ≤2 pts','live key');
          click('liveMath');
          const math=$('stepEquation').innerText;
          check(math.includes('Holding $6.25. Play safe needs 61%+. Max EV needs 47%+.')&&
            math.includes('One step only: $6.25 ÷ $10 = 62.5%. This ignores later rounds.')&&
            math.includes('Typical matched live round 2-4 results')&&
            $('sheet').innerText.includes('Al Harrington')&&$('sheet').innerText.includes('Ben Gordon')&&
            (math.match(/Typical [0-9]+% · (below need|at or above need)/g)||[]).length===10&&
            !$('sheet').innerText.includes('Suppose p equals'),'live need math');
          click('close');
        """#)
        try await snapshot("need-line")
        try await js("""
          const block=label=>check($('liveCash').hidden&&noVerdict('liveStep'),'live gate '+label);
          clearLive();liveFrame(allRows,2,false,{});block('no labels');
          check($('liveStep').textContent.includes('Pick count missing'),'no labels');
          liveFrame(allRows,2,false,{picks:[-1]});steady();block('unclear count');
          clearLive();steady();liveFrame(allRows,2,false,{picks:[2]});block('two picks');
          steady();block('sticky');
          check($('liveStep').textContent.includes('Conflicting'),'sticky contradiction');
          reviewing=true;overlayEnded();
          check(!needLine('step')&&noVerdict('step')&&$('step').innerText.includes('Conflicting'),'review gate');
          click('reset');click('return');overlayStatus('Connected');
          steady();
        """)
        try await until("liveGo()","valid fresh batch")
        print("Live missing, unknown, conflicting, later clean page, stop and review, reset and revalidation passed")
        try await js("""
          const hidden=label=>check($('liveCash').hidden&&noVerdict('liveStep'),label);
          full();check(liveGo(),'repeat capture keeps the need line');
          liveFrame([],2,false);
          hidden('stale empty capture');check($('liveScenario').hidden,'empty capture');
          liveFrame(fakeRows,2,false);
          check($('liveBasis').textContent==='Typical 1/10'&&$('liveCash').hidden&&
                $('liveRows').querySelectorAll('[data-rank]').length===1,'no stale aggregate');
          steady();liveFrame([{...allRows[0],line:23.5}],2,false);
          hidden('line glitch');
          liveFrame(fakeRows,2,false);hidden('stale line cannot bring the need line back');
          steady();overlayStatus('Connected · Waiting for cards');
          hidden('pending capture');check($('liveScenario').hidden,'paused');
          steady();liveFrame(allRows,3,false);
          hidden('round change');
          steady();click('liveEst');
          check($('liveKey').textContent==='★ Best Est   ◆ ≤5 pp'&&
            [...$('liveRows').querySelectorAll('.liveRow')].every(row=>row.innerText.includes('Est ')),'Est only with its switch on');
          const replaceOne=patch=>liveFrame([{...allRows[0],...patch},...allRows.slice(1)],2,false);
          replaceOne({estimate:null});
          check($('liveBasis').textContent==='Est 9/10'&&noVerdict('liveStep'),'missing Est');
          click('liveEst');
          check(!$('liveRows').innerText.includes('Est'),'Est off again');
          replaceOne({n:0,over:0,rate:null,estimate:null,reason:'0 matches'});
          check($('liveBasis').textContent==='Typical 9/10'&&$('liveRows').querySelector('.liveRow[data-slot="0"]').innerText.includes('0 matches'),'no matched games');
          for(const bad of [{n:3,over:9},{rate:NaN},{estimate:1.25},{stale:true},{eligible:false},{mismatch:true}]){
            steady();replaceOne(bad);replaceOne(bad);replaceOne(bad);hidden('ineligible '+JSON.stringify(bad));
            check($('liveBasis').textContent==='Typical 9/10'&&$('liveRows').querySelector('.liveRow[data-slot="0"]').innerText.includes('Invalid'),'bad eligibility');
          }
          steady();clearLive();hidden('reset');
          check($('liveScenario').hidden&&!$('liveRows').innerText,'reset isolation');
          steady();liveFrame([],2,true);hidden('results');
          check(!liveCards.length,'results cleared');
          steady();window.dispatchEvent(new Event('pagehide'));hidden('page hidden');
          clearLive();
        """)
        try await js("""
          window.feedAnchor=ppg=>{
            const first={...allRows[0],card:{...allRows[0].card,ppg}};
            first.estimate=C.analyze(roster,first.card,22.5).assessment.rate;
            liveFrame([first,...allRows.slice(1)],2,false,{picks:[1]});
          };
          window.basePPG=allRows[0].card.ppg;
          for(const terms of [{picks:[-1]},{picks:[2]},{picks:[1,2]},{picks:[1],now:[1.5]}]){
            for(const rows of [[],[{...allRows[0],card:{...allRows[0].card,pid:0}}]]){
              clearLive();liveFrame(fakeRows,3,false,{picks:[1]});
              liveFrame(rows,2,false,terms);
              overlayStatus('Connected · Waiting for line and cards');
              overlayStatus('Connected · Reading Chalkboard…');
              steady();
              check($('liveCash').hidden&&noVerdict('liveStep')&&/no comparison|unavailable/.test($('liveStep').textContent),
                'empty restriction '+JSON.stringify(terms)+' '+rows.length+': '+$('liveStep').textContent);
            }
          }
          clearLive();full();click('liveMath');
          let old=liveGeneration;invalidateLive(old+1);
          liveFrame(allRows,2,false,{picks:[1]},old);
          check(paused&&!sheet.open&&$('liveRows').hidden&&$('reviewLive').disabled&&
            $('liveCash').hidden&&!$('liveStep').textContent,'stale publication');
          full();check(noVerdict('liveStep')&&$('liveCash').hidden,'a fresh generation waits for a steady read');
          clearLive();click('liveEst');feedAnchor(basePPG);
          check($('liveRows').querySelector('.liveRow[data-slot="0"]').innerText.includes('Est '+pct(liveCards[0].estimate))&&
            !$('liveStep').textContent.includes('Check PPG'),'Est with the PPG');
        """)
        try await snapshot("anchor-valid")
        try await js("""
          feedAnchor(null);
          check(liveCards[0].card.ppg===basePPG&&!liveCards[0].checkPPG,'one frame without the PPG');
          clearLive();feedAnchor(null);
          check($('liveStep').textContent.includes('Check PPG')&&$('liveCash').hidden&&
            !$('liveRows').querySelector('.liveRow[data-slot="0"]').dataset.rank&&$('liveRows').querySelector('.liveRow[data-slot="0"]').innerText.includes('Est —')&&
            !liveCards[0].card.ppg,'lost PPG');
        """)
        try await snapshot("anchor-lost")
        try await js("""
          reviewing=true;overlayEnded();
          check($('step').innerText.includes('Check PPG')&&noVerdict('step')&&!needLine('step')&&!cards[0].ppg,'PPG review');
          click('reset');click('return');overlayStatus('Connected');
          full();window.typical0=$('liveRows').querySelector('.liveRow[data-slot="0"]').querySelector('.typical').textContent;
          click('liveEst');
          for(const p of [null,45,basePPG+0.1]){
            // A changed PPG conflicts for a frame. A missing or unsuitable one stays.
            clearLive();if(p===basePPG+0.1)feedAnchor(basePPG);else {feedAnchor(p);feedAnchor(p);}feedAnchor(p);
            check($('liveStep').textContent.includes('Check PPG')&&$('liveCash').hidden&&noVerdict('liveStep'),'missing or conflicting PPG '+p);
            click('liveEst');
            check($('liveRows').querySelector('.liveRow[data-slot="0"]').querySelector('.typical')?.textContent===typical0&&
              !$('liveStep').textContent.includes('Check PPG')&&$('liveCash').hidden,'Typical keeps its value '+p);
            click('liveEst');
          }
          feedAnchor(basePPG);
          check(!$('liveStep').textContent.includes('Check PPG')&&noVerdict('liveStep'),'PPG restored');
          click('liveEst');clearLive();
        """)
        print("Header-only, filtered, retried and stale generations, PPG loss and Typical without the PPG passed")
        try await js("""
          const send=(row,round=2)=>window.liveFrame([row],round,false,{picks:[1]});
          const bad=[{n:3,over:9},{rate:1.25},{rate:NaN},{estimate:Infinity},{estimate:-.1},{estimate:1.25},
            {rate:.6,n:10,over:6},{rate:.5},{estimate:.71}];
          click('liveEst');
          for(const change of bad){
            send({...fakeRows[0],...change});
            check(!$('liveRows').querySelector('[data-rank]')&&$('liveBasis').textContent==='Est 0/10'&&noVerdict('liveStep')&&
              /Invalid|mismatch/.test($('liveRows').innerText),'accepted '+JSON.stringify(change));
          }
          send(fakeRows[0]);
          check($('liveRows').innerText.includes(pct(fakeRows[0].estimate))&&
            $('liveBasis').textContent==='Est 1/10','restored Est');
          window.liveFrame([],2,false);
          click('liveEst');check($('liveScenario').hidden,'paused stale score');
          send(fakeRows[0],0);
          check($('liveStep').textContent.includes('unknown'),'round missing');
          window.liveFrame(fakeRows,2,false,{now:[1.25],next:[2.5]});
          check($('liveStep').textContent.includes('unavailable'),'changed gross schedule');
          send(fakeRows[0],3);
          check(liveRound===3&&$('liveBasis').textContent==='Typical 1/10'&&!$('liveStep').textContent,'different round');
          window.liveFrame([],3,true);
          check($('liveScenario').hidden&&!$('liveRows').innerText,'result isolation');
          window.overlayEnded();
        """)
        try await js("""
          click('dashboard');showBoard(boards[3]);change('offerRound','2');
          check(needLine('step'),'need line before reload');
        """)
        lens.loadPanel()
        for _ in 0..<300 {
            if lens.panelState != .loading {break}
            try await Task.sleep(for:.milliseconds(50))
        }
        guard lens.web !== view,lens.panelState == .ready,
              try await lens.web.evaluateJavaScript("""
              !$('offerRound').value&&!cards.length&&!liveCards.length&&
                !/Favors|needs [0-9]+%/.test($('step').textContent)&&!$('confirmOffers')&&!$('confirmLive')
              """) as? Bool == true else {throw Failure(message:"stale restart")}
        print("Reload, need line by rung and mode, changed payout, 1/10, 9/10, 10/10 and invalid current offers passed")
        window.orderOut(nil)
        print("Production compact board, minimum size, History isolation, Free terms, invalid inputs, live frames and reset passed")
    }
}
