# BooBooHome development

The owner chose (27 Dec 2026) our own program in front, with Home Assistant behind it. `server/` is the application: logins, the kitchen screen, phones, calendar, photos, and later meals, lists and goals. It also plays Plex music on Sonos itself, with no Home Assistant (the owner's choice, 28 Dec 2026). Home Assistant is for other devices (heaters, cameras) and is not connected yet. Read `docs/ARCHITECTURE.md` before changing this.

## The server (`server/`, `installer/windows/`)

- Run `npm test` in `server/`. The Windows installer can only be built and tested on GitHub (`.github/workflows/server.yml`).
- Nobody signs in on the home-network port. People sign in at the server, or over https through Tailscale, always with two-step.
- This repository is public. Use made-up names in tests, and never commit anything about the family, including drawings of their house (Home and the app's icon get those from the home server: `src/house.js`). Merge by pushing a tested branch to `main`, not with GitHub's merge button: that puts the account's email on the change.
- The update button (`src/updates.js`, `installer/windows/updater.ps1`): the server only leaves a note; the updater decides what to fetch and never takes an address or version from the server. Keep it that way, never have it, or `configure.ps1`, write in a folder the service can write to unless the service is stopped and `Remove-Links` has run; and keep old installs able to update (`BooBooHomeSetup-<version>.exe` and its `.sha256` on each release).
- Never edit a released database migration; add another. Never show made-up data: something not connected says so, or isn't there.
- The server's window (`installer/windows/tray`, C# 5 and Windows Forms) follows Tohyee ERP's: dark, a sidebar, cards, "Needs attention" first, in BooBooHome's lilac. `BooBooHomeTray.exe --pictures <folder>` draws every page with made-up details; look at them after a change. It reads `/api/window`, which has no sign-in, so nothing private goes there.
- Say things in plain words, short. The look is calm: white cards, one accent colour, pale tints, no big coloured blocks.
- `public/` must run in an old photo frame's browser (ES2017, no flex `gap`).

## Home Assistant

Implement device features through its supported integrations, packages, dashboards, cards and themes.

- Keep `upstream/home-assistant` unmodified. It is a source reference; the runtime is the matching official image.
- Keep `compose.yaml`, `upstream.json` and the submodule commit in agreement. Follow `UPSTREAM.md` for upgrades and rollback.
- `archive/kitchen-screen` is for reference only. `server/` replaces it.
- Preserve existing user configuration and data. Never commit secrets, `.storage`, photos, recordings or backups.
- BooBooHome has its own logins, made the way Tohyee's are (password, authenticator app, backup codes). Do not use shared house codes, or accept user headers from another program, in place of them.
- Read `docs/ARCHITECTURE.md` before changing the architecture.
- For wrapper changes, run `python3 -m unittest discover -s tests -v` and `python3 scripts/check.py`. Run Compose validation and Home Assistant's configuration/startup checks when Docker is available. State any test limits.
- If an explicitly authorised task requires editing upstream source, read its own instructions and run its required development checks; do not silently change the runtime to a fork.
