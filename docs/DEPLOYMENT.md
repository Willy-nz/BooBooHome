# Deployment

## Initial local setup

Run `python3 scripts/initialize.py` (Windows: `py scripts/initialize.py`) before Compose. It copies starter YAML only where files do not exist. It never replaces accounts, a database, an existing configuration or legacy kitchen photos.

Docker must run Linux containers. The server's actual Docker/VM setup has not been inspected. Use an existing suitable runtime; installing Docker or altering the server is not part of this repository change.

```sh
docker compose pull
docker compose up -d --wait --wait-timeout 300
docker compose logs --tail=100 homeassistant
```

Open http://localhost:8123 and complete the normal Home Assistant owner setup.

## Home network

The default bind is `127.0.0.1`. To allow household devices to connect, copy `.env.example` to `.env`, set `BOOBOOHOME_BIND` to the server's LAN address (or `0.0.0.0` if deliberately listening on all IPv4 interfaces), and recreate the service with `docker compose up -d`. Restrict the host firewall to the intended home network. Do not add router port forwarding as part of this setup.

If port 8123 is occupied, choose another `BOOBOOHOME_PORT`. The container still uses 8123 internally.

This Compose setup uses bridge networking. mDNS/SSDP discovery, Bluetooth and USB radios may require additional network/device configuration, especially on Windows. Manual device addresses can work where discovery does not. Choose a Linux host-network deployment or a supported Home Assistant OS VM with suitable networking when the devices require it; do not assume bridge networking provides every hardware feature.

Home Assistant Container does not include Supervisor-managed apps/add-ons. Home Assistant OS in a VM is an alternative if those are needed. That deployment can reuse the customisations, but its runtime update process is managed by Home Assistant OS instead of this Compose file.

## Configuration and persistence

- Writable runtime state: `data/home-assistant`.
- Repository-managed extensions: `customizations` and `custom_components`.
- UI-created automations, scripts and scenes use the writable files seeded at first start.
- The starter `config/configuration.yaml` is a template. After setup, edit the live copy under `data/home-assistant`; a Git pull does not overwrite it.
- Configuration packages and themes in the mounted directories are loaded by the starter template.
- If bringing an existing Home Assistant installation, merge those include settings deliberately. Initialization preserves its existing configuration.
- Save credentials through Home Assistant or the private `secrets.yaml`; never commit `.storage`, tokens, device credentials or backups.

Use Home Assistant's backup feature and store a recoverable copy off this server. Keep the backup emergency kit separately. Extra photo originals and recordings may need their own backup.

For updates and rollback, follow [UPSTREAM.md](../UPSTREAM.md).

## Remote access

The desired future route is the existing Tohyee-style Funnel arrangement without a phone VPN. It has not been enabled. Authentication integration and the route alongside ERP must be completed before presenting that as working.

## Original kitchen app

It is archived, not launched. Existing `data/photos`, `data/config.json` and `data/last-calendar.json` are not moved or deleted. If deliberately running the archived app, point `BOOBOOHOME_DATA` to the **absolute path** of its original data folder. Otherwise its relative default now points inside the archive, and it would look like a new installation.
