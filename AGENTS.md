# BooBooHome development

Home Assistant is the application. Implement our features through its supported integrations, packages, dashboards, cards and themes.

- Keep `upstream/home-assistant` unmodified. It is a source reference; the runtime is the matching official image.
- Keep `compose.yaml`, `upstream.json` and the submodule commit in agreement. Follow `UPSTREAM.md` for upgrades and rollback.
- Do not turn the archived kitchen app back into the primary application.
- Preserve existing user configuration and data. Never commit secrets, `.storage`, photos, recordings or backups.
- Tohyee authentication reuse is planned, not implemented. Keep existing authentication in place until the bridge is designed and verified. Do not use shared house codes as a replacement for the requested identity/MFA model.
- Read `docs/ARCHITECTURE.md` before changing the architecture.
- For wrapper changes, run `python3 -m unittest discover -s tests -v` and `python3 scripts/check.py`. Run Compose validation and Home Assistant's configuration/startup checks when Docker is available. State any test limits.
- If an explicitly authorised task requires editing upstream source, read its own instructions and run its required development checks; do not silently change the runtime to a fork.
