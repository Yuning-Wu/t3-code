"""No live app, keychain or signing operations."""
import plistlib
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import activate as a


class Activation(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name).resolve()
        paths = patch.multiple(a, APP=root / "T3 Code.app", STATE=root / "signing",
                               HOOK=root / "sign-mac.cjs")
        paths.start()
        self.addCleanup(paths.stop)
        a.STATE.mkdir()
        self.contents = a.APP / "Contents"
        (self.contents / "MacOS").mkdir(parents=True)
        self.binary("Closure")
        self.asset = self.contents / "resource"
        self.asset.write_text("old")

    def binary(self, name, bundle=a.BUNDLE):
        data = {"CFBundleExecutable": name, "CFBundleIdentifier": bundle}
        (self.contents / "Info.plist").write_bytes(plistlib.dumps(data))
        if "/" not in name:
            exe = self.contents / "MacOS" / name
            exe.touch()
            exe.chmod(0o700)

    def test_names_and_unsafe_paths(self):
        self.binary("Closure", bundle="com.t3tools.t3code")
        with self.assertRaises(ValueError):
            a.executable(a.APP)
        self.binary("Other")
        with self.assertRaises(ValueError):
            a.executable(a.APP)
        for name in ("Yo Workbench", "T3 Code", "Closure"):
            self.binary(name)
            self.assertEqual(a.executable(a.APP).name, name)
        exe = a.executable(a.APP)
        exe.unlink()
        exe.symlink_to("Yo Workbench")
        with self.assertRaises(ValueError):
            a.executable(a.APP)
        self.binary("../bad")
        with self.assertRaises(ValueError):
            a.executable(a.APP)

    def test_any_running_component_blocks_install(self):
        for rel in ("MacOS/Yo Workbench", "MacOS/T3 Code", "MacOS/Closure", "Frameworks/Helper"):
            with patch.object(a.sp, "check_output", return_value=str(self.contents / rel) + "\n"):
                with self.assertRaisesRegex(ValueError, "仍在运行"):
                    a.install("unused", "unused")
        self.assertFalse(a.HOOK.exists())

    @patch.object(a, "verify")
    def test_changed_resources_invalidate_prepared_copy(self, _verify):
        key = a.snapshot(a.APP)
        self.asset.write_text("new")
        self.assertNotEqual(a.snapshot(a.APP), key)

    @unittest.skipUnless(sys.platform == "darwin", "requires APFS exchange")
    def test_atomic_install_and_rollback(self):
        with patch.object(a, "running", return_value=False), patch.object(a, "verify") as verify:
            key = a.snapshot(a.APP)
            cached = a.STATE / ("prepared-" + key + ".app")
            a.clone(a.APP, cached)
            (cached / "Contents/resource").write_text("new")
            def reject(app, rule=None, strict=True):
                if app == a.APP and rule:
                    raise ValueError("post-swap check failed")
            verify.side_effect = reject
            with self.assertRaisesRegex(ValueError, "post-swap"):
                a.install(key, "fixture")
            self.assertEqual(self.asset.read_text(), "old")
            self.assertFalse(a.HOOK.exists())
            verify.side_effect = None
            a.install(key, "fixture")
            self.assertEqual(self.asset.read_text(), "new")
            self.assertEqual(a.HOOK.read_text(), a.ENTRY)


if __name__ == "__main__":
    unittest.main()
