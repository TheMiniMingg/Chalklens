#!/usr/bin/env node
'use strict';
// Fails if a built Windows app folder holds anything that must never ship to
// friends: the owner's database, ladder book, History, recordings, logs, Mac
// app files or source maps. Run on dist/win-unpacked before zipping/release.
const fs = require('node:fs');
const path = require('node:path');

const dir = path.resolve(process.argv[2] || 'dist/win-unpacked');
const banned = [
  [/\.sqlite3?$|\.db$/i, 'database file'],
  [/ladder[-_ ]?book/i, 'ladder book'],
  [/(^|[\\/])history[\\/].*\.(json|jsonl|csv)$/i, 'History file'],
  [/\.(mp4|mov|m4v|webm)$/i, 'recording'],
  [/end[-_ ]?screens?[-_ ]?log|pick[-_ ]?log|runs?[-_ ]record/i, 'log or run record'],
  [/\.(swift|plist|command|dmg|app)$/i, 'Mac app file'],
  // The league games (public NBA data, as in the Mac share copy) ship once, as
  // engine data in resources/data; anywhere else it is a stray copy.
  [/^(?!resources[\\/]data[\\/]league\.zip$).*(^|[\\/])league\.zip$/i, 'league.zip outside resources/data'],
  [/^(?!.*node_modules).*\.map$/i, 'source map of our code'],
  [/(^|[\\/])\.env|credentials|\.pem$/i, 'secret'],
];
if (!fs.existsSync(dir)) { console.error('no build folder: ' + dir); process.exit(2); }
const found = [];
let files = 0, bytes = 0;
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) { walk(p); continue; }
    files++;
    bytes += fs.statSync(p).size;
    const rel = path.relative(dir, p);
    for (const [re, why] of banned) if (re.test(rel)) found.push(`${why}: ${rel}`);
  }
})(dir);
// Inside app.asar too, when present.
const asar = path.join(dir, 'resources', 'app.asar');
if (fs.existsSync(asar)) {
  try {
    const list = require('@electron/asar').listPackage(asar);
    for (const rel of list) for (const [re, why] of banned) if (re.test(rel)) found.push(`${why}: app.asar${rel}`);
  } catch (error) { found.push('could not list app.asar: ' + error.message); }
}
console.log(`scanned ${files} files, ${(bytes / 1e6).toFixed(1)} MB in ${dir}`);
if (found.length) { console.error('NOT SAFE TO SHARE:\n  ' + found.join('\n  ')); process.exit(1); }
console.log('no personal data or Mac files found');
