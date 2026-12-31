#!/usr/bin/env python3
"""Tool doubles for check.test.sh's fixtures, not general purpose linters."""
import glob
import json
import os
from pathlib import Path
import re
import subprocess
import sys

tool = Path(sys.argv[0]).name
args = sys.argv[1:]
if os.environ.get("CHECK_TOOL_LOG"):
    with open(os.environ["CHECK_TOOL_LOG"], "a") as log:
        log.write(tool + "\n" + "".join(f"<{arg}>\n" for arg in args))

if tool == "gitleaks":
    assert "--redact" in args
    if args[0] == "git":
        # Fixtures start with a clean commit; staged and working changes are the subjects.
        cmd = ["git", "diff"] + (["--cached"] if "--staged" in args else [])
        content = subprocess.check_output(cmd).decode()
    else:
        assert args[0] == "dir"
        content = "".join(p.read_text() for p in Path(args[-1]).rglob("*") if p.is_file())
    if "ghp_" in content:
        print("secret found: REDACTED")
        sys.exit(1)
    sys.exit(0)

if tool == "markdownlint-cli2":
    if args:
        assert args[:2] == ["--no-globs", "--"]
        assert all(arg.startswith(":./") for arg in args[2:])
        paths = [Path(arg[1:]) for arg in args[2:]]
    else:
        config = re.sub(r"^\s*//.*$", "", Path(".markdownlint-cli2.jsonc").read_text(), flags=re.M)
        paths = [Path(p) for pattern in json.loads(config)["globs"] for p in glob.glob(pattern, recursive=True)]
    rc = 0
    for path in paths:
        print(path)
        if "\n\n\n" in path.read_text():
            print(f"{path}: MD012 Multiple consecutive blank lines", file=sys.stderr)
            rc = 1
    sys.exit(rc)

assert tool == "lychee"
assert args[:3] == ["--offline", "--no-progress", "--root-dir"]
assert args[4] == "--exclude"
root, exclude = Path(args[3]), args[5]
paths = []
for pattern in args[6:]:
    matches = glob.glob(pattern)
    assert matches, f"unresolved file argument: {pattern}"
    for match in matches:
        path = Path(match)
        paths.extend(path.rglob("*.md") if path.is_dir() else [path])
rc = 0
for path in paths:
    print(path)
    for link in re.findall(r"\]\(([^)]+)\)", path.read_text()):
        target = root / link.lstrip("/") if link.startswith("/") else path.parent / link
        if not re.search(exclude, target.resolve().as_uri()) and not target.exists():
            print(f"missing link: {link}")
            rc = 1
sys.exit(rc)
