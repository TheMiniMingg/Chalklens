# Chalk Lens for Windows

Chalk Lens for friends who play Chalkboard on their phone and mirror it to a Windows PC
(iPhone through an AirPlay receiver app, Android through scrcpy). Lens reads the mirror
window and draws the odds over it, with the live panel beside it.

This folder is separate from the Mac app: its own code, its own build, its own releases
(tags `windows-vX.Y.Z`). It copies the Mac files it needs at a pinned commit (`MAC_PIN`,
`scripts/sync-mac.cjs`) and never changes anything outside `windows/`.

It has the Mac 1.14.4 features without any data recording: no ladder book, no History, no
run record, no logs. Nothing a friend does is saved, and the app carries none of the
owner's data.

- Contracts between the parts: [CONTRACTS.md](CONTRACTS.md)
- Run the tests (Linux or Windows): `cd windows && npm test`
- Run the app (Windows): `cd windows && npm install && npm start`
- Build the zip (Windows): `npm run dist`; CI does this on a Windows runner.

Status: in development (v0.1). Not released.
