# BooBooHome

A family's kitchen screen and phone app, run on their own Windows server: calendar (shared with Tohyee), photos, weather and what to pack.

**To install it, see [docs/KITCHEN-SERVER.md](docs/KITCHEN-SERVER.md).**

Home Assistant will run the devices (heaters, cameras) behind it. Plex music on Sonos speakers is built in and doesn't need it. It isn't connected yet, and BooBooHome doesn't need it. The rest of this page is about Home Assistant.

## Start Home Assistant

Requires Docker with Linux containers, Docker Compose v2, and Python 3.10+ for the one-time configuration setup. On Windows, use Docker Desktop with its Linux/WSL2 backend, or run Home Assistant in a Linux VM. This repository has not been installed on the home server.

```sh
git clone https://github.com/Willy-nz/BooBooHome.git
cd BooBooHome
python3 scripts/initialize.py
docker compose pull
docker compose up -d
```

On Windows, use `py scripts/initialize.py` instead of `python3`.

Open **http://localhost:8123**, complete Home Assistant's normal onboarding, and enable MFA for the owner account. The initial interface is Home Assistant's own interface, including its device integrations, dashboards and automation editor.

The port initially listens only on the server itself. See [deployment](docs/DEPLOYMENT.md) for access from other devices and the limits of Docker networking. No Tailscale settings are changed by this setup.

## What lives where

| Location | Purpose |
| --- | --- |
| `server/` | BooBooHome itself: the server, kitchen screen and phone pages |
| `installer/windows/` | Its Windows service, tray icon and installer |
| `compose.yaml` | Runs the official Home Assistant release, currently 2026.12.3 |
| `upstream/home-assistant` | Pinned upstream source, as a Git submodule; not a modified fork |
| `customizations/` | Our packages, themes, dashboard definitions and static UI assets |
| `custom_components/` | Our Home Assistant integrations |
| `config/configuration.yaml` | Starter configuration, copied only on first setup |
| `data/home-assistant/` | Accounts, settings, database, credentials and device state; never committed |
| `archive/kitchen-screen/` | Claude's earlier standalone kitchen app, retained for reference; not started by Compose |

To inspect the matching upstream source, run `git submodule update --init --depth 1 upstream/home-assistant`. It is optional for running the official image. Editing this source does not change the running image; implement normal features through Home Assistant's extension points instead.

## Updating and customising

Follow [UPSTREAM.md](UPSTREAM.md) to update the official release and matching source pin together. Our additions stay outside the upstream source. Updates still require a backup and checking extension compatibility.

The normal Home Assistant Overview remains editable in the UI. Repository-managed themes are available under the profile's theme selector. Add integrations and automations using Home Assistant, and put code we maintain in the extension folders.

See [architecture and remaining work](docs/ARCHITECTURE.md) before adding Tohyee login, photos or cameras. **Separate personal/business photo permissions and Eufy integrations are not implemented yet.** The archived house-code app is not the authentication foundation.

## Checks

```sh
python3 -m unittest discover -s tests -v
python3 scripts/check.py
docker compose config --quiet
docker compose run --rm --no-deps --entrypoint python3 homeassistant -m homeassistant --script check_config --config /config
```

The last command requires initialization and Docker. CI also attempts a real container startup. Run `docker compose logs homeassistant` to inspect it locally.

BooBooHome is independent of Home Assistant and is not endorsed by it. Home Assistant Core is Apache-2.0 licensed; see the upstream source's licence and this repository's `LICENSE`.

The plain food icons in `server/public/kitchen/plain` are from Google's Noto Emoji, Apache-2.0.
