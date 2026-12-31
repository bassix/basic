#!/usr/bin/env python3
"""Minimal crew: one local coder agent, gates decided by exit codes, for small tasks (#946).

    bin/ai-crew.py <issue> <task.md> [--name short-name] [--model M] [--minutes 20]

The Claude PO writes task.md; the script does the rest in .cache/worktrees/ollama-<issue> (branch feature/<issue>-<name>):

    # <title>                   one line, becomes the commit subject
    SP: 2                       at most 3
    ## Goal / ## Acceptance     prose for the coder
    ## Files                    bullets: the files the coder may write (at most 5)
    ## Context                  optional bullets: extra files it may only read
    ## Gate                     a fenced command: the named test; `make check-fast` runs first

One agent (qwen3-coder-next) with read_file, write_file and edit_file only; no shell. The SCRIPT runs the gate, never the model:
at most 3 gate rounds, each fed the last 40 failure lines, the same failure twice means stop, 20 minutes in total.
Green: an ollama-bot commit (never pushed) plus .cache/ollama-crew/<issue>/result.md and diff.patch for Claude to review.
Stuck: no commit, the same files with the log; Claude does the task itself. Every run appends one metrics line
(first-try green, rounds, minutes) to ai-log/ollama-crew.jsonl: investment stops below about 50% green on the first 10.
"""
import argparse
import contextlib
import hashlib
import json
import os
import re
import signal
import subprocess
import sys
import tempfile
import time
from pathlib import Path

sys.dont_write_bytecode = True  # no __pycache__ in bin/
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "lib"))
import ollama_client as oc  # noqa: E402

if __name__ == "__main__":
    oc.check()
# Local only: CrewAI phones home and defaults to OpenAI unless told otherwise.
os.environ["NO_PROXY"] = os.environ["no_proxy"] = "*"
os.environ.update(CREWAI_DISABLE_TELEMETRY="true", OTEL_SDK_DISABLED="true", CREWAI_TRACING_ENABLED="false")

MODEL = os.environ.get("AI_CREW_MODEL", "qwen3-coder-next:q4_K_M")
MAX_FILES, MAX_SP, MAX_ROUNDS, TAIL = 5, 3, 3, 40
MIN_GATE_SECONDS = 30
RULES = """Rules (each one cost the previous project hours):
- Read the task first. A failing gate means your code is wrong until proven otherwise; do not blame the environment.
- Your deliverable is changed files, not prose: use edit_file for a small change to an existing file (the old text must occur exactly once) and write_file for a new or fully rewritten file. Then stop.
- A refused tool call (path not allowed, repeated call) is final: do not repeat it, work with what is allowed.
- When the gate fails, change only what the failure output points at. Never rewrite test and code alternately.
- You have a hard iteration cap; write the files early instead of exploring."""


# --- task.md ---------------------------------------------------------------------------------------------------
# Files the model must never write: the gates themselves, shared libraries and secrets (#951).
PROTECTED = re.compile(r"^(Makefile|bin/check/.*|bin/lib/.*|(.*/)?\.env[^/]*|(.*/)?\.accounts[^/]*)$", re.IGNORECASE)  # macOS volumes are case-insensitive


def protected(path):
    return bool(PROTECTED.match(os.path.normpath(str(path))))


def section(text, name):
    m = re.search(rf"^##\s+{name}\s*$\n(.*?)(?=^##\s|\Z)", text, re.M | re.S | re.I)
    return m.group(1).strip() if m else ""


def bullets(block):
    return [re.sub(r"^[-*]\s*`?([^`\s]+)`?.*$", r"\1", line.strip()) for line in block.splitlines() if re.match(r"\s*[-*]\s", line)]


