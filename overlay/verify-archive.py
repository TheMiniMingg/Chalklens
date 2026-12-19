"""Verify each bundled archive member against its pinned Git object."""
import gzip
import hashlib
from pathlib import Path
import subprocess
from zipfile import ZipFile
from history import REVISION

root = Path(__file__).resolve().parents[1]
app = root/'build/ChalkLens.app/Contents/Resources'
snapshot = root/'history/league-tree.txt'
if snapshot.exists():
    if hashlib.sha256(snapshot.read_bytes()).hexdigest() != '4a13a4d9899c8259acacf4117001c8e520add90c24709bc24c052521bf8dae9c':
        raise ValueError('Wrong Git tree snapshot')
    tree = snapshot.read_text()
else:
    tree = subprocess.check_output(['/usr/bin/git','--no-replace-objects','ls-tree',REVISION+':history'],cwd=root,text=True)
expected = {row.split()[3]:row.split()[2] for row in tree.splitlines()}
names = {f'{year}.json.gz' for year in range(2001,2026)}
with ZipFile(app/'league.zip') as package:
    if set(package.namelist()) != names or len(package.namelist()) != 25:
        raise ValueError('Wrong season coverage')
    for name in sorted(names):
        blob = package.read(name)
        digest = hashlib.sha1(b'blob %d\0'%len(blob)+blob).hexdigest()
        if expected[name] != digest or not gzip.decompress(blob):
            raise ValueError(name)
print('Verified all 25 seasons, 2001–2025, gzip integrity and Git blobs at',REVISION)
