"""Strip the owner's recorded boards from overlay-data.json for the Windows app.

The same recipe as the Mac share copy (Chalk/ChalkLens-1.14.4-share/prepare.py,
clean()): the three recorded boards become one made-up example of ten 2020-25
players; every other key is copied unchanged. Writes the same bytes the Mac
share copy has.

usage: python3 -I strip_data.py IN_OVERLAY_DATA OUT_OVERLAY_DATA
"""
import json
import sys
from pathlib import Path


def inline(raw):
    return json.dumps(raw, separators=(',', ':')).replace('<', r'\u003c')


def strip(data):
    assert set(data) == {'shootingSources', 'roster', 'boards', 'thresholds', 'nbaDefense', 'trueMinutes', 'candidates'}
    cards = []
    for p in sorted(data['roster'], key=lambda p: (p['id'], p['era'])):
        if p['era'] != 2020:
            continue
        scores = [g[4] for g in p['games'] if g[11] == 'RS']
        cards.append(dict(pid=p['id'], era=2020, name=p['name'], ppg=round(sum(scores)/len(scores), 1),
                          pace='Med', minutes='High', defense='Avg'))
        if len(cards) == 10:
            break
    assert len(cards) == 10
    data['boards'] = {'1': {'line': 19.5, 'cards': cards}}
    return data


if __name__ == '__main__':
    source, target = map(Path, sys.argv[1:3])
    target.write_text(inline(strip(json.loads(source.read_text()))))