def parse_task(text):
    """Return the task as a dict; raises ValueError naming what is wrong (the PO fixes task.md, not the model)."""
    title = re.search(r"^#\s+(.+)$", text, re.M)
    sp = re.search(r"^SP:\s*(\d+)", text, re.M)
    gate = re.search(r"```[a-z]*\n(.*?)```", section(text, "Gate"), re.S)
    task = {"title": title.group(1).strip() if title else "", "sp": int(sp.group(1)) if sp else 0,
            "goal": section(text, "Goal"), "acceptance": section(text, "Acceptance"),
            "files": bullets(section(text, "Files")), "context": bullets(section(text, "Context")),
            "gate": gate.group(1).strip() if gate else ""}
    problems = [msg for bad, msg in [
        (not task["title"], "missing '# <title>'"), (not task["sp"], "missing 'SP: <n>'"),
        (task["sp"] > MAX_SP, f"SP {task['sp']} is above {MAX_SP}: Claude does it"),
        (not task["goal"], "missing '## Goal'"), (not task["acceptance"], "missing '## Acceptance'"),
        (not task["files"], "'## Files' lists no file"),
        (len(task["files"]) > MAX_FILES, f"more than {MAX_FILES} files: Claude does it"),
        (any(protected(f) for f in task["files"]),
         "'## Files' names a protected path (Makefile, bin/check/, bin/lib/, .env*): Claude does it"),
        (not task["gate"], "'## Gate' needs a fenced command (the named test)")] if bad]
    if problems:
        raise ValueError("; ".join(problems))
    return task


# --- tools the coder gets --------------------------------------------------------------------------------------
class Toolbox:
    """read_file and write_file confined to the task's allow-list; refusals are answers, not exceptions (L-0082)."""

    def __init__(self, root, write, read=()):
        norm = os.path.normpath
        self.root, self.write_ok = Path(root).resolve(), {norm(p) for p in write}
        self.read_ok = self.write_ok | {norm(p) for p in read}
        self.calls, self.last_write = {}, {}

    def _refuse(self, path, allowed, writing=False):
        rel = os.path.normpath(str(path))
        if os.path.isabs(rel) or rel.startswith("..") or rel not in allowed or (writing and protected(rel)) or re.search(r"(^|/)\.(env|accounts)", rel):
            return None, f"REFUSED: '{path}' is not in the allow-list {sorted(allowed)}"
        full = self.root / rel
        # A symlink must never carry a write (or a read) out of the allow-list: no link component at all, and the
        # resolved target must stay below the root and pass the protected check again.
        probe = self.root
        for part in Path(rel).parts:
            probe = probe / part
            if probe.is_symlink():
                return None, f"REFUSED: '{path}' goes through a symlink"
        real = Path(os.path.realpath(full))
        if self.root != real and self.root not in real.parents:
            return None, f"REFUSED: '{path}' resolves outside the working tree"
        if writing and protected(real.relative_to(self.root)):
            return None, f"REFUSED: '{path}' resolves to a protected file"
        return full, None

    def _repeat(self, key):
        self.calls[key] = self.calls.get(key, 0) + 1
        return self.calls[key] > 2  # the third identical call is refused (L-0066)

    def read_file(self, path):
        full, err = self._refuse(path, self.read_ok)
        if err:
            return err
        if self._repeat(("read", str(path))):
            return "REFUSED: this file was already read twice; it has not changed. Write your files now."
        return full.read_text(encoding="utf-8") if full.is_file() else f"(file {path} does not exist yet)"

    def write_file(self, path, content):
        full, err = self._refuse(path, self.write_ok, writing=True)
        if err:
            return err
        digest = hashlib.sha256(content.encode()).hexdigest()
        if self.last_write.get(str(path)) == digest:
            return "REFUSED: identical content to your last write of this file; change something or stop."
        if len(content) > 200_000:
            return "REFUSED: file larger than 200 KB."
        full.parent.mkdir(parents=True, exist_ok=True)
        full.write_text(content, encoding="utf-8")
        self.last_write[str(path)] = digest
        return f"written {path} ({len(content)} bytes)"


    def edit_file(self, path, old, new):
        """Replace one exact, unique piece of an allowed file: small changes without rewriting the whole file."""
        full, err = self._refuse(path, self.write_ok, writing=True)
        if err:
            return err
        if not full.is_file():
            return f"REFUSED: {path} does not exist yet; create it with write_file."
        text = full.read_text(encoding="utf-8")
        if not old or text.count(old) != 1:
            return f"REFUSED: 'old' must occur exactly once in {path} (found {text.count(old) if old else 0})."
        full.write_text(text.replace(old, new, 1), encoding="utf-8")
        return f"edited {path}"


