#!/usr/bin/env python3
"""Identify the canonical prompt for the exact saved output of a successful Codex planner."""
from collections import deque
from pathlib import Path
import re
import sys

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent / "lib"))
from journal_paths import entry_path

NAME = rb"([A-Za-z0-9][A-Za-z0-9_.-]{0,249}\.md)"
FINISHED = re.compile(rb"Log: ai-log/" + NAME + rb", ai-log/" + NAME)
MAX_BYTES = 2 * 1024 * 1024


def plan_origin(plan, output_path, completion_log, journal):
    """Return a filename only. Unproven provenance never borrows a neighbouring planning run."""
    if not plan.strip() or len(plan) > MAX_BYTES or completion_log.is_symlink() or not completion_log.is_file():
        return ""
    if completion_log.stat().st_size > MAX_BYTES:
        return ""
    with completion_log.open("rb") as stream:
        ending = deque((line.rstrip(b"\r\n") for line in stream), maxlen=2)
    if len(ending) != 2 or ending[-1] != str(output_path).encode():
        return ""
    match = FINISHED.fullmatch(ending[0])
    if not match:
        return ""
    request, answer = (name.decode("ascii") for name in match.groups())
    for name in (request, answer):
        entry = entry_path(journal, name)
        if entry is None or not entry.is_file() or entry.stat().st_size > MAX_BYTES:
            return ""
    with entry_path(journal, request).open("rb") as stream:
        request_header, fence, _ = stream.read(8192).partition(b"\n```\n")
    if not fence or not re.search(rb"^event: (?:prompt|subagent-prompt)$", request_header, re.M):
        return ""
    # Only the canonical result named by the wrapper is compared. The public
    # reference contains neither the plan nor the trace appended by log_final.
    front, fence, body = entry_path(journal, answer).read_bytes().partition(b"\n```\n\n")
    if not fence or b"\nevent: review\n" not in front + b"\n" or b"\nanswers: " + request.encode() + b"\n" not in front + b"\n":
        return ""
    without_trace, separator, _ = body.rpartition(b"\n\n## Trace\n\n")
    exact = plan.rstrip(b"\n")
    if body.rstrip(b"\n") == exact or (separator and without_trace.rstrip(b"\n") == exact):
        return request
    return ""


if __name__ == "__main__":
    output, completion, directory = map(Path, sys.argv[1:])
    try:
        print(plan_origin(sys.stdin.buffer.read(MAX_BYTES + 1), output, completion, directory))
    except OSError:
        print("")
