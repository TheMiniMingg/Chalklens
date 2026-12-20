"""Apply the Windows edits to the Mac panel files copied by scripts/sync-mac.cjs.

  node scripts/sync-mac.cjs --ref <mac commit> --to panel/src overlay/panel.html overlay/panel.css \
       overlay/panel.js overlay/scenario.js overlay/review.js overlay/journal.cjs
  python3 panel/windows-edits.py panel/src

panel/src/SOURCE.json records the Mac copies; this script is the only change made
to them. Every replacement must match exactly once, so it runs on fresh copies only
and fails loudly when a new Mac version moves the text it edits.
What it does: hides recording features (ladder book, Runs, History, Record picks,
My picks, Odds) and Mac-only controls, puts Windows keys and words in place of
the Mac ones, and makes the Mac share copy's History edits (no owner sources).
No number, badge, star or tip rule changes."""
import re, sys
from pathlib import Path
src = Path(sys.argv[1])

def put(s, old, new, count=1):
    assert s.count(old) == count, (s.count(old), old[:90])
    return s.replace(old, new)

def swap(s, start, end, new):
    assert s.count(start) == 1, start
    i = s.index(start) + len(start)
    return s[:i] + new + s[s.index(end, i):]

# ---------------- panel.html
p = src/'panel.html'; s = p.read_text()
s = put(s, '<script>%%runs.js%%</script>\n', '')
s = put(s, '<script>%%book.js%%</script>\n', '')
s = put(s, '<body class="compact">', '<body class="compact windows">')
# Recording features and Mac-only controls: kept in the page (the scripts reach
# them by id) but never shown on Windows.
off = {
 '<button class="primary" id="area">Capture area <span>⌘R</span></button>':
   '<button class="primary win-off" id="area" hidden>Capture area</button>',
 '<button class="runCount" id="liveRuns" disabled>Runs 0</button>':
   '<button class="runCount win-off" id="liveRuns" disabled hidden>Runs 0</button>',
 '<button class="link" id="preview">Preview</button>':
   '<button class="link" id="preview" hidden>Preview</button>',
 '<button id="liveRecordMenu" class="menuItem" role="menuitem" title="Log your picks for this board in the ladder book">Record picks…</button>':
   '<button id="liveRecordMenu" class="menuItem win-off" role="menuitem" hidden>Record picks…</button>',
 '<div id="liveBook" class="bookBanner" role="status" hidden></div>':
   '<div id="liveBook" class="bookBanner win-off" role="status" hidden></div>',
 '<div id="liveReal" class="needs realOdds" hidden></div>':
   '<div id="liveReal" class="needs realOdds win-off" hidden></div>',
 '<button class="toggle" id="viewMine" aria-pressed="false" title="How often you picked each player in this era, and how those picks did (ladder book, from Lens 1.14.2 on)">My picks</button>':
   '<button class="toggle win-off" id="viewMine" aria-pressed="false" hidden>My picks</button>',
 '<button class="toggle" id="viewReal" aria-pressed="false" title="Your real odds: how often you cleared each round with your own picks, and your chance of reaching it, from your ladder book">Odds</button>':
   '<button class="toggle win-off" id="viewReal" aria-pressed="false" hidden>Odds</button>',
 '<button class="runCount" id="homeRuns" disabled>Runs 0</button><button class="link" id="homeHistory">History</button>':
   '<button class="runCount win-off" id="homeRuns" disabled hidden>Runs 0</button><button class="link win-off" id="homeHistory" hidden>History</button>',
 '<button class="link" id="access" hidden>Open Screen Recording settings</button>':
   '<button class="link win-off" id="access" hidden>Settings</button>',
 '<button id="pastView" aria-pressed="false">History</button>':
   '<button id="pastView" class="win-off" aria-pressed="false" hidden>History</button>',
 '<button class="runCount native" id="boardRuns" disabled>Runs 0</button>':
   '<button class="runCount native win-off" id="boardRuns" disabled hidden>Runs 0</button>',
 '<button class="primary native" id="scan" title="Capture another area of this round (⌘R)">Capture area</button>':
   '<button class="primary native win-off" id="scan" hidden>Capture area</button>',
 '<section id="past" hidden>': '<section id="past" class="win-off" hidden>',
 '<div id="boardBook" class="bookBanner" role="status" hidden></div>':
   '<div id="boardBook" class="bookBanner win-off" role="status" hidden></div>',
}
for a, b in off.items():
    s = put(s, a, b)
# The Database window (app/database.js) shows the friends' copy of the page
# (scripts/strip_database.py): no saved rounds, so the button stays.
s = put(s, '<button class="link" id="database" title="Browse the database (⌘D)">Database</button>',
        '<button class="link" id="database" title="Browse the database (Ctrl+D)">Database</button>')