# --- gate and loop ---------------------------------------------------------------------------------------------
def gate_env():
    """Model-written code runs in the gate: PATH, HOME and the locale only, no tokens, no .env values (#951).
    The shell is not a login shell: its profile would reorder PATH and swap the Python that has Pillow, so tests that
    skip without Pillow passed without running (the first measured crew run, #947)."""
    keep = {k: v for k, v in os.environ.items() if k in ("PATH", "LANG", "LANGUAGE") or k.startswith("LC_")}
    if os.environ.get("AI_CREW_REAL_HOME") == "1":  # opt-in for gates that need caches or credentials in HOME
        keep["HOME"] = os.environ.get("HOME", "")
    return keep


def run_gate(root, command, timeout):
    """`make check-fast`, then the named test, judged by exit code only. Returns (exit code, last 40 output lines)."""
    home = tempfile.TemporaryDirectory(prefix="ai-crew-home-")  # model code must not see ~/.ssh or ~/.gitconfig
    env = {**gate_env(), "HOME": gate_env().get("HOME") or home.name}
    proc = subprocess.Popen(["bash", "-c", f"set -o pipefail; make check-fast && {command}"], cwd=root, env=env,
                            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, start_new_session=True)
    seconds = max(MIN_GATE_SECONDS, timeout)
    try:
        out, _ = proc.communicate(timeout=seconds)
        code = proc.returncode
    except subprocess.TimeoutExpired:
        with contextlib.suppress(ProcessLookupError):
            os.killpg(proc.pid, signal.SIGKILL)  # the whole group: a background child would keep the pipe open
        out, _ = proc.communicate()
        out, code = f"{out}\nGATE TIMEOUT after {int(seconds)} s", 124
    home.cleanup()
    return code, "\n".join(out.splitlines()[-TAIL:])


def judged_gate(root, task, seconds):
    """An untouched checkout must never count as green: the model that writes nothing gets told so, without a gate run."""
    files = [f for f in task["files"] if not protected(f)]
    if not git(root, "status", "--porcelain", "--", *files).stdout.strip():
        return 1, "NOTHING WRITTEN: none of the allowed files changed. Write them with write_file before you stop."
    return run_gate(root, task["gate"], seconds)


def signature(tail):
    """Same failure = same output ignoring numbers (timings, line counts, temp names)."""
    return hashlib.sha256(re.sub(r"\d+", "#", tail).encode()).hexdigest()


def brief(task, tail=None):
    parts = [RULES, f"# Task: {task['title']}", task["goal"], "## Acceptance\n" + task["acceptance"],
             "## You may write exactly these files\n" + "\n".join(task["files"])]
    if task["context"]:
        parts.append("## You may also read\n" + "\n".join(task["context"]))
    parts.append("## The gate (run by the system after you finish)\n" + task["gate"])
    if tail:
        parts.append(f"## The gate FAILED. Last {TAIL} lines:\n{tail}\nFix what this output points at.")
    return "\n\n".join(parts)


