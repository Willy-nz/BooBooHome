# Keeping Home Assistant up to date

The runtime is the official Home Assistant Container image. The Git submodule is the matching, unmodified source for inspection and reproducibility. Neither the old source snapshot branch nor the archived kitchen app supplies the runtime.

Pinned base: Core **2026.12.3**, commit `88cf139e2cae5a6b00e7c4ee747b0cf28178b572`. The official image includes the matching frontend and dependencies. We do not maintain a second frontend fork.

## Update procedure

1. Read the official release notes, including breaking changes since the installed release.
2. Create and download a Home Assistant backup, retaining its emergency kit. Also preserve this repository's deployed revision and any externally stored photo/recording files.
3. In a new branch, choose an explicit stable version. Change the image in `compose.yaml` and the version, image and commit in `upstream.json`.
4. Move the source submodule to that exact release. Replace `VERSION` below with the chosen tag:

```sh
git submodule update --init --depth 1 upstream/home-assistant
git -C upstream/home-assistant fetch --depth 1 origin tag VERSION
git -C upstream/home-assistant checkout --detach VERSION
git -C upstream/home-assistant rev-parse HEAD
git add upstream/home-assistant compose.yaml upstream.json
python3 scripts/check.py
```

Use the printed commit in `upstream.json`. Do not use `git submodule update --remote`, `dev`, `latest` or an automatically moving runtime tag.

5. Run the repository tests and configuration check. Test the new version against a restored backup in an isolated staging installation; avoid controlling the real devices from both instances.
6. On the server, with the reviewed revision checked out:

```sh
docker compose pull homeassistant
docker compose stop homeassistant
docker compose run --rm --no-deps --entrypoint python3 homeassistant -m homeassistant --script check_config --config /config
docker compose up -d --wait --wait-timeout 300
```

Stop the previous instance before opening its configuration/database with the new version. Then check Settings > System > Repairs and Logs, and test each custom integration. Initialization is not an update step and never overwrites existing configuration.

## Rollback

An older image alone may not understand a database or configuration migrated by a newer release. Stop the new instance, check out the previous deployed repository revision, pull/start its pinned image and restore the matching pre-update backup using Home Assistant's restore flow. Follow the upstream restore instructions; later changes to restored data will be lost.

Source modifications, if ever unavoidable, need an explicit patch maintained and tested per release. Do not edit the submodule and assume the official runtime will use it.

References:

- https://www.home-assistant.io/common-tasks/container/
- https://www.home-assistant.io/blog/
- https://github.com/home-assistant/core/releases
