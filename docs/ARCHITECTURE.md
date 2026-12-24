# Architecture and scope

## Decision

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

## Tohyee identity and calendar

Reusing Tohyee ERP's identity and two-factor system remains the target. It is not implemented by this change. Keep Home Assistant's own authentication enabled until a reviewed integration genuinely validates identity, MFA completion, session revocation and user access.

Tohyee is TypeScript/Next.js and Home Assistant is Python. Determine a supported integration boundary before adding shared login. Do not duplicate password/TOTP databases, accept an unsigned user header, or treat a shared cookie name as authentication. Being an ERP user must not automatically grant household access.

The old kitchen app's house code and one-year cookie are not a substitute for this work. The shared calendar now comes in through `custom_components/tohyee`, as Home Assistant calendars; see [TOHYEE.md](TOHYEE.md).

## Remote access

The owner's Tohyee Windows app uses Tailscale **Funnel**, allowing ordinary HTTPS access from phones without installing Tailscale. Funnel is internet-facing; it is not private tailnet-only access.

No tunnel is started here. Plan a separate public route alongside the live ERP before deploying it, configure only the actual trusted proxy addresses, and test authentication and per-user access. Do not overwrite Tohyee's existing Funnel listener. Private Tailscale Serve is an alternative only if the owner chooses to install Tailscale on phones.

## Status

Implemented here: official runtime configuration, pinned upstream source reference, safe first-run configuration seeding, extension folders, theme, tests and update/rollback instructions; Tohyee's shared calendar and Workshop counts, and a Kitchen dashboard.

Not implemented: Tohyee SSO/MFA bridge, Eufy setup, photo storage/upload integrations, personal/business photo permissions, or the standalone kitchen app's photo pages. Music uses Home Assistant's own Plex and Sonos integrations, which haven't been set up or tried on the real devices.

No change in this repository deploys to or changes the live Tohyee server.