def crew_loop(task, coder, gate, deadline, clock=time.time):
    """coder(prompt, seconds_left) and gate(seconds_left) -> (rc, tail). Returns status, rounds and the last tail."""
    tail, seen = None, set()
    for rounds in range(1, MAX_ROUNDS + 1):
        left = deadline - clock()
        if left <= 0:
            return {"status": "stuck", "reason": "time limit", "rounds": rounds - 1, "tail": tail or ""}
        try:
            coder(brief(task, tail), left)
        except Exception as err:  # noqa: BLE001 - a coder crash or timeout is a stuck run with a result, not a traceback
            return {"status": "stuck", "reason": f"coder failed: {err.__class__.__name__}", "rounds": rounds,
                    "tail": f"{tail or ''}\n{err}"[-2000:]}
        rc, tail = gate(max(MIN_GATE_SECONDS, deadline - clock()))
        if rc == 0:
            return {"status": "green", "rounds": rounds, "tail": tail}
        if signature(tail) in seen:
            return {"status": "stuck", "reason": "same failure twice", "rounds": rounds, "tail": tail}
        seen.add(signature(tail))
    return {"status": "stuck", "reason": f"{MAX_ROUNDS} gate rounds used", "rounds": MAX_ROUNDS, "tail": tail}


def make_coder(box, model):
    """The single CrewAI agent; imported late so the self-tests need no CrewAI."""
    from crewai import LLM, Agent, Crew, Task
    from crewai.tools import tool

    @tool("read_file")
    def read_file(path: str) -> str:
        """Read one file (repository-relative path) of the task's allow-list."""
        return box.read_file(path)

    @tool("write_file")
    def write_file(path: str, content: str) -> str:
        """Write the complete content of one allowed file (repository-relative path)."""
        return box.write_file(path, content)

    @tool("edit_file")
    def edit_file(path: str, old: str, new: str) -> str:
        """Replace one exact piece of text (it must occur exactly once) in one allowed file. Prefer this for small changes."""
        return box.edit_file(path, old, new)

    llm = LLM(model=f"ollama/{model}", base_url=oc.base_url(), temperature=0)

    def coder(prompt, seconds):
        """One agent run; CrewAI's usage_metrics are summed into coder.usage."""
        agent = Agent(role="coder", goal="Make the files satisfy the task", backstory="A careful senior developer.",
                      llm=llm, tools=[read_file, write_file, edit_file], max_iter=25, max_execution_time=int(seconds),
                      allow_delegation=False, memory=False, verbose=False)
        job = Task(description=prompt, expected_output="The allowed files written; one line saying so.", agent=agent)
        oc.check()
        done = Crew(agents=[agent], tasks=[job], memory=False, verbose=False, tracing=False).kickoff()
        usage = getattr(done, "token_usage", None)
        coder.usage["input"] += getattr(usage, "prompt_tokens", 0) or 0
        coder.usage["output"] += getattr(usage, "completion_tokens", 0) or 0

    coder.usage = {"input": 0, "output": 0}
    return coder


# --- git, hand-back, metrics -----------------------------------------------------------------------------------
def git(root, *args, bot=False):
    ident = ["-c", "user.name=ollama-bot", "-c", "user.email=ollama-bot@example.invalid"] if bot else []
    return subprocess.run(["git", "-C", str(root), *ident, *args], capture_output=True, text=True)


def redact(text):
    return re.sub(r"(?i)((?:token|secret|password|passwd|api[_-]?key)\w*\s*[=:]\s*)\S+", r"\1[REDACTED]", text)


def hand_back(issue, task, root, result, minutes, results_dir):
    results_dir.mkdir(parents=True, exist_ok=True)
    files = [f for f in task["files"] if not protected(f)]  # same refusal as the Toolbox, before any git add
    git(root, "add", "-N", "--", *files)
    diff = git(root, "diff", "HEAD").stdout
    (results_dir / "diff.patch").write_text(diff, encoding="utf-8")
    stat = git(root, "diff", "HEAD", "--stat").stdout
    (results_dir / "result.md").write_text(
        f"# Crew result #{issue}: {task['title']}\n\nStatus: {result['status']}"
        f"{' (' + result['reason'] + ')' if result.get('reason') else ''}; gate rounds: {result['rounds']}; "
        f"minutes: {minutes:.1f}\n\n## Diff stat\n\n```\n{stat}```\n\n## Gate log tail\n\n```\n{redact(result['tail'])}\n```\n",
        encoding="utf-8")
    if result["status"] == "green":
        git(root, "add", "--", *files)
        done = git(root, "commit", "-m", f"chore(ollama): {task['title']} (#{issue})", bot=True)
        if done.returncode != 0:
            oc.die(f"commit failed: {done.stderr.strip()[-200:]}")


