#!/usr/bin/env python3
"""Replay local GPU run receipts through the existing AI request/answer journal.

The operator supplies the dispatcher's tab-separated task ID/issue map. Dry run is
the default. Event timestamps bound the observed run, not queue or GPU occupancy.
Only verified receipt fields enter the journal. Remote prose stays in the source files.
"""
import argparse
import hashlib
import json
import math
import os
from pathlib import Path
import re
import stat
import subprocess
import tempfile

TASK = re.compile(r"[a-z0-9][a-z0-9-]{0,95}")
MODEL = re.compile(r"[A-Za-z0-9][A-Za-z0-9._:-]{0,95}")
SESSION = re.compile(r"ses_[A-Za-z0-9_-]{1,90}")
LIB = Path(__file__).resolve().parent / "lib"
LIMIT = 2 ** 53 - 1


def integer(value, minimum=0, maximum=LIMIT):
    if type(value) is not int or not minimum <= value <= maximum:
        raise ValueError("invalid numeric metadata")
    return value


def regular_file(path, limit):
    fd = os.open(path, os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW)
    stream = os.fdopen(fd, "rb")
    meta = os.fstat(fd)
    if not stat.S_ISREG(meta.st_mode) or meta.st_size > limit:
        stream.close()
        raise ValueError("unsupported evidence file")
    return stream


def issue_map(path):
    result = {}
    with regular_file(path, 4_000_000) as stream:
        for line in stream:
            task, issue = line.decode().strip().split("\t")
            if not TASK.fullmatch(task) or not re.fullmatch(r"(?:[1-9][0-9]{0,8}|null)", issue):
                raise ValueError("invalid issue mapping")
            if result.setdefault(task, issue) != issue:
                raise ValueError("conflicting issue mapping")
    return result


def event_evidence(path):
    session, first, last = None, None, None
    finished = 0
    fresh = cached = output = 0
    has_counts = True
    with regular_file(path, 128 * 1024 * 1024) as stream:
        for line in stream:
            if len(line) > 4 * 1024 * 1024:
                raise ValueError("oversized event")
            event = json.loads(line)
            identity = event.get("sessionID")
            if not isinstance(identity, str) or not SESSION.fullmatch(identity) or session not in (None, identity):
                raise ValueError("missing or ambiguous session")
            if event.get("type") == "step_finish":
                finished += 1
                try:
                    counts = event["part"]["tokens"]
                    fresh += integer(counts["input"])
                    cached += integer(counts["cache"]["read"])
                    output += integer(counts["output"])
                except (KeyError, TypeError, ValueError):
                    has_counts = False
            session = identity
            stamp = integer(event.get("timestamp"), 946684800000, 4102444799999)
            first = min(first, stamp) if first is not None else stamp
            last = max(last, stamp) if last is not None else stamp
    if not session:
        raise ValueError("no event timestamp")
    return session, first, last, (fresh, cached, output) if finished and has_counts else None


def read_run(directory, task):
    if directory.is_symlink() or not directory.is_dir():
        raise ValueError("missing or linked task directory")
    with regular_file(directory / "result.json", 16384) as stream:
        receipt = json.load(stream)
    model = receipt.get("model")
    if receipt.get("task") != task or not isinstance(model, str) or not MODEL.fullmatch(model):
        raise ValueError("invalid receipt identity")
    # Only a host-configured model corroborated by the receipt may be published.
    expected_model = os.environ.get("AI_GPU_MODEL", "qwen4-35b-a3b")
    model = expected_model if model == expected_model else "unknown"
    session, first, last, step_counts = event_evidence(directory / "events.jsonl")
    total = integer(receipt.get("tokens_in"))
    output = integer(receipt.get("tokens_out"))
    if receipt.get("tokens_in_cached") is not None or receipt.get("tokens_in_fresh") is not None:
        fresh = integer(receipt.get("tokens_in_fresh"))
        cached = integer(receipt.get("tokens_in_cached"))
        if total != fresh + cached:
            raise ValueError("inconsistent cache accounting")
    elif step_counts and total == step_counts[0] + step_counts[1] and output == step_counts[2]:
        cached = step_counts[1]
    else:
        cached = None
    minutes = receipt.get("minutes")
    if type(minutes) not in (float, int) or not math.isfinite(minutes) or not 0 <= minutes <= 10080:
        raise ValueError("invalid duration")
    code = integer(receipt.get("exit"), 0, 255)
    summary = f"GPU task {task} returned exit {code}. Runner elapsed minutes: {minutes}."
    if cached is None:
        summary += f" Gross input tokens: {total}. Cache split unknown."
    return model, session, first, last, total, cached, output, round(minutes * 60000), summary


