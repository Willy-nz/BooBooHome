# Previous standalone kitchen screen

This is Claude's Node.js kitchen app from commit `f7abb7f75a3b06349f2f4c6180f0026a576af16b`, preserved unchanged under `app/`.

It is not part of BooBooHome's default runtime. Home Assistant is now the application. Useful ideas/code can be adapted into Home Assistant integrations and dashboards.

The original setup notes are in [ORIGINAL-README.md](ORIGINAL-README.md). They describe a shared house code and Tailscale on phones, not the owner's intended shared Tohyee login/Funnel architecture.

If running it for development, use `BOOBOOHOME_DATA` with a separate absolute data path. To reuse an existing kitchen installation, point it to the original data directory; moving code does not migrate its data.

Known review limits: its 13 existing mock-based tests pass. Physical Sonos/Plex, Windows and photo-frame behavior have not been verified in this review.
