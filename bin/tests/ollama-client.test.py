"""Self-test of bin/lib/ollama_client.py's lock: a failing owner-file write must not leave the lock behind (#951)."""
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "lib"))
import ollama_client as oc  # noqa: E402


class LockOwnerFile(unittest.TestCase):
    def test_failed_owner_write_releases_the_lock(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "l"
            os.environ["AI_OLLAMA_LOCK"] = str(path)
            os.environ.pop("AI_OLLAMA_LOCK_HELD", None)
            with mock.patch.object(Path, "write_text", side_effect=OSError("disk full")):
                with self.assertRaises(OSError), oc.lock("a", wait=0):
                    pass
            self.assertFalse(path.exists(), "the lock directory must not outlive the failed write")
            with oc.lock("b", wait=0):  # free again
                pass

    def test_alive_treats_permission_error_as_alive(self):
        with mock.patch.object(os, "kill", side_effect=PermissionError):
            self.assertTrue(oc._alive(1))
        with mock.patch.object(os, "kill", side_effect=ProcessLookupError):
            self.assertFalse(oc._alive(1))


if __name__ == "__main__":
    unittest.main()
