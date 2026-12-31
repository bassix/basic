"""Detect a change to the work issue while the local comparison is running."""
import hashlib
import json
from pathlib import Path
import re
import sys


def digest(issue, comments, pr, head):
    title, body = issue["title"], issue["body"]
    if not isinstance(title, str) or not isinstance(body, str) or not isinstance(comments, list):
        raise ValueError("Incomplete issue criteria")
    # Full-string matches are deliberate. A PO answer appended to a handoff
    # changes the digest, even when the PO uses a shared bot account.
    machine = re.compile(
        rf"(?:Review round [1-9][0-9]*(?:/3)? · PR #{pr} · {head}|"
        rf"Ready for (?:review|approval|merge):\s+PR #{pr}, head {head})\s*"
    )
    substantive = []
    for comment in comments:
        number, author, text = comment["id"], comment["user"]["login"], comment["body"]
        if type(number) is not int or number < 1 or not author or not isinstance(text, str):
            raise ValueError("Incomplete issue discussion")
        if author in {"claude-bot", "codex-bot"} and machine.fullmatch(text):
            continue
        # Findings and comparison reports contain free text. Include them in full.
        substantive.append((number, author, text))
    payload = [issue["number"], title, body, sorted(substantive)]
    return hashlib.sha256(json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode()).hexdigest()


if __name__ == "__main__":
    try:
        issue, comments, pr, head = sys.argv[1:]
        issue_file, discussion = Path(issue), Path(comments)
        if issue_file.stat().st_size + discussion.stat().st_size > 2_000_000:
            raise ValueError("Issue criteria exceed the local review budget")
        print(digest(json.loads(issue_file.read_bytes()), json.loads(discussion.read_bytes()), int(pr), head))
    except (OSError, ValueError, KeyError, TypeError):
        sys.exit("Cannot bind the issue criteria to the local review")
