"""Verify sealed bytes without executing either app or evaluating historical records."""
import hashlib, json, plistlib, subprocess, tempfile, zipfile
from pathlib import Path
from html.parser import HTMLParser
def sha(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()
def files(p):
    return {f.relative_to(p).as_posix():sha(f) for f in sorted(p.rglob('*')) if f.is_file()}
def verify(app):
    subprocess.run(['codesign','--verify','--deep','--strict','--verbose=2',app],check=True)
    return files(app)
def archive(p):
    return p.read_bytes().split(b'<script type="application/json" id="evaluations">')[1].split(b'</script>')[0]
class Markup(HTMLParser):
    def __init__(self):
        super().__init__()
        self.ids=set()
    def handle_starttag(self,tag,attrs):
        key=dict(attrs).get('id')
        if key:
            assert key not in self.ids, key
            self.ids.add(key)
base=Path('../ChalkLens-1.13.4')
bundle=Path('build/ChalkLens.app')
package=Path('build/ChalkLens-1.13.5-23.zip')
assert sha(base/'checks/pin.sha256')=='60c392f3b3bbc9ec5cc4b156adf01dbece8240ef54ad455abde7dea52a488f4b'
assert sha(base/'build/ChalkLens-1.13.4-22.zip')=='2ffd1713f1480b2f39aa921f602393b782deb4e81889a2853d05b25de7ebf47d'
prior=verify(base/bundle)
new=verify(bundle)
assert new.keys()==prior.keys()
changed=[p for p in new if prior[p]!=new[p]]
assert changed==['Contents/Info.plist','Contents/MacOS/ChalkLens','Contents/Resources/ChalkLens.html' , 'Contents/_CodeSignature/CodeResources'],changed
info=plistlib.loads((bundle/'Contents/Info.plist').read_bytes())
assert [info[k] for k in ('CFBundleIdentifier','CFBundleShortVersionString','CFBundleVersion')]==['design.minime.chalklens.workspace1135','1.13.5','23']
print('Manifest keys match. Files changed including signature:',changed)
page=bundle/'Contents/Resources/ChalkLens.html'
ledger=archive(page)
assert ledger==archive(base/page)==Path('build/evaluations.json').read_bytes()
for f in ['model.cjs','journal.cjs','history.py','Scoring.swift','Launcher.swift','runs.js','SessionRuns.swift','ChalkboardWindow.swift']:
    assert sha(base/'overlay'/f)==sha(Path('overlay')/f),f
assert (base/'overlay/review.js').read_text().replace("version:'1.13.4'", "version:'1.13.5'")==Path('overlay/review.js').read_text()
print('Same model, scoring, journal, History helper, launcher/store, review.js apart from version, Runs and source verification')
print('Identical inline evaluation SHA-256',hashlib.sha256(ledger).hexdigest())
markup=Markup()
markup.feed(page.read_text())
assert {'homeRuns','boardRuns','liveRuns','homeHistory','pastView','sheet'}<=markup.ids
print('Static markup unique IDs',len(markup.ids))
with tempfile.TemporaryDirectory(dir='build') as d:
    with zipfile.ZipFile(package) as z:
        assert z.testzip() is None
        assert {f.filename for f in z.infolist() if not f.is_dir()}=={'ChalkLens.app/'+n for n in new}
    subprocess.run(['unzip','-qq',package,'-d',d],check=True)
    assert verify(Path(d)/bundle.name)==new
print('Verified ZIP CRC, file set, byte equality and strict signature of extracted app')
out=Path('checks')
(out/'bundle-diff.json').write_text(json.dumps(dict(changed=changed,old=prior,new=new),indent=2)+'\n')
(out/'artifacts.sha256').write_text(''.join(f'{sha(f)}  {f}\n' for f in [package]+[bundle/n for n in new]))
print('Bundle files',len(new),'ZIP SHA-256',sha(package))

# Inspect the production connections outside the synchronous probes.
def between(path,a,b):
    s=path.read_text()
    return s[s.index(a):s.index(b,s.index(a))]
def overlay(path):
    return between(path/'overlay/Overlay.swift','private func changed(', 'private func showHint(')
def invalidate(path):
    return between(path/'overlay/Lens.swift','private func invalidateFrame()', 'private func sendRuns(')
old=overlay(base)
new=overlay(Path('.'))
assert old.index('self.analyze(boxes)')<old.index('setClock(')
assert new.index('setClock(')<new.index('self.analyze(boxes)')
assert new.index('setClock(acceptedBoxes')<new.index('self.analyze(enlarged)')
assert 'self.clockRecovery==nil' in new and 'frames.stamp==token' in new
assert 'Reading Chalkboard' not in new+invalidate(Path('.'))
assert 'frameGeneration+=1' in invalidate(base) and 'NSView(frame:web.bounds)' in invalidate(base)
clear=invalidate(Path('.'))
assert clear.index('guard let generation=presentation.invalidate()')<clear.index('NSView(frame:area)')
assert 'self.frameGeneration==generation' in clear and 'window.invalidateLive(generation)' in clear
assert 'presentation.publish(hasMarks:!marks.isEmpty)' in Path('overlay/Lens.swift').read_text()
assert 'else if !waitingForCards' in new
print('PASS source wiring, build 22 full cover path and late clock, build 23 armed clear, idle guard, generation acknowledgement, early and bounded crop clock')
