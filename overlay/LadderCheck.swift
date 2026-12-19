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
              return [innerWidth,innerHeight,$('scroller').clientHeight,$('step').innerText,$('liveStep').innerText];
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
        try await js("click('dashboard');")
        try await Task.sleep(for:.milliseconds(250))
        window.orderFrontRegardless()
        try await js(#"""
          const raw=boards[3].cards.map(c=>c.name+' '+c.era+'-'+(c.era+5)+' '+c.pace+' '+c.defense+' '+c.minutes).join('\n');
          window.tryTerms=text=>window.lensResult({text:'Round 2 CASH OUT 1.25X Next payout 2X '+text+'\nLine 15.5\n'+raw});
          for(const [phrase,allowed] of [['Pick 1+',false],['Pick 1 & 2',false],['Pick 1 then 2',false],
            ['Make 1 pick 2 required',false],['Make 2 picks',false],['Choose 2 players',false],['Make one pick',true],
            ['Select a player',true],['Make TWO picks',false],['Make ? picks',false],['Pick 1/2',false],
            ['Select a player Make 2 picks',false],['Make 1 pick',true],['',false]]){
            click('reset');tryTerms(phrase);
            check(cards.length===10,'ten offers '+phrase);
            check($('confirmOffersLabel').hidden===!allowed,'confirmation gate '+phrase);
            click('confirmOffers');
            check($('step').innerText.includes('Favors climb')===allowed,'result '+phrase);
          }
          click('reset');tryTerms('Make 2 picks');tryTerms('Select a player');
          check($('confirmOffersLabel').hidden&&$('step').innerText.includes('Conflicting'),'two imported pages');
          click('plus');change('offerRound','2');
          check($('confirmOffersLabel').hidden&&$('step').innerText.includes('Conflicting'),'cannot edit away requirement');
          click('reset');tryTerms('Make 2 picks');
          check($('step').innerText.includes('Multiple picks'),'blocked summary');
        """#)
        try await snapshot("import-blocked")
        print("Packaged import: 14 wording cases, conflicting pages and line edit passed")
        try await js("click('reset');")
        try await js(#"""
          check(innerWidth===356,'production board size');
          window.testOffer='Round 2\nLine 22.5\nCASH OUT 1.25X\nSELECT A PLAYER\nNext payout 2X\nAl Harrington 2005-10 Med Avg High';
          window.lensResult({text:testOffer});
          check(line===22.5 && $('step').innerText.includes('Incomplete · H 1/10 · no comparison'),$('step').innerText);
          check(!$('basis').innerText.includes('$6.25 / $10'),'partial gross comparison withheld');
          click('dismiss');
        """#)
        try await snapshot("partial")
        try await js(#"""
          window.lensResult({text:testOffer+'\nPaul Pierce 2000-05 Fast Weak High\nAnthony Edwards 2020-25 Slow Elite High\nDamian Lillard 2020-25 Fast Weak High\nAllen Iverson 2005-10 Slow Elite High'});
          click('dismiss');
          const marks=[...document.querySelectorAll('.quickCard')].map(x=>x.dataset.rank||'');
          check(marks.join(',')===',top,,,',JSON.stringify(marks));
          check($('step').innerText.includes('Incomplete')&&$('confirmOffersLabel').hidden,'5/10');
        """#)
        try await snapshot("within-five")
        try await js("""
          click('ladderMath');
          check(!$('stepEquation')&&!$('sheet').innerText.includes('Al Harrington')&&
            $('sheet').innerText.includes('no comparison'),'incomplete math withheld');
        """)
        try await snapshot("one-step")
        try await js("""
          click('close');
          change('sort','estimate');
          check($('step').innerText.includes('Est'),'Est comparison');
          click('pastView');
          check(!$('scenario').getClientRects().length,'History never used for offers');
          click('activeView');change('sort','slot');
          $('rows').querySelector('[data-index="1"]').click();click('edit');click('remove');
          check($('step').innerText.includes('Incomplete')&&$('confirmOffersLabel').hidden&&
            $('rows').innerText.includes('65.2%'),'remove leader without authorizing a partial board');
          click('reset');
          check(!$('scenario').getClientRects().length,'reset stale tips');
          showBoard(boards[3],'3');change('offerRound','2');
          check($('confirmOffersLabel').hidden&&$('step').innerText.includes('no comparison'),'example blocked');
          showBoard(boards[3]);change('offerRound','2');
          window.noVerdict=id=>!/(Favors|Break-even · top)/.test($(id).textContent);
          check(noVerdict('step')&&!$('confirmOffersLabel').hidden,'10, unconfirmed');
          click('confirmOffers');
          check($('step').innerText.includes('Favors climb'),'complete 10/10');
          change('offerRound','3');check(noVerdict('step')&&!$('confirmOffers').checked,'rung reset');
          click('confirmOffers');click('plus');check(noVerdict('step')&&!$('confirmOffers').checked,'line reset');
          showBoard(boards[3]);change('offerRound','2');click('confirmOffers');
          change('sample','six');check(noVerdict('step')&&!$('confirmOffers').checked,'sample reset');
          change('sample','rs');click('confirmOffers');click('pastView');
          click('activeView');check(noVerdict('step')&&!$('confirmOffers').checked,'History return reset');
          click('confirmOffers');window.lensResult({cancelled:true});
          check(noVerdict('step')&&!$('confirmOffers').checked,'capture reset');
          click('dismiss');click('confirmOffers');click('reset');
          check(noVerdict('step')&&!$('confirmOffers').checked,'board reset');
          showBoard(boards[3]);change('offerRound','2');
          window.expiredMs=0;
          const watchStep=new MutationObserver(()=>{
            if(!$('confirmOffers').checked&&noVerdict('step')){
              window.expiredMs=performance.now()-window.ackTime;
              watchStep.disconnect();
            }
          });
          watchStep.observe($('step'),{childList:true,subtree:true,characterData:true});
          window.ackTime=performance.now();click('confirmOffers');
          check($('rows').scrollHeight<=$('scroller').clientHeight+1,'ten cards fit default size');
        """)
        try await snapshot("ten")
        try await Task.sleep(for:.seconds(26))
        for _ in 0..<120 {
            if try await view.evaluateJavaScript("expiredMs>0") as? Bool == true {break}
            try await Task.sleep(for:.milliseconds(100))
        }
        let elapsed=try await view.evaluateJavaScript("expiredMs") as? Double ?? 0
        print("WebKit snapshot confirmation to visible decision removal",elapsed,"ms")
        guard elapsed>=29995 && elapsed<35000 else {throw Failure(message:"unexpected snapshot expiry")}
        try await js("check(!$('confirmOffers').checked&&noVerdict('step'),'snapshot expiry');click('confirmOffers')")
        window.setContentSize(NSSize(width:334,height:440))
        try await Task.sleep(for:.milliseconds(200))
        try await js("""
          change('sort','estimate');
          check(noVerdict('step')&&!$('confirmOffers').checked,'metric reset');
          check($('scroller').clientHeight>=90,'scroll height');
          $('scroller').scrollTop=9999;
          check($('rows').lastChild.getBoundingClientRect().bottom<=$('scroller').getBoundingClientRect().bottom+1,'last row');
        """)
        try await snapshot("minimum")
        try await js("""
          change('plan','other');
          check($('step').innerText.includes('unavailable'),'schedule');
          change('plan','guide');change('offerRound','1');
          check($('step').innerText.includes('No cash')&&$('basis').innerText.includes('unknown'),'entry');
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
          check($('liveStep').innerText.includes('Incomplete · H 1/10 · no comparison')&&
            noVerdict('liveStep')&&$('confirmLiveLabel').hidden,'1/10 live');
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
          full();
          check(noVerdict('liveStep')&&!$('confirmLiveLabel').hidden,'10 current offers remain conditional');
          click('confirmLive');
          check($('liveStep').innerText.includes('Favors cash · top H 60.0% < 62.5%'),$('liveStep').innerText);
          click('liveMath');
          check($('stepEquation').innerText.includes('62.5000%')&&$('stepEquation').innerText.includes('$6.00000')&&
            $('sheet').innerText.includes('Al Harrington')&&$('sheet').innerText.includes('60.0000% · Below'),'confirmed step math');
          click('close');
        """#)
        try await snapshot("confirmed")
        try await js("""
          const block=()=>check($('confirmLiveLabel').hidden&&!$('confirmLive').checked&&noVerdict('liveStep'),'live gate');
          clearLive();liveFrame(allRows,2,false,{});block();
          check($('liveStep').innerText.includes('Pick count missing'),'no labels');
          liveFrame(allRows,2,false,{picks:[-1]});full();block();
          clearLive();full();click('confirmLive');liveFrame(allRows,2,false,{picks:[2]});block();
          full();block();
          check($('liveStep').innerText.includes('Conflicting'),'sticky contradiction');
          reviewing=true;overlayEnded();
          check($('confirmOffersLabel').hidden&&noVerdict('step')&&$('step').innerText.includes('Conflicting'),'review gate');
          click('reset');click('return');overlayStatus('Connected');
          full();click('confirmLive');
          check(!noVerdict('liveStep'),'valid fresh batch');
        """)
        print("Live missing, unknown, conflicting, later clean page, stop and review, reset and revalidation passed")
        try await js("""
          const unconfirmed=label=>check(noVerdict('liveStep')&&!$('confirmLive').checked,label);
          full();unconfirmed('repeat capture');
          click('confirmLive');liveFrame([],2,false);
          unconfirmed('stale empty capture');check($('liveScenario').hidden,'empty capture');
          liveFrame(fakeRows,2,false);
          check($('liveStep').innerText.includes('Incomplete')&&$('confirmLiveLabel').hidden&&
                $('liveRows').querySelectorAll('[data-rank]').length===1,'no stale aggregate');
          full();click('confirmLive');liveFrame([{...allRows[0],line:23.5}],2,false);
          unconfirmed('line glitch');
          liveFrame(fakeRows,2,false);check($('confirmLiveLabel').hidden,'stale line cannot recover confirmation');
          full();click('confirmLive');overlayStatus('Connected · Waiting for cards');
          unconfirmed('pending capture');check($('liveScenario').hidden,'paused');
          full();click('confirmLive');liveFrame(allRows,3,false);
          unconfirmed('round change');
          full();click('confirmLive');click('liveEst');unconfirmed('metric change');
          click('confirmLive');check(!noVerdict('liveStep'),'10 valid estimates');
          const replaceOne=patch=>liveFrame([{...allRows[0],...patch},...allRows.slice(1)],2,false);
          replaceOne({estimate:null});unconfirmed('missing Est');
          check($('confirmLiveLabel').hidden&&$('liveBasis').innerText.includes('9/10'),'incomplete Est');
          click('liveEst');
          for(const bad of [{n:0,over:0,rate:null,estimate:null,reason:'0 matches'},{n:3,over:9},
            {rate:NaN},{estimate:1.25},{stale:true},{eligible:false},{mismatch:true}]){
            full();click('confirmLive');replaceOne(bad);unconfirmed('ineligible');
            check($('confirmLiveLabel').hidden&&$('liveStep').innerText.includes('Incomplete'),'bad eligibility');
          }
          full();click('confirmLive');clearLive();unconfirmed('reset');
          check($('liveScenario').hidden&&!$('liveRows').innerText,'reset isolation');
          full();click('confirmLive');liveFrame([],2,true);unconfirmed('results');
          check(!liveCards.length,'results cleared');
          full();click('confirmLive');window.dispatchEvent(new Event('pagehide'));unconfirmed('page hidden');
          clearLive();
        """)
        let ten=try String(contentsOfFile:"checks/ten.json",encoding:.utf8)
        try await js("""
          window.anchorRows=\(ten);
          window.feedAnchor=ppg=>{
            const first={...anchorRows[0],card:{...anchorRows[0].card,ppg}};
            first.estimate=C.analyze(roster,first.card,21.5).assessment.rate;
            liveFrame([first,...anchorRows.slice(1)],2,false,{picks:[1]});
          };
          for(const terms of [{picks:[-1]},{picks:[2]},{picks:[1,2]},{picks:[1],now:[1.5]}]){
            for(const rows of [[],[{...allRows[0],card:{...allRows[0].card,pid:0}}]]){
              clearLive();liveFrame(fakeRows,3,false,{picks:[1]});
              liveFrame(rows,2,false,terms);
              overlayStatus('Connected · Waiting for line and cards');
              overlayStatus('Connected · Reading Chalkboard…');
              full();click('confirmLive');
              check($('confirmLiveLabel').hidden&&noVerdict('liveStep'),'empty restriction');
            }
          }
          clearLive();full();click('confirmLive');click('liveMath');
          let old=liveGeneration;invalidateLive(old+1);
          liveFrame(allRows,2,false,{picks:[1]},old);click('confirmLive');
          check(paused&&!sheet.open&&$('liveRows').hidden&&$('reviewLive').disabled&&
            !$('confirmLive').checked&&!$('liveStep').textContent,'stale publication');
          full();check(noVerdict('liveStep'),'fresh generation still needs confirmation');
          clearLive();click('liveEst');feedAnchor(17.2);click('confirmLive');
          check($('liveStep').innerText.includes('62.4960% < 62.5000%'),'near boundary');
        """)
        try await snapshot("anchor-valid")
        try await js("""
          feedAnchor(null);
          check(liveCards[0].card.ppg===17.2&&!liveCards[0].checkPPG&&!$('confirmLiveLabel').hidden,'one frame without the PPG');
          clearLive();feedAnchor(null);click('confirmLive');
          check($('confirmLiveLabel').hidden&&$('liveStep').innerText.includes('Check PPG')&&
            !$('liveRows').firstChild.dataset.rank&&$('liveRows').firstChild.innerText.includes('Est —')&&
            !liveCards[0].card.ppg,'lost PPG');
        """)
        try await snapshot("anchor-lost")
        try await js("""
          reviewing=true;overlayEnded();click('confirmOffers');
          check($('step').innerText.includes('Check PPG')&&noVerdict('step')&&!cards[0].ppg,'PPG review');
          click('reset');click('return');overlayStatus('Connected');click('liveEst');
          for(const p of [null,45,17.3]){
            clearLive();if(p===17.3)feedAnchor(17.2);feedAnchor(p);click('confirmLive');
            check($('confirmLiveLabel').hidden&&noVerdict('liveStep'),'missing or conflicting PPG');
            click('liveEst');click('confirmLive');
            check($('liveStep').innerText.includes('83.3%'),'unchanged H');click('liveEst');
          }
          feedAnchor(17.2);
          check(!$('confirmLiveLabel').hidden&&noVerdict('liveStep'),'PPG restored unconfirmed');
          click('liveEst');clearLive();
        """)
        print("Header-only, filtered, retried and stale generations, 62.4960% PPG loss and separate H passed")
        try await js("""
          const send=(row,round=2)=>window.liveFrame([row],round,false,{picks:[1]});
          const bad=[{n:3,over:9},{rate:1.25},{rate:NaN},{estimate:Infinity},{estimate:-.1},{estimate:1.25},
            {rate:.6,n:10,over:6},{rate:.5},{estimate:.71}];
          click('liveEst');
          for(const change of bad){
            send({...fakeRows[0],...change});
            check(!$('liveRows').querySelector('[data-rank]')&&$('liveStep').innerText.includes('Incomplete · Est 0/10 · no comparison')&&
              /Invalid|mismatch/.test($('liveRows').innerText),'accepted '+JSON.stringify(change));
          }
          send(fakeRows[0]);
          check($('liveRows').innerText.includes(pct(fakeRows[0].estimate))&&
            $('liveStep').innerText.includes('Incomplete · Est 1/10 · no comparison'),'restored Est');
          window.liveFrame([],2,false);
          click('liveEst');check($('liveScenario').hidden,'paused stale score');
          send(fakeRows[0],0);
          check($('liveStep').innerText.includes('unknown'),'round missing');
          window.liveFrame(fakeRows,2,false,{now:[1.25],next:[2.5]});
          check($('liveStep').innerText.includes('unavailable'),'changed gross schedule');
          send(fakeRows[0],3);
          check(liveRound===3&&$('liveStep').innerText.includes('Incomplete · H 1/10 · no comparison'),'different round');
          window.liveFrame([],3,true);
          check($('liveScenario').hidden&&!$('liveRows').innerText,'result isolation');
          window.overlayEnded();
        """)
        try await js("""
          click('dashboard');showBoard(boards[3]);change('offerRound','2');click('confirmOffers');
          check(!noVerdict('step'),'confirmed before reload');
        """)
        lens.loadPanel()
        for _ in 0..<300 {
            if lens.panelState != .loading {break}
            try await Task.sleep(for:.milliseconds(50))
        }
        guard lens.web !== view,lens.panelState == .ready,
              try await lens.web.evaluateJavaScript("""
              !$('confirmOffers').checked&&!$('confirmLive').checked&&!$('offerRound').value&&
                !cards.length&&!liveCards.length&&!/Favors/.test($('step').textContent)
              """) as? Bool == true else {throw Failure(message:"stale restart")}
        print("Reload, confirmation reset, changed payout, 1/10, 9/10, 10/10 and invalid current offers passed")
        window.orderOut(nil)
        print("Production compact board, minimum size, History isolation, Free terms, invalid inputs, live frames and reset passed")
    }
}
