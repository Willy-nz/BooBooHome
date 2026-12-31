# Architecture and scope

## Decision (27 December 2026)

BooBooHome's own server (`server/`) is the application people see and sign in to. Home Assistant is the device engine behind it. The owner chose this over building everything inside Home Assistant, because they want the design they mocked up, their own logins like Tohyee's, and a Windows program; Home Assistant can't run directly on Windows.

- **Logins are BooBooHome's own**, made the way Tohyee's are (scrypt, authenticator app, backup codes, one-time links). This replaces the earlier plan to reuse Tohyee's logins. Being a Tohyee user gives no access here, and the other way round.
- **Two listeners.** People: 127.0.0.1:8099, reached from outside only through Tailscale Funnel on port 8443, beside Tohyee's 443. The kitchen screen: port 8098 on the home network, by a per-screen key that a parent approves with a code; nobody can sign in through it.
- **Tohyee** is reached with a revocable screen key over `/api/screens/v1` (calendar and counts). Who an event is for is kept in BooBooHome, because Tohyee has no field for it. If Tohyee is away the last known calendar shows, marked with its time.
- **Tohyee reports** (`src/reports.js`, `src/report-view.js`) use Tohyee's app sign-in (OAuth, PKCE, a new client each time it's linked) for its read-only reports address, `/api/office`. Tohyee knows nothing about screens: sharing decides what the login can open, and which reports show is chosen here. Server-to-server calls use the same address as the calendar link; only the parent's browser goes to Tohyee's https address. Keys are sealed with `secret.key`, renewed one at a time (each renewal key works once), and revoked when unlinked. The server turns answers into words and bars, so pages never see Tohyee's own answer, and takes money out before it sends anything to the kitchen screen. Pivots, maps, text and other special parts aren't drawn; the page says how many are only in Tohyee.
- **Workshop** (0.9.3): the business page shows Tohyee's summary, from the same key: jobs at each stage and the most pressing, by product name. Look only, and no customers; jobs are moved in Tohyee (the owner's choice, 29 Dec 2026).
- **Home Assistant**, when connected, is called by the server with its own access token. Browsers never get that token.

Music (0.4.0): the server plays the family's Plex music on their Sonos speakers itself (`src/music.js`, `plex.js`, `sonos.js`). The owner chose this on 28 Dec 2026 over running Home Assistant for it. The way it talks to the speakers follows Home Assistant's and SoCo's code, credited in `THIRD-PARTY.md`. A speaker fetches each song from the server, on the home-network port, at a signed address; it never gets the Plex sign-in, and Plex needn't be linked in the Sonos app.

Favourites (0.9.0): the Music page opens on what's saved as Sonos Favourites (read from a speaker, `FV:2`), plus Spotify links added on a phone. The speakers play these through the services set up in the Sonos app, so BooBooHome holds no Spotify or iHeartRadio sign-in. A link's name and cover come from Spotify's public oEmbed page. Covers are fetched by the server, only from the speaker or a public https address. Plex's tabs show only when it has a music library. Not built: searching Spotify, which needs a Spotify developer app and Premium.

Server page (0.6.0, `src/monitor.js`): looks every minute, and every few seconds while the page is open, at Plex (`/identity`, `/status/sessions`), Tohyee (`/api/health`), Tohyee TV (`http://127.0.0.1:34500/channels.json`) and the computer's CPU and RAM. It only looks; it can't start or stop anything. Admin logins and the linked kitchen screen can see it.

Photos (0.7.0): ordinary files in Work, Personal and Frame folders on a drive the owner picks. See `docs/PHOTOS.md`.

The fridge (`src/stock.js`): one table for the fridge, freezer and pantry. How long something has left is worked out each time, never stored: the pack's date, or a guess by sort of food, and once opened whichever is sooner. `src/kitchen-ai.js` is the family's AI's way in: `GET` and `POST /api/kitchen/v1`, with the Work folder's key, only while an admin has it on. A change is all or nothing, and one with the same `requestKey` happens once. Photos taken on the Fridge page for the AI (`src/kitchen-photos.js`) are kept apart from the photo library, made smaller with where they were taken left out, read at `/api/kitchen/v1/photo/<id>` and go a day after a change names them in `photosDone`, or after two weeks. The AI can't delete one. How fresh something looked can only bring its time forward. Drawings go in `public/kitchen` (`fridge.webp`, `freezer.webp`, `bar.webp`, `pantry.webp`, `food/<name>.webp`, names in `FOODS`); anything without one shows a plain icon. What to draw is in `KITCHEN-PICTURES.md`.

