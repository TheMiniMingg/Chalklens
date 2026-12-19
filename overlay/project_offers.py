"""Make a one-time, outcome-free projection of existing local card logs.
Never run this as part of scoring, app startup or a regular build.
"""
import csv
from collections import defaultdict
import hashlib
import io
import json
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[1]
SOURCES = {
    'S35': 'Chalk-Lens-1.11.2-Simulated-35-2026-12-16/observation_log.csv',
    'P01': 'Chalk-Free-Pilot-20-2026-12-16-Working/preliminary/P01/preliminary_log.csv',
    'Series': 'Chalk-Selected-Events/data/offers.csv',
    'V11': 'ChalkPlaytestsLocal/v11/observations.csv',
    'manual': 'ChalkPlaytestsLocal/v11/manual_replay.csv',
    'notes': 'ChalkPlaytestsLocal/v11/lens_display_notes.csv',
}


def project(inputs):
    groups = {}
    def board(source, run, rnd, line):
        key = source, run, int(rnd)
        b = groups.setdefault(key, dict(source=source, run=run, round=int(rnd), line=float(line), offers=[]))
        assert b['line'] == float(line)
        return b['offers']

    def offer(rows, ref, name, hits, n, est='', note='', **fields):
        assert bool(hits) == bool(n)
        if n:
            assert 0 <= int(hits) <= int(n) and int(n) > 0
        if est and est != 'NA':
            assert 0 <= float(est) <= 100
        # Keep the literal reported percent and the fraction separate.
        rows.append(dict(ref=ref, name=name, over=int(hits) if hits else None,
                         n=int(n) if n else None, est=est, note=note, **fields))

    for source in ['S35', 'P01']:
        reads = defaultdict(list)
        for r in inputs[source]:
            if r['event_type'] in ('initial_read', 'reread') and r['player_label']:
                reads[r['board_id'], r['player_label']].append(' '.join(filter(None, [
                    r['event_type'].replace('_',' '), r['event_id'], r['warnings'],
                    'Est ' + r['est_pct'] if r['est_pct'] else ''])))
        for r in inputs[source]:
            if r['event_type'] != 'offer':
                continue
            assert r['history_display'] == r['history_successes'] + '/' + r['history_sample']
            assert re.fullmatch(r'20[012][05][–-](20)?\d\d', r['era'])
            rows = board(source, r['session_id'], r['round'], r['strict_over_line'])
            note = ' · '.join(filter(None, [r['warnings'], *reads[r['board_id'], r['player_label']]]))
            offer(rows, r['event_id'], r['player_label'], r['history_successes'], r['history_sample'],
                  r['est_pct'], note, era=int(r['era'][:4]), ppg=float(r['ppg']),
                  pace=r['pace'], defense=r['defense'], minutes=r['minutes_band'],
                  position=r['original_position'], order=r['transcription_order'], version=r['app_version'],
                  logged=r['recorded_at'])

    for r in inputs['Series']:
        rows = board('Series', r['run'], r['round'], r['strict_over'])
        assert r['history'] in ('?', r['successes']+'/'+r['sample'])
        offer(rows, r['offer_id'], r['player'], r['successes'], r['sample'], r['est_pct'], r['note'])

    def key(r):
        return r['run_id'], r['round'], r['player_id']
    manual = {key(r): r for r in inputs['manual']}
    notes = {key(r): r for r in inputs['notes']}
    for i, r in enumerate(inputs['V11'], start=2):
        # Exclude reveal-only identities and partial rows lacking a pre-pick card.
        if not r['run_id'].startswith('free') and r['clean_pre_pick'] != '1':
            continue
        rows = board('V11', r['run_id'], r['round'], r['line'])
        note = notes.get(key(r), {})
        logs = manual.get(key(r), {})
        badge = logs.get('badge_as_logged', '')
        label = logs.get('local_label', '')
        offer(rows, 'V11 row '+str(i), r['player'], r['overs'], r['sample'],
              note=note.get('display_note','') or (badge if not r['overs'] else ''),
              rawBadge=badge, label=label, version='1.9.1 build 10' if '1.9.1 build 10' in label else '',
              era=int(r['era']) if r['era'] else None,
              pid=int(r['player_id']) if r['player_id'] else None,
              ppg=float(r['card_ppg']) if r['card_ppg'] else None,
              pace=r['app_pace'], defense=r['app_defense'], minutes=r['app_minutes'],
              display=r['displayed_pct'], badge=note.get('badge_pct',''), panel=note.get('panel_pct',''),
              reading=r['reading'], order=r['log_order'], position=r['slot'])
    for b in groups.values():
        assert 1 <= len(b['offers']) <= 10
        b['offers'].sort(key=lambda a: int(a.get('position') or a.get('order') or 0))
    return list(groups.values())


def snapshot():
    inputs, manifest = {}, {}
    for name, path in SOURCES.items():
        raw = (ROOT.parent / path).read_bytes()
        manifest[name] = dict(path=path, sha256=hashlib.sha256(raw).hexdigest())
        inputs[name] = list(csv.DictReader(io.StringIO(raw.decode('utf-8-sig'))))
    boards = project(inputs)
    return dict(sources=manifest, boards=boards)


if __name__ == '__main__':
    result = snapshot()
    for key in SOURCES:
        group = [b for b in result['boards'] if b['source'] == key]
        print(key, len(group), sum(len(b['offers']) for b in group))
    with (ROOT/'history/offers.json').open('x') as file:
        json.dump(result, file, separators=(',', ':'), ensure_ascii=False)