def log_metrics(issue, result, minutes, model):
    log_dir = Path(os.environ.get("AI_LOG_DIR") or "ai-log")
    log_dir = log_dir if log_dir.is_absolute() else oc.main_root() / log_dir
    log_dir.mkdir(parents=True, exist_ok=True)
    line = {"ts": time.strftime("%Y-%m-%dT%H:%M:%S"), "issue": issue, "model": model, "status": result["status"],
            "first_try_green": result["status"] == "green" and result["rounds"] == 1, "rounds": result["rounds"],
            "minutes": round(minutes, 1)}
    with open(log_dir / "ollama-crew.jsonl", "a", encoding="utf-8") as fh:
        fh.write(json.dumps(line) + "\n")


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("issue")
    ap.add_argument("task_file")
    ap.add_argument("--name", help="branch short name (default: from the title)")
    ap.add_argument("--model", default=MODEL)
    ap.add_argument("--minutes", type=int, default=20)
    ap.add_argument("--base", default="origin/develop")
    args = ap.parse_args(argv)
    if not re.fullmatch(r"[1-9][0-9]*", args.issue):
        oc.die("a positive issue number is required")
    os.environ["AI_ISSUE"] = args.issue
    try:
        task = parse_task(Path(args.task_file).read_text(encoding="utf-8"))
    except (OSError, ValueError) as err:
        oc.die(f"task.md refused: {err}")
    name = args.name or re.sub(r"-+", "-", re.sub(r"[^a-z0-9]+", "-", task["title"].lower())).strip("-")[:40]
    if not re.fullmatch(r"[a-z0-9]+(-[a-z0-9]+)*", name or ""):
        oc.die("branch short name: lower-case letters, digits and single hyphens")
    try:
        import crewai  # noqa: F401
    except ImportError:
        venv = oc.main_root() / ".cache" / "crewai" / ".venv" / "bin" / "python"
        if venv.exists() and Path(sys.executable).resolve() != venv.resolve():
            os.execv(str(venv), [str(venv), *sys.argv])
        oc.die("CrewAI missing: expected .cache/crewai/.venv (Python 3.13, CrewAI 1.15)")

    main_copy = oc.main_root()
    root = main_copy / ".cache" / "worktrees" / f"ollama-{args.issue}"
    if root.exists():
        oc.die(f"{root} exists; remove it (git worktree remove --force) or inspect its result first")
    made = git(main_copy, "worktree", "add", "-q", "-b", f"feature/{args.issue}-{name}", str(root), args.base)
    if made.returncode != 0:
        oc.die(f"worktree not created: {made.stderr.strip()[-200:]}")
    started = time.time()
    box = Toolbox(root, task["files"], task["context"])
    with oc.lock("ai-crew"):
        oc.check()
        try:
            coder = make_coder(box, args.model)
            result = crew_loop(task, coder, lambda s: judged_gate(root, task, s), started + args.minutes * 60)
        finally:
            oc.unload(args.model)
    minutes = (time.time() - started) / 60
    results_dir = main_copy / ".cache" / "ollama-crew" / args.issue
    hand_back(args.issue, task, root, result, minutes, results_dir)
    log_metrics(args.issue, result, minutes, args.model)
    oc.journal("ai-crew", args.model, coder.usage["input"], coder.usage["output"], minutes * 60000, brief(task),
               f"{result['status']} after {result['rounds']} gate round(s)\n{redact(result['tail'])}")
    print(f"{result['status'].upper()} after {result['rounds']} gate round(s), {minutes:.1f} min. "
          f"Review: {results_dir}/result.md, {results_dir}/diff.patch; worktree {root}")
    return 0 if result["status"] == "green" else 3


if __name__ == "__main__":
    sys.exit(main())
