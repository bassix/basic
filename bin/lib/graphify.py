"""Pinned, local AST navigation over tracked code; no application dependency."""

import argparse
import fcntl
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time

VERSION = "0.9.102"
HOME = Path(__file__).resolve().parents[2]
PREFIXES = ("backend/src/", "backend/tests/", "frontend/apps/", "frontend/libs/",
            "frontend/e2e/", "frontend/scripts/", "frontend/tools/", "bin/")
EXTENSIONS = {".php", ".ts", ".tsx", ".js", ".mjs", ".cjs", ".py", ".sh"}
EXCLUDED = {"vendor", "node_modules", "var", "dist", "build", "coverage", "uploads", "secrets"}
STALE = ("Index missing or stale for this checkout; run bin/graphify.sh ensure. "
         "Read-only agents: ask the lead to build, or use focused rg/source reads.")
BUSY = "Graphify is busy in this checkout; retry after it finishes."


def configure(root):
    """Point every path at one checkout: this one, or another worktree of the same repository (#517)."""
    global ROOT, CACHE, GRAPH, MANIFEST
    ROOT = root
    CACHE = ROOT / ".cache" / "graphify"
    GRAPH = CACHE / "graph.json"
    MANIFEST = CACHE / "manifest.json"


configure(HOME)


def git(*args, cwd=None):
    env = {key: value for key, value in os.environ.items() if not key.startswith("GIT_")}
    return subprocess.check_output(["git", "-C", str(cwd or ROOT), *args], env=env,
                                   stderr=subprocess.DEVNULL)


def common_dir(path):
    return Path(git("rev-parse", "--path-format=absolute", "--git-common-dir",
                    cwd=path).decode().strip()).resolve()


def checkout(path):
    """Accept only the top level of a checkout that shares the Git directory of this script."""
    root = Path(path).resolve()
    try:
        top = Path(git("rev-parse", "--show-toplevel", cwd=root).decode().strip()).resolve()
        same = common_dir(root) == common_dir(HOME)
    except (OSError, subprocess.CalledProcessError):
        raise ValueError("Not a checkout: " + str(path))
    if top != root or not same:
        raise ValueError("Not a checkout of this repository: " + str(path))
    return root


def inputs():
    """Read only tracked, ordinary code files; never follow a source symlink."""
    files = {}
    for name in sorted(git("ls-files", "-z").decode().split("\0")):
        path = Path(name)
        if (not name.startswith(PREFIXES) or path.suffix not in EXTENSIONS
                or any(p.startswith(".") or p in EXCLUDED for p in path.parts)):
            continue
        source = ROOT / path
        if source.resolve() != source or not source.is_file() or source.is_symlink():
            continue
        files[name] = source.read_bytes()
    return files


def identity(files):
    digest = hashlib.sha256()
    for name, content in files.items():
        digest.update(name.encode() + b"\0" + hashlib.sha256(content).digest())
    return {"root": str(ROOT), "head": git("rev-parse", "HEAD").decode().strip(),
            "version": VERSION, "digest": digest.hexdigest(), "files": len(files)}


def environment():
    # Do not inherit API credentials, Graphify overrides, query logging or user skills.
    return {"PATH": os.environ.get("PATH", "/usr/bin:/bin"),
            "HOME": str(CACHE / "home"), "TMPDIR": str(CACHE / "tmp"),
            "LANG": "en_US.UTF-8", "PYTHONNOUSERSITE": "1",
            "GRAPHIFY_OUT": "graphify-out", "GRAPHIFY_NO_TIPS": "1",
            "GRAPHIFY_QUERY_LOG_DISABLE": "1"}


def tool_home():
    """The Graphify directory of the main copy: one pinned tool for all of its worktrees (#517)."""
    common = common_dir(HOME)
    return (common.parent if common.name == ".git" else HOME) / ".cache" / "graphify"


def tool_python():
    """The main copy's completely installed tool; never one inside a checkout served with --root, whose files
    may come from an untrusted head under review (#517)."""
    home = tool_home()
    python = home / "tool/bin/python"
    if home.resolve() == home and (home / "tool").resolve() == home / "tool" and (home / "tool.ok").is_file():
        return python if python.exists() else None
    return None


def tool():
    python = tool_python()
    if python is None:
        raise ValueError("Graphify is not installed here; run bin/graphify.sh setup.")
    installed = subprocess.check_output(
        [str(python), "-I", "-c", "from importlib.metadata import version; print(version('graphifyy'))"],
        env=environment(), text=True).strip()
    if installed != VERSION:
        raise ValueError("Graphify version differs; run bin/graphify.sh setup.")
    return [str(python), "-I", "-m", "graphify"]


