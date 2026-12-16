"""Run from the Chalk workspace. Supply a new, empty output directory."""
import csv, json, re, hashlib, sys, collections
from pathlib import Path
from decimal import Decimal, InvalidOperation
out=Path(sys.argv[1])
out.mkdir(exist_ok=True)
if any(out.iterdir()):raise SystemExit("Use a new empty directory")
def digest(p):return hashlib.sha256(p.read_bytes()).hexdigest()
def rows(p):
 with p.open(encoding='utf-8-sig',newline='') as f:return list(csv.DictReader(f))
def emit(name,data):
 with (out/name).open('w',newline='',encoding='utf-8') as f:
  w=csv.DictWriter(f,list(data[0]),lineterminator='\n');w.writeheader();w.writerows(data)
def idx(data,key):
 t=collections.defaultdict(list)
 for a in data:t[key(a)].append(a)
 return {k:v[0] for k,v in t.items() if len(v)==1}
def key(x):return x['run_id'],x['round'],x['player_id']
def rk(x):return key(x)[:2]
def equal(a,b):
 if b is None or not a:return False
 if str(b)==a:return True
 try:return Decimal(a)==Decimal(str(b))
 except InvalidOperation:return False
main=Path('Chalkboard')
local=Path('ChalkPlaytestsLocal')
v=local/'v11'
inputs=main/'inputs'
src=v/'observations.csv'
assert digest(src)=='20ef3a044942eb89677e83d240d5bd7e6131091d7227f416e1daf1b1044dde18'
original=rows(src)
assert len(original)==len(idx(original,key))==921
refs=[]
def table(label,p):
 refs.append(dict(role=label,bytes=p.stat().st_size,sha256=digest(p)))
 return rows(p)
table('v11 observations',src)
catalog={x['path']:x for x in table('v11 source catalog',v/'sources.csv')}
def verify(p):
 k=str(p.relative_to(main if p.is_relative_to(main) else local))
 assert k in catalog and catalog[k]['sha256']==digest(p) and int(catalog[k]['bytes'])==p.stat().st_size
for name in ('reveals','rounds','session_cards','cards'):verify(inputs/(name+'.csv'))
reveals=idx(table('recorded reveals',inputs/'reveals.csv'),key)
rounds=idx(table('recorded rounds',inputs/'rounds.csv'),lambda a:(a['run_id'],a['round']))
cards=idx(table('session cards',inputs/'session_cards.csv'),lambda a:(a['board'],a['round'],a['player_id']))
boards=idx(table('standalone boards',inputs/'cards.csv'),lambda a:(a['board'],a['round'],a['slot']))
manual=idx(table('v11 manual replay',v/'manual_replay.csv'),key)
vrounds=idx(table('v11 round index',v/'rounds.csv'),lambda a:(a['run_id'],a['round']))
cache={}
def pointer(ref):
 name,frag=ref.split('#')
 assert re.fullmatch(r'v(?:9|10|11)/evidence/(?:observations|raw-manifest)\.json',name)
 if name not in cache:
  p=local/name;verify(p)
  refs.append(dict(role=name.split('/')[0]+' structured report',bytes=p.stat().st_size,sha256=digest(p)))
  cache[name]=json.loads(p.read_text())
 a=cache[name]
 for t in frag.strip('/').split('/'):
  a=a[int(t)] if isinstance(a,list) else a[t]
 return a
