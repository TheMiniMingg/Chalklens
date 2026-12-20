#!/usr/bin/env node
'use strict';
// Copy Mac files into a Windows folder at one pinned commit and record where
// they came from. The Windows app never loads anything from overlay/ at run time.
//   node scripts/sync-mac.cjs --to engine/vendor overlay/model.cjs overlay/ladder.cjs
//   node scripts/sync-mac.cjs --ref <commit> --to panel/vendor overlay/panel.js ...
// The ref defaults to the commit in windows/MAC_PIN. Writes <to>/SOURCE.json.
const { execFileSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const take = flag => { const i = args.indexOf(flag); if (i < 0) return null; const v = args[i + 1]; args.splice(i, 2); return v; };
const ref = take('--ref') || fs.readFileSync(path.join(root, 'MAC_PIN'), 'utf8').trim();
const to = take('--to');
if (!to || !args.length) {
  console.error('usage: sync-mac.cjs [--ref commit] --to <windows subfolder> <repo paths...>');
  process.exit(2);
}
const dest = path.resolve(root, to);
if (!dest.startsWith(root + path.sep)) throw new Error('--to must be inside windows/');
const commit = execFileSync('git', ['rev-parse', ref], { cwd: root, encoding: 'utf8' }).trim();
fs.mkdirSync(dest, { recursive: true });
const files = {};
for (const repoPath of args) {
  if (repoPath.startsWith('windows/')) throw new Error('copy Mac files only: ' + repoPath);
  const data = execFileSync('git', ['show', `${commit}:${repoPath}`], { cwd: root, maxBuffer: 1 << 30 });
  const name = path.basename(repoPath);
  fs.writeFileSync(path.join(dest, name), data);
  files[name] = { from: repoPath, sha256: crypto.createHash('sha256').update(data).digest('hex'), bytes: data.length };
}
const manifest = path.join(dest, 'SOURCE.json');
const old = fs.existsSync(manifest) ? JSON.parse(fs.readFileSync(manifest, 'utf8')).files || {} : {};
fs.writeFileSync(manifest, JSON.stringify({ commit, files: { ...old, ...files } }, null, 2) + '\n');
console.log(`copied ${args.length} file(s) from ${commit.slice(0, 7)} to ${path.relative(root, dest)}`);
