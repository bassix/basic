"""Use the same checkout-local freeze check as the shell wrappers."""
from pathlib import Path
import subprocess
import sys


def check():
    try:
        if subprocess.run([Path(__file__).resolve().parents[1] / "factory-stop.sh", "check"]).returncode == 0:
            return
    except OSError:
        print("FACTORY STOPPED: checker unavailable", file=sys.stderr)
    raise SystemExit(7)
