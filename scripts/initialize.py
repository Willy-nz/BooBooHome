"""Create starter Home Assistant files without overwriting existing data."""

from pathlib import Path


def initialize(root: Path) -> tuple[list[str], list[str]]:
    target = root / "data" / "home-assistant"
    target.mkdir(parents=True, exist_ok=True)
    seeds = {
        "configuration.yaml": (root / "config" / "configuration.yaml").read_text(encoding="utf-8"),
        "automations.yaml": "[]\n",
        "scripts.yaml": "{}\n",
        "scenes.yaml": "[]\n",
        "secrets.yaml": "{}\n",
    }
    created, kept = [], []
    for name, content in seeds.items():
        destination = target / name
        try:
            with destination.open("x", encoding="utf-8", newline="\n") as handle:
                handle.write(content)
        except FileExistsError:
            if not destination.is_file():
                raise ValueError(f"Expected a file at {destination}")
            kept.append(name)
        else:
            created.append(name)
    return created, kept


if __name__ == "__main__":
    created, kept = initialize(Path(__file__).resolve().parents[1])
    print("Created:", ", ".join(created) or "nothing")
    print("Kept existing:", ", ".join(kept) or "nothing")
    print("Next: docker compose pull && docker compose up -d")