ids='run_id round player_id observation_id'.split()
fields='line slot era card_ppg app_pace app_defense app_minutes picked winner_slot observed_points'.split()
data=[];trace=[]
for n,r in enumerate(original,1):
 a={k:r[k] for k in ids};a.update({k:'' for k in fields})
 tr=dict(row=n,run_id=r['run_id'],round=r['round'],player_id=r['player_id'])
 def take(k,val,reason):
  if equal(r[k],val):a[k]=r[k];tr[k]=reason
 def card(x,why):
  for k,q in zip(fields[:7],('line','slot','start','ppg','pace','defense','minutes')):
   take(k,x[q],why)
 rr=rounds.get(rk(r));m=manual.get(key(r))
 if rr:
  take('line',rr['line'],'logged_round')
  c=cards.get((rr['board'],r['round'],r['player_id']))
  if c and c['source']==r['card_source'] and c['source'] and c['name']==r['player']:card(c,'session_card')
 if r['run_id'].startswith('board-'):
  c=boards.get((r['run_id'].split('-')[-1],r['round'],r['slot']))
  if c and c['name']==r['player'] and r['source']=='inputs/cards.csv':card(c,'board_card')
 z=reveals.get(key(r))
 if z and z['observation_id']==r['observation_id'] and z['source']==r['source'] and z['source']:
  mode='frame' if z['source'].startswith('practice-') else 'session' if z['source'].startswith('inputs/sessions/') else 'image' if z['source'].startswith('image') else None
  if mode:
   if z['winner_slot']:take('winner_slot',z['winner_slot'],mode+'_panel')
   if r['pick_source'] and r['picked']=='1' and r['pick_order'] and z['pick_order']==r['pick_order']:take('picked','1',mode+'_pick')
   if not r['lookup_points'] and (z['winner_slot'] or r['result_source']):
    take('observed_points',z['points'],mode+('_panel' if z['winner_slot'] else '_result'))
 if m and m['card_source']==r['card_source'] and r['card_source'] and m['source']==r['source']:
  if '/evidence/' in r['card_source']:
   c=pointer(r['card_source'])
   if c.get('player',c.get('name')) in (m['name_as_logged'],r['player']):
    for k,q in [('card_ppg','ppg'),('app_pace','pace'),('app_defense','defense'),('app_minutes','minutes'),('era','era')]:
     take(k,c.get(q,c.get('displayed_ppg') if q=='ppg' else None),'manual_board')
    flag=next((c[k] for k in ('selected_before_reveal','selected','selected_pre_reveal') if k in c),None)
    if isinstance(flag,bool):take('picked',int(flag),'manual_choice')
    ctx=pointer(r['card_source'].rsplit('/',2)[0])
    take('line',ctx.get('line'),'manual_board')
    if r['result_source'] and not r['lookup_points'] and m['result_source']==r['result_source']:
     z=pointer(r['result_source'])
     if isinstance(z,dict) and (r['result_source'].startswith(r['card_source']+'/') or (c.get('card_id') and z.get('card_id')==c.get('card_id'))):
      take('observed_points',z.get('points'),'manual_panel' if 'panel' in r['result_source'] or r['winner_slot'] else 'manual_reveal')
  elif '.txt#' in r['card_source']:
   p=(main if r['card_source'].startswith('playtest/') else local)/r['card_source'].split('#')[0]
   if str(p) not in cache:
    verify(p);cache[str(p)]=True
    refs.append(dict(role='manual text '+str(sum(x['role'].startswith('manual text') for x in refs)+1),bytes=p.stat().st_size,sha256=digest(p)))
   if m['selection_list_order'] and m['pick_source']==r['pick_source'] and r['pick_source'] and m['picked']=='1':take('picked','1','manual_selection')
   if m['result_source']==r['result_source'] and r['result_source'] and not r['lookup_points'] and r['observed_points'] and re.search(r'(?i)(?:\b'+re.escape(r['observed_points'])+r'\s*(?:pts|points|point)\b|(?:pts|points)\D{0,5}'+re.escape(r['observed_points'])+r'\b)',m['raw_result']):
    take('observed_points',m['observed_points'],'transcribed_panel' if r['winner_slot'] or 'panel' in r['result_source'] else 'transcribed_result')
 for k in fields:
  if k not in tr:tr[k]='unknown' if not r[k] else 'withheld'
  if a[k]:assert a[k]==r[k]
 data.append(a);trace.append(tr)
emit('observations.csv',data)
emit('provenance.csv',[{k:t[k] for k in ['row','run_id','round','player_id']+fields} for t in trace])
emit('input-digests.csv',refs)
print([(k,sum(bool(x[k]) for x in data)) for k in data[0]])
print(collections.Counter(t['observed_points'] for t in trace))

