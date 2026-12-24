"""Check that the runtime and source reference target the same upstream release."""

import configparser
import json
from pathlib import Path
import re
import subprocess


def check(root: Path) -> None:
    upstream = json.loads((root / "upstream.json").read_text(encoding="utf-8"))["home_assistant"]
    version, commit = upstream["version"], upstream["commit"]
    if not re.fullmatch(r"20\d{2}\.\d{1,2}\.\d+", version):
        raise ValueError("Select an explicit stable Home Assistant release.")
    if not re.fullmatch(r"[0-9a-f]{40}", commit):
        raise ValueError("The upstream commit must be a full Git SHA.")
    image = f"ghcr.io/home-assistant/home-assistant:{version}"
    if upstream["image"] != image:
        raise ValueError("Image and release metadata differ.")
    compose = (root / "compose.yaml").read_text(encoding="utf-8")
    images = re.findall(r"^\s+image:\s*(\S+)\s*$", compose, re.MULTILINE)
    if images != [image]:
        raise ValueError("Compose must run exactly the selected official Home Assistant image.")
    modules = configparser.ConfigParser()
    modules.read(root / ".gitmodules", encoding="utf-8")
    module = modules['submodule "upstream/home-assistant"']
    if module["url"] != upstream["repository"] or module["path"] != "upstream/home-assistant":
        raise ValueError("Submodule and upstream metadata differ.")
    staged = subprocess.check_output(
        ["git", "ls-files", "--stage", "--", "upstream/home-assistant"],
        cwd=root, text=True,
    ).strip()
    if staged != f"160000 {commit} 0\tupstream/home-assistant":
        raise ValueError("The Git submodule pin differs from upstream.json.")
    print(f"Official image and source pin agree: Home Assistant {version}")


if __name__ == "__main__":
    check(Path(__file__).resolve().parents[1])
