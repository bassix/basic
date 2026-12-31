"""Shared helpers of the local-model workbench (bin/ai-images, bin/ai-demo.py, bin/ai-crew.py).

Loopback-only Ollama HTTP, the machine-wide heavy-model lock (.cache/ollama.lock, same directory protocol as
bin/lib/ollama-lock.sh) and the unload with keep_alive 0. Standard library only.
"""
import contextlib
import json
import os
import re
import signal
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

LOOPBACK = re.compile(r"^https?://(localhost|127\.0\.0\.1|\[::1\])(:[0-9]{1,5})?$")
from factory_stop import check


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def die(message, code=1):
    print(f"ERROR: {message}", file=sys.stderr)
    sys.exit(code)


def repo_root():
    return Path(__file__).resolve().parents[2]


def main_root():
    """The main working copy, also when called from a worktree under .cache/worktrees/."""
    root = repo_root()
    out = subprocess.run(["git", "-C", str(root), "rev-parse", "--path-format=absolute", "--git-common-dir"],
                         capture_output=True, text=True)
    common = out.stdout.strip()
    return Path(common[: -len("/.git")]) if out.returncode == 0 and common.endswith("/.git") else root


def inside_repo(path):
    """Resolve path and refuse anything outside this checkout (allow-list for every file the tools write)."""
    resolved = Path(path).resolve()
    if resolved != repo_root() and repo_root() not in resolved.parents:
        die(f"path outside the repository refused: {path}")
    return resolved


def base_url():
    url = (os.environ.get("OLLAMA_BASE_URL") or "http://localhost:11434").rstrip("/")
    if not LOOPBACK.match(url):
        die(f"OLLAMA_BASE_URL '{url}' is not local (allowed: localhost, 127.0.0.1, [::1]); no cloud")
    return url


def call(path, body=None, timeout=600):
    """POST (or GET without body) JSON to the local Ollama and return the decoded answer."""
    check()
    data = None if body is None else json.dumps(body).encode()
    req = urllib.request.Request(base_url() + path, data=data, headers={"Content-Type": "application/json"})
    try:
        with urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect).open(req, timeout=timeout) as resp:
            merged = {}  # a streamed answer is one JSON object per line; later lines (the final one) win
            for line in resp.read().decode().splitlines():
                if line.strip():
                    merged.update(json.loads(line))
            return merged
    except urllib.error.HTTPError as err:
        detail = err.read().decode(errors="replace")[:300]
        die(f"Ollama {path} failed: HTTP {err.code} {detail}")
    except (urllib.error.URLError, OSError, ValueError) as err:
        die(f"Ollama not reachable at {base_url()} ({err}). Start with: make ollama", code=2)


def resident_models():
    return [m.get("name") or m.get("model") for m in call("/api/ps", timeout=10).get("models", [])]


def unload(model):
    """Evict one model from memory (keep_alive 0). Harmless when it is not loaded or Ollama is down."""
    try:
        data = json.dumps({"model": model, "keep_alive": 0, "stream": False}).encode()
        req = urllib.request.Request(base_url() + "/api/generate", data=data, headers={"Content-Type": "application/json"})
        urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect).open(req, timeout=60).close()
        print(f"[memory] unloaded {model}", file=sys.stderr)
    except (SystemExit, OSError, ValueError):
        print(f"[memory] could not unload {model}", file=sys.stderr)


@contextlib.contextmanager
def lock(role, wait=None):
    """Hold .cache/ollama.lock: heavy local models run one at a time (51 GB coder + image model exceed 64 GB).

    mkdir is atomic; a lock is never broken: a dead owner is named and a person removes it. A run that waits longer
    than AI_OLLAMA_LOCK_WAIT seconds exits 2 (a helper, not a blocker). AI_OLLAMA_LOCK_HELD=1: the caller holds it."""
    if os.environ.get("AI_OLLAMA_LOCK_HELD") == "1":
        yield
        return
    path = Path(os.environ.get("AI_OLLAMA_LOCK") or main_root() / ".cache" / "ollama.lock")
    wait = int(os.environ.get("AI_OLLAMA_LOCK_WAIT", 2400)) if wait is None else wait
    path.parent.mkdir(parents=True, exist_ok=True)
    start = time.time()
    while True:
        try:
            path.mkdir()
            break
        except FileExistsError:
            owner = (path / "owner").read_text().strip().replace("\n", " ") if (path / "owner").exists() else "unknown"
            pid = re.search(r"pid=(\d+)", owner)
            if pid and not _alive(int(pid.group(1))):
                die(f"Ollama lock {path} is held by a dead process ({owner}); remove it with: rm -rf {path}", 2)
            if time.time() - start >= wait:
                die(f"Ollama lock still held after {wait} s ({owner}); {role} not started", 2)
            print(f"Waiting for the Ollama lock, held by: {owner}", file=sys.stderr)
            time.sleep(min(5, max(0.05, wait / 20)))
    previous = signal.signal(signal.SIGTERM, lambda *_: sys.exit(143))  # run the cleanup below on SIGTERM
    try:
        (path / "owner").write_text(f"pid={os.getpid()} role={role} started={time.strftime('%Y-%m-%dT%H:%M:%S')}\n")
        yield
    finally:
        signal.signal(signal.SIGTERM, previous)
        (path / "owner").unlink(missing_ok=True)
        with contextlib.suppress(OSError):
            path.rmdir()


def _alive(pid):
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    return True


def journal(tool, model, tokens_in, tokens_out, duration_ms, prompt, answer):
    """ai-log entry pair with the `tokens:` block of the Claude entries (token chart); a failure only warns."""
    script = Path(__file__).resolve().parent / "ollama-journal.sh"
    with tempfile.TemporaryDirectory() as tmp:
        for name, text in (("prompt", prompt), ("answer", answer)):
            (Path(tmp) / name).write_text(text or "(empty)", encoding="utf-8")
        run = subprocess.run(["/bin/bash", str(script), tool, model, str(int(tokens_in)), str(int(tokens_out)),
                              str(int(duration_ms)), f"{tmp}/prompt", f"{tmp}/answer"], capture_output=True, text=True)
    if run.returncode != 0:
        print(f"[ai-log] entry not written: {run.stderr.strip()[-150:]}", file=sys.stderr)
