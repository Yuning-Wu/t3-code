"""Offline end-to-end Git tests. The model and package commands are stand-ins."""
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import sync


class SyncTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = root = Path(tmp.name).resolve()
        self.local = root / "local"
        self.up = root / "up"
        self.origin = root / "origin.git"
        config = patch.multiple(sync, STATE=root, REPO=self.local, ORIGIN=str(self.origin),
                                UPSTREAM=str(self.up))
        config.start()
        self.addCleanup(config.stop)
        env = patch.dict(os.environ, HOME=str(root), PATH=f"{root}:/usr/bin:/bin",
                         GIT_CONFIG_GLOBAL="/dev/null", GIT_AUTHOR_NAME="Test", GIT_COMMITTER_NAME="Test",
                         GIT_AUTHOR_EMAIL="test@example.org", GIT_COMMITTER_EMAIL="test@example.org")
        env.start()
        self.addCleanup(env.stop)
        for program in ("node", "pnpm", "vp", "codex", "agy", "dsh"):
            stub = root / program
            stub.write_text("""#!/bin/sh
name="$(basename "$0")"
echo "$@" >> "$HOME/$name.calls"
case "$name" in
  codex)
    case "$1" in
      login) if [ -f "$HOME/api" ]; then echo "API key mode"; exit 0; fi
        echo 'Logged in using ChatGPT' ;;
      exec)
        if [ -f "$HOME/codex_fail" ]; then echo "quota exceeded" >&2; exit 1; fi
        while [ "$1" != -o ]; do shift; done
        echo 'fork + upstream' > shared
        echo RESOLVED > "$2" ;;
    esac ;;
  agy)
    if [ -f "$HOME/agy_fail" ]; then echo "agy unavailable" >&2; exit 1; fi
    if [ -f "$HOME/agy_bad_side" ]; then echo 'upstream' > shared; echo RESOLVED; exit 0; fi
    echo 'fork + upstream' > shared
    echo RESOLVED ;;
  dsh)
    if [ -f "$HOME/dsh_fail" ]; then echo "dsh unavailable" >&2; exit 1; fi
    echo 'fork + upstream' > shared
    echo RESOLVED ;;
  vp)
    case "$1" in
      run) test ! -f "$HOME/fail" ;;
    esac ;;
esac
""")
            stub.chmod(0o700)
        sync.git(root, "init", "-b", "main", str(self.up))
        self.commit(self.up, "shared", "initial")
        sync.git(root, "clone", "--bare", str(self.up), str(self.origin))
        sync.git(root, "clone", str(self.origin), str(self.local))
        sync.git(self.local, "remote", "add", "upstream", str(self.up))
        sync.git(self.local, "remote", "set-url", "--push", "upstream", "DISABLED")
        self.commit(self.local, "shared", "fork")
        sync.git(self.local, "push", "origin", "main")
        self.base = self.head(self.origin)

    @staticmethod
    def commit(repo, name, content):
        (repo / name).write_text(content + "\n")
        sync.git(repo, "add", name)
        sync.git(repo, "commit", "-m", content)
        (repo / "docs/operations/chrome-macos/playwright").mkdir(parents=True, exist_ok=True)

    @staticmethod
    def head(repo):
        return sync.git(repo, "rev-parse", "HEAD")

    def auto(self):
        # Stand-in for the tracked Chrome test files in the real fork.
        chrome = self.up / "docs/operations/chrome-macos/playwright/verify-tabs.mjs"
        self.commit(self.up, str(chrome), "update")

    def test_no_update(self):
        sync.sync()
        self.assertFalse(list(self.root.glob("*.calls")))

    def test_auto_dirty_and_later_fast_forward(self):
        self.auto()
        (self.local / "shared").write_text("uncommitted")
        sync.sync()
        self.assertNotEqual(self.head(self.origin), self.base)
        self.assertEqual(self.head(self.local), self.base)
        self.assertEqual((self.local / "shared").read_text(), "uncommitted")
        self.assertFalse((self.root / "codex.calls").exists())
        (self.local / "shared").write_text("fork\n")
        sync.sync()
        self.assertEqual(self.head(self.local), self.head(self.origin))
        self.assertFalse(list(self.root.glob("yo-upstream.*")))

    def test_conflict(self):
        self.auto()
        self.commit(self.up, "shared", "upstream")
        sync.sync(preview=True)
        self.assertFalse((self.root / "codex.calls").exists())
        sync.sync()
        self.assertEqual((self.local / "shared").read_text(), "fork + upstream\n")
        self.assertEqual((self.root / "codex.calls").read_text().count("exec --"), 1)
        self.assertIn("--concurrency 1", (self.root / "vp.calls").read_text())

    def test_remote_moves_once(self):
        self.auto()
        validate = sync.validate
        def advance(wt, upstream):
            validate(wt, upstream)
            if not (self.up / "late").exists():
                self.commit(self.up, "late", "second")
        with patch.object(sync, "validate", advance):
            sync.sync()
        self.assertTrue((self.local / "late").exists())
        self.assertEqual((self.root / "vp.calls").read_text().count("check:changed"), 2)
        self.assertFalse((self.root / "codex.calls").exists())

    def test_failure(self):
        self.auto()
        (self.root / "fail").touch()
        with self.assertRaisesRegex(RuntimeError, "vp run"):
            sync.sync()
        self.assertEqual(self.head(self.origin), self.base)
        self.assertTrue(list(self.root.glob("yo-upstream.*")))
        self.assertFalse((self.root / "codex.calls").exists())

    def test_key_login_skips_codex_and_falls_back_to_agy(self):
        self.auto()
        self.commit(self.up, "shared", "upstream")
        (self.root / "api").touch()
        sync.sync()
        self.assertNotIn("exec --", (self.root / "codex.calls").read_text())
        self.assertEqual((self.root / "agy.calls").read_text().count("--print "), 1)
        self.assertFalse((self.root / "dsh.calls").exists())
        self.assertEqual((self.local / "shared").read_text(), "fork + upstream\n")

    def test_codex_quota_fallback_to_agy(self):
        self.auto()
        self.commit(self.up, "shared", "upstream")
        (self.root / "codex_fail").touch()
        sync.sync()
        self.assertEqual((self.root / "codex.calls").read_text().count("exec --"), 1)
        self.assertEqual((self.root / "agy.calls").read_text().count("--print "), 1)
        self.assertFalse((self.root / "dsh.calls").exists())
        self.assertEqual((self.local / "shared").read_text(), "fork + upstream\n")

    def test_agy_failure_resets_and_falls_back_to_dsh(self):
        self.auto()
        self.commit(self.up, "shared", "upstream")
        (self.root / "codex_fail").touch()
        (self.root / "agy_bad_side").touch()
        sync.sync()
        self.assertEqual((self.root / "codex.calls").read_text().count("exec --"), 1)
        self.assertEqual((self.root / "agy.calls").read_text().count("--print "), 1)
        self.assertEqual((self.root / "dsh.calls").read_text().count("--profile headless"), 1)
        self.assertEqual((self.local / "shared").read_text(), "fork + upstream\n")

    def test_all_resolvers_fail(self):
        self.auto()
        self.commit(self.up, "shared", "upstream")
        (self.root / "codex_fail").touch()
        (self.root / "agy_fail").touch()
        (self.root / "dsh_fail").touch()
        with self.assertRaisesRegex(RuntimeError, "all conflict resolvers failed"):
            sync.sync()
        self.assertEqual(self.head(self.origin), self.base)

    def test_lost_customization(self):
        self.auto()
        self.commit(self.up, "shared", "fork")
        with self.assertRaisesRegex(RuntimeError, "fork patch changed"):
            sync.sync()
        self.assertEqual(self.head(self.origin), self.base)
        self.assertFalse((self.root / "codex.calls").exists())

    def test_t3_settings_order_and_disabled_skipped(self):
        self.auto()
        self.commit(self.up, "shared", "upstream")
        claude = self.root / "custom-claude"
        claude.write_text("""#!/bin/sh
echo "$@" >> "$HOME/custom-claude.calls"
echo 'fork + upstream' > shared
echo RESOLVED
""")
        claude.chmod(0o700)
        settings = self.root / "Library/Application Support/yo-workbench-data/userdata/settings.json"
        settings.parent.mkdir(parents=True, exist_ok=True)
        settings.write_text(json.dumps({
            "defaultModelSelection": {"instanceId": "codex", "model": "gpt"},
            "fallbackModelSelection": {"instanceId": "claudeAgent", "model": "sonnet"},
            "favorites": [{"provider": "antigravity", "model": "gemini"}],
            "providerInstances": {
                "codex": {"driver": "codex", "enabled": False, "config": {}},
                "claudeAgent": {"driver": "claudeAgent", "enabled": True, "config": {"binaryPath": str(claude)}},
                "antigravity": {"driver": "antigravity", "enabled": True, "config": {}},
            },
        }))
        sync.sync()
        self.assertFalse((self.root / "codex.calls").exists())
        self.assertEqual((self.root / "custom-claude.calls").read_text().count("--permission-mode acceptEdits"), 1)
        self.assertFalse((self.root / "agy.calls").exists())
        self.assertEqual((self.local / "shared").read_text(), "fork + upstream\n")

    def test_t3_settings_generic_acp_harness(self):
        self.auto()
        self.commit(self.up, "shared", "upstream")
        acp_stub = self.root / "future-acp-harness"
        acp_stub.write_text("""#!/usr/bin/env python3
import json, pathlib, sys
for line in sys.stdin:
    msg = json.loads(line)
    m = msg.get("method")
    if m == "initialize":
        print(json.dumps({"jsonrpc": "2.0", "id": msg["id"], "result": {"protocolVersion": 1}}), flush=True)
    elif m == "session/new":
        print(json.dumps({"jsonrpc": "2.0", "id": msg["id"], "result": {"sessionId": "s1"}}), flush=True)
    elif m == "session/prompt":
        print(json.dumps({"jsonrpc": "2.0", "id": 99, "method": "session/request_permission",
                          "params": {"options": [{"optionId": "allow", "kind": "allow_once"}]}}), flush=True)
        resp = json.loads(sys.stdin.readline())
        assert resp["result"]["outcome"]["optionId"] == "allow"
        pathlib.Path("shared").write_text("fork + upstream\\n")
        print(json.dumps({"jsonrpc": "2.0", "method": "session/update",
                          "params": {"update": {"content": {"text": "RESOLVED"}}}}), flush=True)
        print(json.dumps({"jsonrpc": "2.0", "id": msg["id"], "result": {"stopReason": "end_turn"}}), flush=True)
        break
""")
        acp_stub.chmod(0o700)
        settings = self.root / ".t3/userdata/settings.json"
        settings.parent.mkdir(parents=True, exist_ok=True)
        settings.write_text(json.dumps({
            "defaultModelSelection": {"instanceId": "acpRegistry_future", "model": "v1"},
            "providerInstances": {
                "acpRegistry_future": {
                    "driver": "acpRegistry",
                    "enabled": True,
                    "config": {"commandPath": str(acp_stub), "commandArgs": ["--acp"]},
                },
            },
        }))
        sync.sync()
        self.assertEqual((self.local / "shared").read_text(), "fork + upstream\n")

    def test_upstream_whitespace_warning_allowed(self):
        self.auto()
        patch_file = self.up / "patches/example.patch"
        patch_file.parent.mkdir(parents=True, exist_ok=True)
        patch_file.write_text("+ \tspace before tab\n\n")
        sync.git(self.up, "add", "patches/example.patch")
        sync.git(self.up, "commit", "-m", "upstream patch with whitespace")
        sync.sync()
        self.assertNotEqual(self.head(self.origin), self.base)
        self.assertEqual(self.head(self.local), self.head(self.origin))
        self.assertFalse(list(self.root.glob("yo-upstream.*")))

    def test_wrong_remote(self):
        sync.git(self.local, "remote", "set-url", "--push", "upstream", str(self.up))
        with self.assertRaisesRegex(RuntimeError, "unexpected upstream"):
            sync.sync()


if __name__ == "__main__":
    unittest.main()
