"""Build the read-only local reviewer input from flow_snapshot output."""
import json
import re
import subprocess
import sys
from pathlib import Path


def material(work, issue):
    def load(name):
        return json.loads((work / name).read_bytes())

    source = load("source.json")
    ticket = load("issue.json")
    if ticket["number"] != issue or source["target"] != "develop":
        raise ValueError("Issue or target does not match the review assignment")
    paths = [entry["filename"] for entry in load("files.json")]
    # flow_snapshot disables rename detection and text conversion. Each unquoted
    # header must correspond to the same entry in its NUL-delimited path list.
    diff = (work / "diff").read_bytes().decode("utf-8")
    patches = re.split(r"(?m)(?=^diff --git )", diff)
    if patches.pop(0) or not paths or len(paths) != len(patches) or len(set(paths)) != len(paths):
        raise ValueError("Incomplete immutable patch")
    files = []
    for path, patch in zip(paths, patches):
        if not patch.startswith(f"diff --git a/{path} b/{path}\n"):
            raise ValueError("Cannot verify patch path")
        if "\nGIT binary patch\n" in patch or "\x00" in patch:
            raise ValueError("Binary changes need another reviewer")
        files.append({"path": path, "previous_path": None, "diff": patch})
    return {"issue": issue, "title": ticket["title"], "brief": ticket["body"] or "",
            "comments": [{"author": item["user"]["login"], "body": item["body"] or ""}
                         for item in load("comments.json")],
            "head": source["head"], "files": files}


def main():
    work = Path(sys.argv[1]).resolve(strict=True)
    output = work / "local-input.json"
    output.unlink(missing_ok=True)
    # Reject large inputs before decoding or sending anything to inference.
    if sum((work / name).stat().st_size for name in
           ("diff", "comments.json", "issue.json", "files.json")) > 2_000_000:
        raise ValueError("Input exceeds the review budget")
    raw = work / "local-input.raw"
    try:
        original = material(work, int(sys.argv[2]))
        raw.write_text(json.dumps(original, ensure_ascii=False))
        lib = Path(__file__).resolve().parent
        subprocess.run(["bash", "-ec", '. "$1/common.sh"; . "$1/journal.sh"; journal_redact_json "$2" "$3"',
                        "local-review-input", str(lib), str(raw), str(output)], check=True)
        if json.loads(output.read_bytes()) != original:
            output.unlink()
            raise ValueError("Redaction changed the review evidence")
    finally:
        raw.unlink(missing_ok=True)


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError):
        sys.exit("Cannot prepare the complete scrubbed issue and immutable diff for local review")
