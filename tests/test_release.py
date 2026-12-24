import json
from pathlib import Path
import shutil
import tempfile
import unittest

from scripts.check import check

ROOT = Path(__file__).resolve().parents[1]


class ReleaseTests(unittest.TestCase):
    def test_committed_release_and_gitlink_agree(self):
        check(ROOT)

    def test_mismatched_runtime_version_is_rejected(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            shutil.copyfile(ROOT / "upstream.json", root / "upstream.json")
            image = json.loads((root / "upstream.json").read_text())["home_assistant"]["image"]
            (root / "compose.yaml").write_text(f"services:\n  homeassistant:\n    image: {image}-wrong\n")
            with self.assertRaisesRegex(ValueError, "Compose"):
                check(root)
