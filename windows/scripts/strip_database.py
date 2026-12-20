"""The friends' Database page: the Mac share recipe for Chalkboard.html.

  python3 -I strip_database.py <Chalkboard.html from research.py> <out.html>

Removes the Saved rounds view and its records (the owner's runs, picks and
results), keeps every player's game log with its source label replaced by
"Tracked", and drops the sentences about the owner's revealed cards. Checked:
on the v1.14.2 personal page it gives the v1.14.2 share page byte for byte.
Every replacement must match exactly once."""
import base64
import gzip
import json
import re
import sys
from pathlib import Path


def put(s, old, new):
    assert s.count(old) == 1, (s.count(old), old[:90])
    return s.replace(old, new)


def strip(page):
    s = put(page, '<p>The game log and saved rounds include scores, revealed targets and later games. Opening the database will show these results.</p>',
            '<p>The game log includes scores and later games. Opening the database will show these results.</p>')
    s = put(s, '<button data-view="rounds">Saved rounds</button>', '')
    i = s.index('<div id=rounds hidden>\n<h1>Saved rounds</h1>')
    j = s.index('A dash means unknown.</p>\n</div>', i) + len('A dash means unknown.</p>\n</div>')
    s = s[:i] + '<div id=rounds hidden></div>' + s[j:]
    s = put(s, '<option value="">All tracked</option><option>Observed card</option><option>Revealed game</option><option>Earlier research</option><option>Requested example</option>',
            '<option value="">All tracked</option>')
    s = put(s, ' Across 279 revealed cards, minutes agreed on 279, pace on 203, defense on 263 and all three on 191.', '')
    s = put(s, '<p>This roster separates observed cards, reveals without pre-round cards, earlier research and requested examples. Other potential scorers have no game logs in this database. The log uses',
            '<p>This roster separates tracked logs from league summaries. The log uses')
    s = put(s, " if(id==='rounds')drawRecords()\n", '\n')
    i = s.index('function drawRecords(){')
    end = "for(const id of ['logScope','logKind','roundFilter','logQuery'])$(id).oninput=drawRecords\n"
    j = s.index(end, i) + len(end)
    s = s[:i] + s[j:]
    s = put(s, " for(let i=1;i<=8;i++)$('roundFilter').add(new Option('Round '+i,i))\n", '\n')
    # The owner's records go; the count of games in the log stays.
    review = re.search(r'(<script type=application/json id=review>)(.*?)(</script>)', s, re.S)
    data = json.loads(review.group(2))
    s = s[:review.start(2)] + json.dumps({'games': data['games'], 'records': []}, separators=(',', ':')) + s[review.end(2):]
    # Game logs: the same rows, one source label for every player era.
    found = re.findall(r"const raw=atob\('([A-Za-z0-9+/=]+)'\)", s)
    assert len(found) == 1
    payload = json.loads(gzip.decompress(base64.b64decode(found[0])))
    for player in payload:
        player[5] = 'Tracked'
    encoded = base64.b64encode(gzip.compress(json.dumps(payload, separators=(',', ':')).encode(), mtime=0)).decode()
    s = put(s, "atob('" + found[0] + "')", "atob('" + encoded + "')")
    for trace in ['Saved rounds', 'Observed card', 'Revealed game', 'revealed cards', 'live-2026', 'playtest']:
        assert trace not in s, trace
    return s


if __name__ == '__main__':
    source, out = map(Path, sys.argv[1:3])
    Path(out).write_text(strip(source.read_text(encoding='utf-8')), encoding='utf-8')
