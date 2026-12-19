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
base=Path('../ChalkLens-1.13.3')
bundle=Path('build/ChalkLens.app')
package=Path('build/ChalkLens-1.13.4-22.zip')
assert sha(base/'checks/pin.sha256')=='56efedb625cc4012a0156cda2ddd56095270b77df14966b34d49722eb40e14e1'
assert sha(base/'build/ChalkLens-1.13.3-21.zip')=='58e4f65f209f2c131c106337fc79ef3c669d4ce82f1b2922f49ede1a1bcc3911'
prior=verify(base/bundle)
new=verify(bundle)
assert new.keys()==prior.keys()
changed=[p for p in new if prior[p]!=new[p]]
assert changed==['Contents/Info.plist','Contents/MacOS/ChalkLens','Contents/Resources/ChalkLens.html','Contents/Resources/Chalkboard.html','Contents/_CodeSignature/CodeResources'],changed
info=plistlib.loads((bundle/'Contents/Info.plist').read_bytes())
assert [info[k] for k in ('CFBundleIdentifier','CFBundleShortVersionString','CFBundleVersion')]==['design.minime.chalklens.workspace1134','1.13.4','22']
print('Manifest keys match. Files changed including signature:',changed)
page=bundle/'Contents/Resources/ChalkLens.html'
ledger=archive(page)
assert ledger==archive(base/page)==Path('build/evaluations.json').read_bytes()
for f in ['model.cjs','journal.cjs','history.py','Scoring.swift','Launcher.swift','runs.js','SessionRuns.swift','ChalkboardWindow.swift']:
    assert sha(base/'overlay'/f)==sha(Path('overlay')/f),f
assert (base/'overlay/review.js').read_text().replace("version:'1.13.3'", "version:'1.13.4'")==Path('overlay/review.js').read_text()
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