Home (`src/layout.js`, `src/lists.js`, `src/meals.js`): one `GET /api/home` gives the lists, meals, plan and layout, and any change sends "home" to every open page. The house and weather are one widget. The clock, forecast and what to wear go over the picture, and on the kitchen screen it takes the place of the page's heading. There, a widget with nothing in it is a single line, and lists start long and shorten until it all fits. On a wide kitchen screen it stays on the left, with up to two of music, heat pumps, cameras and the photo under it, and the rest are packed into rows of 6 columns beside it; upright and on phones they all follow in one order. The kitchen screen shortens the lists and the house's forecast, then leaves out the photo, until it all fits. The kitchen screen and each login keep their own layout. A to-do or habit marked "Just me" is only sent to its owner's login, never to the kitchen screen or anyone else. Groceries don't double up; things that repeat move to their next day when ticked. Recipes are read from a page's own schema.org description. The server only opens public https addresses for that: the name is looked up once, private addresses are refused, and that same address is used.

Eufy cameras (`src/cameras.js`): through `@mega-yfue/eufy-sdk`, loaded only when linked. The login and its session are sealed with `secret.key`, and it has its own device identity so it doesn't sign phones out. Pictures are the ones cameras send when they see something, kept one per camera, so showing them wakes nothing. Live video is fragmented MP4 passed straight from the camera to a `MediaSource` in the page; it starts when someone opens it, stops when they close it or after 15 minutes, and is never saved. Serial numbers stay on the server.

Heat pumps (`src/heat.js`, `src/tapo.js`): BooBooHome speaks to a Tapo H110 on the home network (KLAP), not through Home Assistant or Tapo's cloud. Only a hash of the login is kept, sealed with `secret.key`. Infrared is one way, so the state shown is what was last sent; every message holds the whole state, so sending one again is safe. Following the weather runs once a minute on the server, with a 2 degree gap and 20 minutes between switches. A change by hand, here or in the Tapo app, is left alone until the next day's start; one made with the heat pump's own remote can't be seen. If the weather can't be fetched it uses the last forecast for up to 12 hours, then starts nothing, and what it turned on still goes off at the end time.

Not built yet: Home Assistant connection, cameras, meals, lists, goals, profiles' details.

Where the rest of this page describes the application or its logins, this decision comes first; it still applies to the Home Assistant part.

## Home Assistant part

Use Home Assistant itself as BooBooHome's application and automation engine. Keep its core and frontend unmodified. Maintain our extensions separately so that a normal official release update does not overwrite our work.

The official image supplies the runtime. `upstream/home-assistant` pins the corresponding source. Customisation folders are mounted read-only into the container; persistent Home Assistant configuration and state are separate and writable.

The existing `home-assistant-base` branch retains Claude's source snapshot. `archive/kitchen-screen` retains the standalone Node application. Neither is part of the default runtime.

## Extension boundaries

- **Devices, cameras and automations:** use Home Assistant's existing integrations and native UI first. Confirm Eufy model/firmware support; baby monitors and battery cameras are not assumed compatible.
- **Configuration packages:** YAML in `customizations/packages`.
- **Themes:** YAML in `customizations/themes`.
- **Dashboards:** use Home Assistant's editor, or put YAML in `customizations/dashboards` and register it in the local `data/home-assistant/configuration.yaml`.
- **UI cards/assets:** `customizations/www`, served at `/local/booboohome/`. This is for static code and public UI assets only; Home Assistant's local assets are not a private photo store.
- **Our device/service integrations:** `custom_components/<domain>`, using documented Home Assistant APIs. Integrations in this directory are managed through Git, not an in-app package installer.
- **Photo library:** still to be designed. Preserve originals, support phone uploads, and implement personal/business access boundaries. Albums alone are not permissions.

## Logins

Superseded by the decision above: people sign in to BooBooHome's server, not to Home Assistant. Keep Home Assistant's own login on, for whoever looks after it.

## Remote access

The owner's Tohyee Windows app uses Tailscale **Funnel**, allowing ordinary HTTPS access from phones without installing Tailscale. Funnel is internet-facing; it is not private tailnet-only access.

No tunnel is started here. Plan a separate public route alongside the live ERP before deploying it, configure only the actual trusted proxy addresses, and test authentication and per-user access. Do not overwrite Tohyee's existing Funnel listener. Private Tailscale Serve is an alternative only if the owner chooses to install Tailscale on phones.

## Status

Implemented here: official runtime configuration, pinned upstream source reference, safe first-run configuration seeding, extension folders, theme, tests and update/rollback instructions.

Not implemented: Eufy setup, personal/business photo permissions, and connecting Home Assistant to BooBooHome's server.

No change in this repository deploys to or changes the live Tohyee server.
