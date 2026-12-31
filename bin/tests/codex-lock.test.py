"""Protect admission writes against local directory and file redirection."""

from contextlib import redirect_stdout
import importlib.util
import io
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location("codex_lock", Path(__file__).parents[1] / "lib/codex-lock.py")
lock = importlib.util.module_from_spec(spec)
spec.loader.exec_module(lock)


class AdmissionSecurityTest(unittest.TestCase):
    def setUp(self):
        self.scratch = tempfile.TemporaryDirectory(dir=os.environ["LOCK_TEST_ROOT"])
        self.addCleanup(self.scratch.cleanup)
        self.root = Path(self.scratch.name) / "admission"
        self.root.mkdir(mode=0o700)
        self.base = self.root / "capacity"
        self.victim = Path(self.scratch.name) / "victim"
        self.victim.write_text("victim must stay unchanged\n")
        self.probe = patch.object(lock, "native_groups", return_value=[])
        self.probe.start()
        self.addCleanup(self.probe.stop)

    def acquire(self):
        with redirect_stdout(io.StringIO()):
            return lock.acquire(self.base, "1", "develop", "/repo", str(os.getpid()), True)

    def assert_victim_unchanged(self):
        self.assertEqual("victim must stay unchanged\n", self.victim.read_text())

    def test_private_creation_and_worker_publication(self):
        self.root.rmdir()
        self.assertEqual(0, self.acquire())
        for path, mode in [(self.root, 0o700), (self.base, 0o700),
                           (self.root / "capacity.guard", 0o600), (self.base / "owner", 0o600)]:
            self.assertEqual(mode, path.stat().st_mode & 0o777)
        with patch.object(lock.os, "execvp") as execute:
            lock.activate(str(os.getpid()), [str(self.base)], ["worker"])
        execute.assert_called_once_with("worker", ["worker"])
        self.assertIn(f"worker_pgid={os.getpgrp()}\n", (self.base / "owner").read_text())
        self.assertEqual(2, self.acquire())

    def test_unsafe_root_permissions_are_rejected_without_repair(self):
        for mode in [0o755, 0o770, 0o777]:
            with self.subTest(mode=oct(mode)):
                self.root.chmod(mode)
                with self.assertRaises(OSError):
                    self.acquire()
                self.assertEqual(mode, self.root.stat().st_mode & 0o777)
                self.assertEqual([], list(self.root.iterdir()))

    def test_attacker_owned_root_is_rejected_before_guard_creation(self):
        # Simulate a different caller UID without privileged chown or another local account.
        with patch.object(lock.os, "geteuid", return_value=os.geteuid() + 1):
            with self.assertRaises(PermissionError):
                self.acquire()
        self.assertEqual([], list(self.root.iterdir()))

    def test_symlinked_root_is_rejected(self):
        target = self.root.with_name("target")
        self.root.rename(target)
        self.root.symlink_to(target, target_is_directory=True)
        with self.assertRaises(OSError):
            self.acquire()
        self.assertEqual([], list(target.iterdir()))

    def test_redirected_capacity_directory_is_rejected(self):
        target = self.root / "target"
        target.mkdir(mode=0o700)
        (target / "owner").symlink_to(self.victim)
        self.base.symlink_to(target, target_is_directory=True)
        with self.assertRaises(OSError):
            self.acquire()
        self.assert_victim_unchanged()

    def test_guard_links_are_rejected(self):
        guard = self.root / "capacity.guard"
        for kind in ["symlink", "hardlink"]:
            with self.subTest(kind=kind):
                if kind == "symlink":
                    guard.symlink_to(self.victim)
                else:
                    os.link(self.victim, guard)
                with self.assertRaises(OSError):
                    self.acquire()
                self.assert_victim_unchanged()
                self.assertFalse(self.base.exists())
                guard.unlink()

    def test_owner_creation_cannot_follow_injected_links(self):
        mkdir = os.mkdir
        for kind in ["symlink", "hardlink"]:
            def inject_owner(path, *args, **kwargs):
                mkdir(path, *args, **kwargs)
                if path == "capacity":
                    if kind == "symlink":
                        (self.base / "owner").symlink_to(self.victim)
                    else:
                        os.link(self.victim, self.base / "owner")

            with self.subTest(kind=kind), patch.object(lock.os, "mkdir", side_effect=inject_owner):
                with self.assertRaises(OSError):
                    self.acquire()
            self.assert_victim_unchanged()
            (self.base / "owner").unlink()
            self.base.rmdir()

    def test_capacity_replacement_before_owner_creation_is_rejected(self):
        mkdir = os.mkdir

        def replace_slot(path, *args, **kwargs):
            mkdir(path, *args, **kwargs)
            if path == "capacity":
                self.base.rmdir()
                self.base.symlink_to(self.victim.parent, target_is_directory=True)

        with patch.object(lock.os, "mkdir", side_effect=replace_slot):
            with self.assertRaises(OSError):
                self.acquire()
        self.assertFalse((self.victim.parent / "owner").exists())
        self.assert_victim_unchanged()

    def test_activation_rejects_owner_and_guard_redirection(self):
        self.assertEqual(0, self.acquire())
        for path in [self.base / "owner", self.root / "capacity.guard"]:
            original = path.read_bytes()
            for kind in ["symlink", "hardlink"]:
                with self.subTest(path=path.name, kind=kind):
                    path.unlink()
                    if kind == "symlink":
                        path.symlink_to(self.victim)
                    else:
                        os.link(self.victim, path)
                    with patch.object(lock.os, "execvp") as execute:
                        with self.assertRaises(OSError):
                            lock.activate(str(os.getpid()), [str(self.base)], ["worker"])
                    execute.assert_not_called()
                    self.assert_victim_unchanged()
                    path.unlink()
                    path.write_bytes(original)
                    path.chmod(0o600)

    def test_owner_metadata_cannot_redirect_the_guard(self):
        self.assertEqual(0, self.acquire())
        owner = self.base / "owner"
        owner.write_text(f"pid={os.getpid()}\nguard={self.victim}\n")
        with patch.object(lock.os, "execvp") as execute:
            self.assertEqual(1, lock.activate(str(os.getpid()), [str(self.base)], ["worker"]))
        execute.assert_not_called()
        self.assert_victim_unchanged()


if __name__ == "__main__":
    unittest.main()