s = put(s, '<button id="liveDatabase" class="menuItem" role="menuitem" title="Browse the database in its own window (⌘D). Live keeps running.">Database</button>',
        '<button id="liveDatabase" class="menuItem" role="menuitem" title="Browse the database in its own window (Ctrl+D). Live keeps running.">Database</button>')
s = put(s, '<p id="summary" role="status">Capture one area for a snapshot or use the live overlay for changing cards.</p>',
        '<p id="summary" role="status">Paste or open a screenshot for a snapshot, or use the live overlay on your phone’s mirror window.</p>')
s = put(s, 'aria-label="More: stop, hide, reset, record, review, database, payouts, text size, list options, how it works"',
        'aria-label="More: stop, hide, reset, review, database, payouts, text size, list options, how it works"')
s = put(s, '<button id="textSmaller" aria-label="Smaller text (⌘−)" title="Smaller (⌘−)">A−</button>',
        '<button id="textSmaller" aria-label="Smaller text (Ctrl+−)" title="Smaller (Ctrl+−)">A−</button>')
s = put(s, '<button id="textBigger" aria-label="Bigger text (⌘+)" title="Bigger (⌘+)">A+</button>',
        '<button id="textBigger" aria-label="Bigger text (Ctrl++)" title="Bigger (Ctrl++)">A+</button>')
s = put(s, 'title="Open screenshots (⌘O)"', 'title="Open screenshots (Ctrl+O)"')
# The History source names were the owner's own recordings (as in the Mac share copy).
s = swap(s, 'id="scope">', '</select>', '<option value="">All sources</option><option>Local</option>')
s = put(s, '<label class="experiment"><input type="checkbox" id="autoSave" checked> Save evaluations locally</label>',
        '<label class="experiment win-off" hidden><input type="checkbox" id="autoSave"> Save evaluations locally</label>')
assert '⌘' not in s, re.findall(r'.{30}⌘.{10}', s)
p.write_text(s)

# ---------------- panel.css
p = src/'panel.css'; s = p.read_text()
s = put(s, '.guideLine button{height:22px;min-width:40px;padding:0 4px;font:600 12px -apple-system;',
        '.guideLine button{height:22px;min-width:40px;padding:0 4px;font:600 12px -apple-system,"Segoe UI",sans-serif;')
s = put(s, '[hidden],body:not(.mac) .native{display:none!important}',
        '[hidden],body:not(.mac) .native{display:none!important}\n'
        '/* Windows: recording features and Mac-only controls never show. */\n'
        '.win-off{display:none!important}')
p.write_text(s)

# ---------------- panel.js
p = src/'panel.js'; s = p.read_text()
how_old_capture = ("(bridge?'<h3>Capture one board</h3><p>Use Capture area or press Control + Shift + Command + 4, drag around the cards and line, then click Paste. "
  "Open saved images with ⌘O. Scroll and repeat for the same round. Choose New board before the next round.</p><p>Live overlay follows the shared Chalkboard window.")
how_new_capture = ("(bridge?'<h3>Capture one board</h3><p>Press Windows + Shift + S, drag around the cards and line, then click Paste, or open saved screenshots with Ctrl+O. "
  "Scroll and repeat for the same round. Choose New board before the next round.</p><p>Live overlay follows the window that shows your phone (the mirror window you choose).")
s = put(s, how_old_capture, how_new_capture)
s = put(s, 'Saving is quiet: only what needs you is shown. Stop, Hide controls, Reset and Record picks are under ⋯.',
        'Stop, Hide controls and Reset are under ⋯. Lens for Windows keeps no record: it saves no boards, picks, results or history.')
s = put(s, ' My picks (how often you picked each player in this era and how those picks did, from the ladder book, Lens 1.14.2 on),', '')
s = put(s, ' and Odds (your real odds: how often you cleared each round with your own picks and your chance of reaching it, from your ladder book, each with its 95% range (±); a round shows a rate from 30 rounds played)', '')
s = put(s, 'under each card), Who (the teams', 'under each card) and Who (the teams')
s = put(s, 'Text size is under ⋯, or press ⌘+, ⌘− and ⌘0.', 'Text size is under ⋯, or press Ctrl+plus, Ctrl+minus and Ctrl+0.')
i = s.index("    '<h3>Board history</h3>"); j = s.index("    '<h3>Matched rate</h3>", i)
assert s.count("<h3>Board history</h3>") == 1 and j - i < 1200, j - i
s = s[:i] + s[j:]
s = put(s, ' The ladder book keeps it with the odds, and Runs › Picks by player counts how often you took the card with more room.', '')
s, n = re.subn(r' Of 279 revealed cards,.*?on 191\.', '', s)
assert n == 1
s = put(s, "busy(true);message(action==='scan'?'Finding Chalkboard…':'Reading on this Mac…');",
        "busy(true);message(action==='scan'?'Finding Chalkboard…':'Reading the screenshot…');")