rules={
'run_id':'Original local run key. Retained verbatim, including session-style keys.',
'round':'Original round identifier, part of the row key.',
'player_id':'Original numeric player linkage key. No roster or provider facts joined.',
'observation_id':'Original event key only where present. Never synthesized.',
'player':'Name may be normalized or roster-resolved. Retain player_id instead.',
'line':'Exact logged round, standalone board or structured manual round value.',
'slot':'Matched card slot only. Never substitute manual log position.',
'log_order':'Transcription sequence does not establish on-screen order.',
'picked':'Positive source-backed picks or explicit structured selection flags only. No negative inference.',
'pick_order':'Reported selection sequence cannot establish independent tap order.',
'winner_slot':'Exact input winner-panel position. Does not establish selection.',
'era':'Card start or era value on a matched source card only.',
'card_ppg':'Matched card display only. No archive substitution.',
'app_pace':'Matched card pace label only.',
'app_defense':'Matched card defense label only. No mapping from external ratings.',
'app_minutes':'Matched card minutes category only. Not historical box-score minutes.',
'hint_status':'Derived completeness classification.',
'card_source':'Private or machine-specific locator. Replaced with evidence classes.',
'clean_pre_pick':'Derived timing assertion lacks independent support.',
'source':'Raw evidence locator excluded. See provenance.',
'pick_source':'Raw choice locator excluded. See provenance.',
'result_source':'Raw result locator excluded. See provenance.',
'observed_points':'Recorded result or winner panel with source agreement. Never use lookup_points.',
'lookup_points':'Lookup-derived score, including the row without a direct result.',
'game_date':'Historical match attribution may rely on external reconciliation.',
'shown_team':'Mixed identity mapping and outcome capture.',
'shown_opponent':'Mixed identity mapping and outcome capture.',
'game_id':'External event linkage, not a local observation key. Provider-defined IDs withheld.',
'db_check':'Database comparison.',
'report_check':'External or derived comparison.',
'observed_outcome':'Threshold interpretation derived from scores. No inference performed.',
'overs':'Historical aggregate of uncertain origin.',
'sample':'Historical denominator of uncertain origin.',
'displayed_pct':'Badge provenance and timing vary. Exclude all badges.',
'approximate':'Derived label on omitted percentage.',
'reading':'Display-state classification, not independent timing.',
'archive_overs':'Archive-derived count.',
'archive_sample':'Archive-derived sample.',
'tracked_era':'Archive linkage.'}
for k in 'team_pts opp_pts minutes_displayed fgm fga three_pm three_pa ftm fta'.split():
 rules[k]='Box-score detail has mixed capture and verification provenance. Excluded throughout.'
assert set(rules)==set(original[0])
summary=[]
for k in original[0]:
 present=sum(bool(x[k]) for x in original);kept=sum(bool(x.get(k)) for x in data)
 summary.append(dict(field=k,decision='key' if k in ids else 'conditional' if k in fields else 'omit',source_present=present,source_blank=len(data)-present,retained=kept,withheld=present-kept,reason=rules[k]))
emit('field-decisions.csv',summary)
def count(k):return sum(bool(x[k]) for x in data)
(out/'README.md').write_text(f"""# Chalk historical player observations

This is a reduced export of v11 in original CSV record order. There are 921 rows, 53 run IDs and 225 player IDs. Join by run_id, round and player_id together. All three are required. observation_id is populated on 386 rows and blank on 535. Session identifiers can encode times. Keep this export local until audience review.

There are {count('observed_points')} retained scores and {921-count('observed_points')} blank scores. Of these blanks, 538 were already missing and {383-count('observed_points')} were withheld. The one source row with lookup_points remains blank for observed_points. There are {count('picked')} retained choice flags. A literal zero is an explicit negative observation. Empty means unknown or withheld, never an inferred loss or nonselection. This intentionally sparse sample is not suitable for estimating success rates without missingness analysis.

## Provenance

In provenance.csv, row is the one-based data record, excluding the header. Every field after the keys corresponds to a column of observations.csv. Unknown means absent in v11. Withheld means present without the required corroboration. See field-decisions.csv for all source columns including omissions. No original value was converted or filled.

- logged_round uses the local round record. session_card uses an exact board, round, player ID, name and source match. board_card uses a standalone board, round, slot and name match. Each emitted value also agrees with the card record.
- frame, image and session prefixes identify recorded reveal transcriptions with matching local keys, event ID and source. The suffix panel refers to winner-panel evidence, result to a result reference and pick to a positive choice with a pick reference and consistent order. No footage or screenshots were independently reread.
- manual_board and manual_choice use structured card pointers and explicit display or selection fields. manual_reveal and manual_panel use the corresponding structured result for that card. manual_selection requires a recorded selection reference and listed order. transcribed_result or transcribed_panel requires matching manual replay fields, a referenced result, and an explicitly labeled points value in the recorded detail. Raw messages were hash-checked, not independently reinterpreted.

These are historical transcriptions. Corroborating tables may share an upstream source. No timestamp establishes pre-reveal timing. Version and build reports do not independently verify the running software. Manual choices, results and panel positions are distinct. Do not infer unrevealed alternatives, draw probabilities or prospective performance. No holdout was updated.

## Verification

input-digests.csv lists evidence roles, byte sizes and SHA-256 without private paths. Run shasum -a 256 -c SHA256SUMS inside this folder. With the original local inputs available, run python3 -B reproduce.py NEW_EMPTY_DIRECTORY from the Chalk workspace using the script's actual location. The export does not bundle those inputs.
""")