WRITE = r"""
set -eu
. "$1/common.sh"
. "$1/journal.sh"
IFS= read -r native_session
J_AGENT=ollama J_SENDER=local-queue J_RECIPIENT=ollama J_EVENT=prompt J_SESSION=$native_session J_TURN=1
J_MODEL=$3 J_EPOCH=$4 J_EXTRA="role: gpu-development"
if [ -n "${11}" ]; then J_EXTRA+=$'\n'"parent_session: ${11}"; fi
journal_write "${10}/request" "$2"
[ -n "$JOURNAL_FILE" ] && [ -f "$(journal_path "${JOURNAL_FILE#ai-log/}")" ] || exit 1
request=$JOURNAL_FILE
journal_reset
J_AGENT=ollama J_SENDER=ollama J_RECIPIENT=local-queue J_EVENT=answer J_SESSION=$native_session J_TURN=1
J_MODEL=$3 J_EPOCH=$5 J_ANSWERS=${request#ai-log/}
J_EXTRA=$(printf 'role: gpu-development\ntokens:\n  output: %s\n  duration_ms: %s' "$8" "$9")
if [ -n "$7" ]; then J_EXTRA+=$'\n'"$(printf '  input: %s\n  cached_input: %s' "$6" "$7")"; fi
if [ -n "${11}" ]; then J_EXTRA+=$'\n'"parent_session: ${11}"; fi
journal_write "${10}/response" "$2"
[ -n "$JOURNAL_FILE" ] && [ -f "$(journal_path "${JOURNAL_FILE#ai-log/}")" ]
"""


def write_run(task, issue, run, parent_session):
    model, session, first, last, total, cached, output, duration, summary = run
    issue_label = f"issue #{issue}" if issue != "null" else "work without a verified issue"
    with tempfile.TemporaryDirectory() as tmp:
        request = f"GPU task {task} dispatched for {issue_label}."
        if not parent_session:
            request += " Historical run metadata."
        summary += " Original task and answer text remain with the GPU runner."
        (Path(tmp) / "request").write_text(request + "\n", encoding="utf-8")
        (Path(tmp) / "response").write_text(summary + "\n", encoding="utf-8")
        public_session = "gpu-" + hashlib.sha256(session.encode("ascii")).hexdigest()
        args = [LIB, public_session, model, first // 1000, last // 1000, total, cached if cached is not None else "", output, duration, tmp, parent_session or ""]
        subprocess.run(["bash", "-c", WRITE, "gpu-journal", *map(str, args)],
                       env={**os.environ, "AI_ISSUE": issue}, input=session + "\n", text=True, check=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--results", required=True, type=Path)
    parser.add_argument("--map", required=True, type=Path)
    parser.add_argument("--task", help="process only this mapped task after its runner returns")
    parser.add_argument("--parent-session", help="dispatch session for this single live task")
    parser.add_argument("--after-ms", type=int, help="earliest valid event time of the invoked dispatch")
    parser.add_argument("--apply", action="store_true", help="write the validated pairs (default: dry run)")
    args = parser.parse_args()
    try:
        tasks = issue_map(args.map)
    except (OSError, ValueError):
        parser.error("unreadable or invalid issue map")
    if args.parent_session or args.after_ms is not None:
        if not (args.task and args.after_ms and re.fullmatch(r"gpu-dispatch-[0-9a-fA-F-]{36}", args.parent_session or "")):
            parser.error("a bound dispatch needs a task, parent session and dispatch timestamp")
    if args.task:
        if args.task not in tasks:
            parser.error("task has no trusted issue mapping")
        tasks = {args.task: tasks[args.task]}
    errors = 0
    for task, issue in tasks.items():
        try:
            run = read_run(args.results / task, task)
            if args.after_ms is not None and run[2] < args.after_ms:
                raise ValueError("receipt predates dispatch")
            if args.apply:
                write_run(task, issue, run, args.parent_session)
            print(f"{task} #{issue}: {'reconciled' if args.apply else 'validated'}")
        except (ValueError, KeyError, TypeError, AttributeError, OSError, subprocess.SubprocessError):
            errors += 1
            print(f"{task} #{issue}: incomplete or invalid evidence, or journal write failed")
    return int(bool(errors))


if __name__ == "__main__":
    raise SystemExit(main())
