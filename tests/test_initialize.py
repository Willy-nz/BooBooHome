import tempfile
import unittest
from pathlib import Path
import shutil

from scripts.initialize import initialize

ROOT = Path(__file__).resolve().parents[1]


class InitializeTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        (self.root / "config").mkdir()
        shutil.copyfile(ROOT / "config" / "configuration.yaml", self.root / "config" / "configuration.yaml")

    def test_first_setup_seeds_files(self):
        created, kept = initialize(self.root)
        self.assertEqual(set(created), {"configuration.yaml", "automations.yaml", "scripts.yaml", "scenes.yaml", "secrets.yaml"})
        self.assertEqual(kept, [])
        self.assertEqual(
            (self.root / "data/home-assistant/configuration.yaml").read_bytes(),
            (self.root / "config/configuration.yaml").read_bytes(),
        )

    def test_rerun_preserves_accounts_database_and_changed_config(self):
        initialize(self.root)
        data = self.root / "data/home-assistant"
        (data / ".storage").mkdir()
        protected = {
            "configuration.yaml": b"name: existing\n",
            "automations.yaml": b"- alias: Existing automation\n",
            "secrets.yaml": b"example: keep-this-test-value\n",
            ".storage/auth": b"existing-test-accounts",
            "home-assistant_v2.db": b"existing-test-database",
        }
        for name, content in protected.items():
            (data / name).write_bytes(content)
        created, kept = initialize(self.root)
        self.assertEqual(created, [])
        self.assertEqual(len(kept), 5)
        for name, content in protected.items():
            with self.subTest(name=name):
                self.assertEqual((data / name).read_bytes(), content)

    def test_existing_legacy_photo_directory_is_untouched(self):
        photo = self.root / "data/photos/example.jpg"
        photo.parent.mkdir(parents=True)
        photo.write_bytes(b"test-placeholder")
        initialize(self.root)
        self.assertEqual(photo.read_bytes(), b"test-placeholder")

    def test_conflicting_directory_is_reported(self):
        target = self.root / "data/home-assistant/configuration.yaml"
        target.mkdir(parents=True)
        with self.assertRaises(ValueError):
            initialize(self.root)