import collections
assert digest(v/'sources.csv')=='7ba9be72e8e194fcda7bb36208c1f989e6f4283b30bb1b051955ac4cafd722f8'
def resolve(loc):
 if not loc:return []
 result=[]
 for part in loc.split(' + '):
  name=part.split('#')[0]
  if name.endswith('.png'):
   result.append('missing-image');continue
  if name.endswith('.mp4'):name='recordings/'+name
  if name.startswith('NBA historical points '):result.append('excluded-provider');continue
  assert name in catalog
  if name not in checked:
   p=(main if name.startswith(('inputs/','playtest/','recordings/')) else local)/name
   verify(p)
   tag='session log' if name.startswith('inputs/sessions/') else 'unreviewed movie' if name.endswith('.mp4') else 'raw manual text' if name.endswith('.txt') else 'structured transcription' if name.endswith('.json') else 'card table'
   if name.endswith('build10-r1-partial.txt'):tag='build-10 partial-result message'
   checked[name]=dict(kind=tag,bytes=catalog[name]['bytes'],sha256=catalog[name]['sha256'])
  result.append(checked[name]['sha256'])
 return result
checked={};links=[];counts=collections.Counter()
for i,(x,t) in enumerate(zip(original,trace),1):
 row={'row':i}
 for k in ['source','card_source','pick_source','result_source']:
  row[k+'_sha256']='|'.join(resolve(x[k]))
 row['choice_basis']=t['picked']
 row['score_basis']=t['observed_points']
 row['session_link']=''
 if t['observed_points'].startswith('session_'):
  name,stamp=x['source'].split('#')
  matches=[u for u in rows(main/name) if stamp in u.values() and u.get('points')==x['observed_points']]
  assert matches
  if any(u.get('player')==x['player'] for u in matches):label='name_match'
  else:
   assert all('player' not in u for u in matches)
   label='no_player_name'
  row['session_link']=label
  counts[(label,t['observed_points'])]+=1
  row['timestamp_score_candidates']=len(matches)
 else:row['timestamp_score_candidates']=''
 links.append(row)
assert counts['no_player_name','session_panel']==7 and counts['no_player_name','session_result']==23
emit('row-lineage.csv',links)
emit('source-bindings.csv',list(checked.values()))
assert digest(out/'observations.csv')=='814c2ca33e66fa4c859a2e26c00d630f802356a504c0f00e3fa752d33544ef5f'
(out/'LINEAGE.md').write_text("""# Evidence amendment to 024441a3

The original projection is retained byte for byte. Read this amendment alongside the original README. This is a lineage review copy. Corroboration through intermediate tables is not verification of raw events.

Row-lineage uses the original one-based record sequence. Each digest column follows the corresponding original source locator, including locators on withheld cells. Multiple files use a vertical bar. Empty means no locator. Excluded-provider marks an omitted external lookup component. Source-bindings lists the distinct verified original files by digest and evidence class. Input-digests also records transformation inputs. The script pins the original observations and source catalog and checks referenced bytes and sizes against that catalog. The separate build-10 partial-result text supplies selection and result references distinct from its card message.

Manual_choice reads explicit structured booleans, including false. Those booleans are transcription fields, not independently observed taps. Manual_selection depends on selection references and listed order in the intermediate replay table. Transcribed scores rely on points labels in its recorded detail. Raw message bytes are checked without independently interpreting their text. A raw hash does not confirm the transcription. Structured reports, local reveal tables, card tables and session logs are separate layers of recorded evidence.

The 85 session scores use intermediate reveal records joined on run, round and player ID with event ID and source agreement. For the underlying log check we match timestamp and score, then compare the player name if present. 55 have a matching name. 30 lack player-name linkage in that log, comprising 23 result scores and 7 panel scores. They remain in the unchanged projection for audit only. Filter out no_player_name for analyses requiring that link. Candidate counts above one indicate timestamp and score alone are ambiguous. No name is reconstructed.

Three referenced movie files are digest checked only. Frames were not independently viewed. The 16 image-based score rows point to uncatalogued screenshots marked missing-image. No image bytes verified. No independently verified timing, runtime, pre-reveal order or prospective evidence. Unknowns remain unknown. Keep identifiers and this package local.
""")
print('bindings',len(checked),counts)
(out/'reproduce.py').write_bytes(Path(__file__).read_bytes())
(out/'SHA256SUMS').write_text(''.join(digest(p)+'  '+p.name+'\n' for p in sorted(out.iterdir()) if p.is_file() and p.name!='SHA256SUMS'))

