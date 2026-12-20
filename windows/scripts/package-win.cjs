#!/usr/bin/env node
'use strict';
// Build the Windows x64 zip friends download, from Linux or Windows, without
// GitHub Actions: stage the app with Windows-only native packages, package it
// with @electron/packager (Electron for win32), scan it for personal data,
// then zip it. Output: dist/ChalkLens-Windows-<version>.zip (+ .sha256).
//   node scripts/package-win.cjs [--skip-data]   (--skip-data: shell-only test build)
//   node scripts/package-win.cjs --linux         (cloud test only: the same packaged
//     layout for Linux x64 in dist/packager/linux, not zipped, to run on the test desktop)
const { execFileSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const dist = path.join(root, 'dist');
const stage = path.join(dist, 'stage');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const skipData = process.argv.includes('--skip-data');
const linux = process.argv.includes('--linux');
const os = linux ? 'linux' : 'win32';
const run = (cmd, args, cwd = root) => execFileSync(cmd, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' });
const copy = (from, to) => fs.cpSync(path.join(root, from), path.join(stage, to || from), { recursive: true,
  filter: src => !/[\\/](test|node_modules)([\\/]|$)|\.md$|\.map$/.test(path.relative(root, src)) });

// 1. Stage only what the app runs.
fs.rmSync(stage, { recursive: true, force: true });
fs.mkdirSync(stage, { recursive: true });
for (const dir of ['app', 'shared', 'reader', 'overlay', 'engine']) if (fs.existsSync(path.join(root, dir))) copy(dir);
for (const dir of ['reader/models', 'engine/data']) fs.rmSync(path.join(stage, dir), { recursive: true, force: true });
if (fs.existsSync(path.join(root, 'panel', 'build'))) copy('panel/build');
const lean = { name: pkg.name, productName: pkg.productName, version: pkg.version, description: pkg.description,
  author: pkg.author, main: pkg.main, license: pkg.license, dependencies: pkg.dependencies };
fs.writeFileSync(path.join(stage, 'package.json'), JSON.stringify(lean, null, 2) + '\n');

// 2. Windows x64 native packages (koffi's win32-x64 build, onnxruntime-node's win32 binaries).
run('npm', ['install', '--omit=dev', `--os=${os}`, '--cpu=x64', '--ignore-scripts', '--no-audit', '--no-fund', '--no-package-lock'], stage);
const ort = path.join(stage, 'node_modules', 'onnxruntime-node', 'bin', 'napi-v6');
if (fs.existsSync(ort)) {
  for (const p of ['darwin', 'linux', 'win32']) if (p !== os) fs.rmSync(path.join(ort, p), { recursive: true, force: true });
  fs.rmSync(path.join(ort, os, 'arm64'), { recursive: true, force: true });
  if (!fs.existsSync(path.join(ort, os, 'x64', 'onnxruntime_binding.node'))) throw new Error(`onnxruntime-node has no ${os}-x64 binary`);
}
if (!fs.existsSync(path.join(stage, 'node_modules', '@koromix', `koffi-${os}-x64`))) throw new Error(`koffi ${os}-x64 package missing`);
// Type files and maps are not needed at run time.
(function strip(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) strip(p);
    else if (/\.(map|d\.ts|md)$/i.test(e.name) && !/^license/i.test(e.name)) fs.rmSync(p);
  }
})(path.join(stage, 'node_modules'));

// 3. Package for win32 x64. Models and odds data go beside app.asar.
const extra = [];
for (const [from, name] of [['reader/models', 'models'], ['engine/data', 'data']]) {
  const src = path.join(root, from);
  if (fs.existsSync(src)) {
    const link = path.join(dist, 'extra', name);
    fs.rmSync(link, { recursive: true, force: true });
    fs.mkdirSync(path.dirname(link), { recursive: true });
    fs.cpSync(src, link, { recursive: true });
    extra.push(link);
  } else if (!skipData) throw new Error(`${from} is missing: run npm run fetch-models and npm run build-data first`);
}
const out = path.join(dist, 'packager');
fs.rmSync(out, { recursive: true, force: true });

(async () => {
  const { packager } = await import('@electron/packager');
  const electron = JSON.parse(fs.readFileSync(path.join(root, 'node_modules', 'electron', 'package.json'), 'utf8')).version;
  const [appDir] = await packager({
    dir: stage, out, platform: os, arch: 'x64', electronVersion: electron,
    name: 'Chalk Lens', executableName: 'Chalk Lens', appVersion: pkg.version, overwrite: true, prune: false,
    // Native modules and the libraries they load must sit outside app.asar
    // (*.so only exist in the Linux test build).
    asar: { unpack: '**/{*.node,*.dll,*.so,*.so.*}' }, extraResource: extra, quiet: true,
    // Editing the exe's version info needs rcedit (Wine off Windows), so only on Windows.
    ...(process.platform === 'win32' && !linux ? { win32metadata: { CompanyName: 'Chalk Lens', ProductName: 'Chalk Lens', FileDescription: 'Chalk Lens for Windows' } } : {}),
  });
  fs.copyFileSync(path.join(root, 'READ-FIRST.txt'), path.join(appDir, 'READ-FIRST.txt'));
  // Electron's locale files: keep English only.
  const locales = path.join(appDir, 'locales');
  for (const f of fs.readdirSync(locales)) if (f !== 'en-US.pak') fs.rmSync(path.join(locales, f));

  // 4. Nothing personal may ship.
  run(process.execPath, [path.join(__dirname, 'scan-build.cjs'), appDir]);
  if (linux) {
    const folder = path.join(out, 'linux');
    fs.renameSync(appDir, folder);
    console.log(`${path.relative(root, folder)}: Linux test build (not for friends)`);
    return;
  }

  // 5. Zip as "Chalk Lens" folder.
  const folder = path.join(out, 'Chalk Lens');
  fs.renameSync(appDir, folder);
  const zip = path.join(dist, `ChalkLens-Windows-${pkg.version}${skipData ? '-shell-only' : ''}.zip`);
  fs.rmSync(zip, { force: true });
  if (process.platform === 'win32') run('powershell', ['-NoProfile', '-Command', `Compress-Archive -Path '${folder}' -DestinationPath '${zip}'`]);
  else run('zip', ['-qr9X', zip, 'Chalk Lens'], out);
  const sha = crypto.createHash('sha256').update(fs.readFileSync(zip)).digest('hex');
  fs.writeFileSync(zip + '.sha256', `${sha}  ${path.basename(zip)}\n`);
  console.log(`${path.relative(root, zip)} ${(fs.statSync(zip).size / 1e6).toFixed(1)} MB sha256 ${sha}`);
})().catch(error => { console.error(error); process.exit(1); });