s = put(s, "message('Drop screenshots in the Mac app, or paste text.',true);", "message('Drop screenshots in the app, or paste text.',true);")
s = put(s, "const shortcutHint='Press Control + Shift + Command + 4, drag around the line and cards, then click Paste.';",
        "const shortcutHint='Press Windows + Shift + S, drag around the line and cards, then click Paste.';")
s = put(s, "$('area').textContent=canCapture?'Capture area  ⌘R':'Area shortcut';", "$('area').textContent=canCapture?'Capture area':'Area shortcut';")
s = put(s, "$('scan').title=canCapture?'Capture another area of this round (⌘R)':shortcutHint;", "$('scan').title=canCapture?'Capture another area of this round':shortcutHint;")
s = put(s, "$('summary').textContent=canCapture?idleSummary:manual?'One snapshot · ⌃⇧⌘4, drag, then Paste. Live overlay follows a window you choose.':'Use ⌃⇧⌘4, drag, then Paste. Automatic window access is unavailable.';",
        "$('summary').textContent=canCapture?idleSummary:manual?'One snapshot · Windows+Shift+S, drag, then Paste. Live overlay follows a window you choose.':'Use Windows+Shift+S, drag, then Paste. Automatic window access is unavailable.';")
# Preview shows only as Hide controls during live (the Mac share copy's rule: no sample boards).
s = put(s, "$('preview').textContent='Preview';", "$('preview').hidden=true;$('preview').textContent='Preview';")
s = put(s, "$('preview').textContent=choosing?", "$('preview').hidden=choosing;$('preview').textContent=choosing?")
# Text size: Ctrl on Windows where the Mac uses ⌘.
s = put(s, "  if(!e.metaKey||e.altKey||e.ctrlKey)return;\n  const step={'=':1,'+':1,'-':-1,'_':-1,'0':0}[e.key];",
        "  if(!e.ctrlKey||e.altKey||e.metaKey)return;\n  const step={'=':1,'+':1,'-':-1,'_':-1,'0':0}[e.key];")
s = put(s, "window.choosingWindow=()=>sessionControls('Waiting for macOS to share the Chalkboard window…',true);",
        "window.choosingWindow=()=>sessionControls('Choose the window that shows your phone…',true);")
# My picks and Real odds read the ladder book, which Windows does not have.
s = put(s, "try{const saved=JSON.parse(window.localStorage.getItem(viewKey)||'{}');for(const k in view)view[k]=saved?.[k]===true;}catch{}\n",
        "try{const saved=JSON.parse(window.localStorage.getItem(viewKey)||'{}');for(const k in view)view[k]=saved?.[k]===true;}catch{}\n"
        "view.mine=false;view.real=false; // Windows: no ladder book\n")
s = put(s, "  if(!choosing&&mode!=='live'){loadPicks();loadReal();}\n", "")
assert '⌘' not in s and 'macOS' not in s and 'this Mac' not in s, [m for m in re.findall(r'.{40}(?:⌘|macOS|this Mac).{10}', s)]
p.write_text(s)

# ---------------- review.js
p = src/'review.js'; s = p.read_text()
old = s[s.index('// In the app, History lives in files on the Mac'):s.index('const sampleRules={')]
assert old.count('\n') < 30 and old.rstrip().endswith('storageStatus();};'), old[-80:]
new = ("// Lens for Windows keeps no History: nothing is read from or written to\n"
       "// storage, and the journal stays empty. Only its read-only helpers are used.\n"
       "const noStorage={length:0,key:()=>null,getItem:()=>null,setItem(){throw Error('No History on Windows');},removeItem(){}};\n"
       "const journal=Journal.open(()=>noStorage);\n"
       "window.historyWriteFailed=()=>{};\n")
s = s.replace(old, new)
s = swap(s, 'function recordBoard(group,kind,items,line,sample,round=null,live=null){', '\nfunction remember(){',
         '\n  // Windows: boards are never saved (no History).\n}')
s = put(s, "  $('savedState').textContent=journal.warning?'Check storage':!$('autoSave').checked?'Saving off':\n"
           "    example?'Example · unsaved':currentGroup.revision?'Saved · v'+currentGroup.revision:'Local autosave';",
        "  $('savedState').textContent=example?'Example':'';")
s = put(s, "try{$('autoSave').checked=window.localStorage.getItem(savingKey)!=='off';}\ncatch{$('autoSave').checked=true;}\n",
        "$('autoSave').checked=false;\n")
s = put(s, "function historyMode(on){\n", "function historyMode(on){\n  on=false; // Windows: History never opens\n")
# The Mac share copy's edits: the History sources were the owner's recordings.
s = swap(s, 'const sourceNote={', '};', '')
s = swap(s, "    b.source+(b.offers[0].label?", ";\n  return name+", "'':'')")
s = put(s, "b.source==='V11'", 'false')
for t in ['live-20261215', 'free-manual', 'Simulated', 'S35', 'P01', 'V11', 'on this Mac', 'Application Support']:
    assert t not in s, t
p.write_text(s)
print('edits applied')