def setup(out, missing_only=False):
    """Install into the main copy, one installation at a time; tool.ok marks a complete installation."""
    home = tool_home()
    home.mkdir(parents=True, exist_ok=True)
    names = ("tool", "uv", "python", "tool.ok", "install.lock")
    if home.resolve() != home or any((home / name).is_symlink() for name in names):
        raise ValueError("The Graphify tool directory must hold ordinary files: " + str(home))
    with (home / "install.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        if missing_only and tool_python() is not None:
            return  # another checkout installed it while this one waited
        (home / "tool.ok").unlink(missing_ok=True)
        MANIFEST.unlink(missing_ok=True)
        env = dict(os.environ, UV_CACHE_DIR=str(home / "uv"), UV_PYTHON_INSTALL_DIR=str(home / "python"))
        subprocess.run(["uv", "venv", "--clear", "--python", ">=3.10", str(home / "tool")],
                       env=env, check=True)
        subprocess.run(["uv", "pip", "install", "--python", str(home / "tool/bin/python"),
                        "graphifyy==" + VERSION], env=env, check=True)
        (home / "tool.ok").write_text(VERSION + "\n")
    if out:
        print("Graphify " + VERSION + " installed locally; next: bin/graphify.sh ensure", file=out)


def read_json(path):
    """Metadata, or None when it is missing or damaged; damaged metadata counts as stale (#517)."""
    try:
        return json.loads(path.read_text())
    except (OSError, ValueError):
        return None


def write_json(path, data):
    temporary = path.with_name(path.name + ".tmp")
    temporary.write_text(json.dumps(data))
    temporary.replace(path)


def build(files, stamp, out):
    # Marked as failed until it succeeds, so a prompt hook does not retry a broken or killed build (#517).
    write_json(CACHE / "failed.json", stamp)
    for leftover in CACHE.glob("build-*"):  # from a killed build; every caller holds the exclusive lock
        shutil.rmtree(leftover, ignore_errors=True)
    command = tool()
    if not files:
        raise ValueError("No tracked code to index.")
    # A fresh snapshot prevents deleted symbols and old semantic data surviving a rebuild.
    with tempfile.TemporaryDirectory(dir=CACHE, prefix="build-") as directory:
        stage = Path(directory)
        source = stage / "source"
        for name, content in files.items():
            target = source / name
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(content)
        with (CACHE / "build.log").open("w") as log:
            result = subprocess.run(command + ["extract", str(source), "--code-only",
                                    "--no-cluster", "--max-workers", "2", "--out", str(stage)],
                                    cwd=stage, env=environment(), stdout=log, stderr=log)
        if result.returncode:
            raise ValueError("Extraction failed; inspect .cache/graphify/build.log locally.")
        if identity(inputs()) != stamp:
            raise ValueError("Code changed during extraction; run bin/graphify.sh build again.")
        output = stage / "graphify-out/graph.json"
        data = json.loads(output.read_text())
        output.replace(GRAPH)
        write_json(MANIFEST, stamp)
        (CACHE / "failed.json").unlink()
        if not out:
            return
        print("Indexed %s files: %s nodes, %s edges (local AST only)." %
              (len(files), len(data["nodes"]), len(data["edges"])), file=out)
        warnings = [line.strip() for line in (CACHE / "build.log").read_text().splitlines()
                    if line.lstrip().startswith("warning:")]
        for warning in warnings[:3]:
            print(warning[:400], file=out)


def fresh(stamp):
    return GRAPH.is_file() and read_json(MANIFEST) == stamp


def require_fresh(stamp):
    if not fresh(stamp):
        raise ValueError(STALE)


def locked(writing, wait=True):
    """Hold the checkout lock; a running build is awaited for up to two minutes instead of failing at once."""
    handle = (CACHE / "lock").open("a" if writing else "r")
    deadline = time.monotonic() + (120 if wait else 0)
    while True:
        try:
            fcntl.flock(handle, (fcntl.LOCK_EX if writing else fcntl.LOCK_SH) | fcntl.LOCK_NB)
            return handle
        except BlockingIOError:
            if time.monotonic() >= deadline:
                handle.close()
                raise ValueError(BUSY)
            time.sleep(0.5)


def writable():
    try:
        CACHE.mkdir(parents=True, exist_ok=True)
        for name in ("home", "tmp"):
            (CACHE / name).mkdir(exist_ok=True)
        with (CACHE / "lock").open("a"):
            return True
    except OSError:
        return False


def in_background():
    """Prompt hooks (#517): a missing or stale index (checkout, pull or code change) is rebuilt in the
    background, so the prompt never waits; silent, no install, no retry of code whose build failed."""
    if tool_python() is None:
        raise ValueError("Graphify is not installed; run make graphify in the main copy.")
    try:
        lock = locked(True, wait=False)
    except ValueError:
        return  # this checkout is being built right now
    with lock:
        stamp = identity(inputs())
        if fresh(stamp) or read_json(CACHE / "failed.json") == stamp:
            return
        with (CACHE / "ensure.log").open("w") as log:
            subprocess.Popen([sys.executable, "-I", str(Path(__file__).resolve()), "ensure", "--quiet",
                              "--root", str(ROOT)], stdin=subprocess.DEVNULL, stdout=log, stderr=log,
                             start_new_session=True)


def update(args, out):
    """setup, build or ensure under the exclusive lock; ensure installs only when nothing is installed and
    builds only when the index is not current (#517)."""
    if args.hook:
        in_background()
        return
    with locked(True):
        if args.command == "setup":
            setup(out)
            return
        if args.command == "ensure" and tool_python() is None:
            setup(out, missing_only=True)
        files = inputs()
        stamp = identity(files)
        if args.command == "ensure" and fresh(stamp):
            if out:
                print("Fresh: %s tracked code files, head %s." % (stamp["files"], stamp["head"]),
                      file=out)
            return
        build(files, stamp, out)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["setup", "build", "ensure", "status", "query", "path"])
    parser.add_argument("terms", nargs="*")
    parser.add_argument("--root", help="another checkout of this repository (scripted checkouts)")
    parser.add_argument("--quiet", action="store_true", help="print nothing unless it fails")
    parser.add_argument("--hook", action="store_true",
                        help="prompt hooks: rebuild a stale index in the background; never install or wait")
    args = parser.parse_args()
    expected = {"setup": 0, "build": 0, "ensure": 0, "status": 0, "query": 1, "path": 2}[args.command]
    if len(args.terms) != expected:
        parser.error("%s requires %s argument(s)" % (args.command, expected))
    if args.root:
        configure(checkout(args.root))
    if args.hook and args.command != "ensure":
        parser.error("--hook belongs to ensure")
    if git("ls-files", "--", ".cache"):
        raise ValueError("This checkout tracks files under .cache; Graphify refuses to run anything from it.")
    os.umask(0o077)
    if (ROOT / ".cache").resolve() != ROOT / ".cache" or CACHE.resolve() != CACHE:
        raise ValueError("Cache must be an ordinary directory inside this checkout.")
    for name in ("home", "tmp", "lock", "graph.json", "manifest.json", "build.log", "tool"):
        if (CACHE / name).is_symlink():
            raise ValueError("Cache entries must not be symlinks: " + name)
    out = None if args.quiet else sys.stdout
    if args.command in ("setup", "build", "ensure"):
        if not writable():
            raise ValueError("The Graphify cache of this checkout is not writable.")
        update(args, out)
        return
    if args.command != "status" and tool_python() is not None and writable():
        # Build on use (#517): a lookup never answers from a stale graph when this checkout can rebuild it.
        with locked(False):
            stale = not fresh(identity(inputs()))
        if stale:
            with locked(True):
                files = inputs()
                stamp = identity(files)
                if not fresh(stamp):
                    build(files, stamp, sys.stderr)
    if not (CACHE / "lock").is_file():
        raise ValueError(STALE)
    with locked(False):
        files = inputs()
        stamp = identity(files)
        require_fresh(stamp)
        if args.command == "status":
            print("Fresh: %s tracked code files, head %s." % (stamp["files"], stamp["head"]))
            return
        command = tool() + [args.command, *args.terms, "--graph", str(GRAPH)]
        if args.command == "query":
            command += ["--budget", "1000"]
        result = subprocess.run(command, cwd=CACHE, env=environment(),
                                stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        output = result.stdout
        print(output[:4000], end="")
        if len(output) > 4000:
            print("\n[Output capped at 4000 characters; narrow the query or read the named source.]")
        sys.exit(result.returncode)


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        print("graphify: " + str(error), file=sys.stderr)
        sys.exit(1)
