"""Self-test of bin/ai-crew.py's own logic: task.md checks, the tool allow-list and repeat limits, the gate rounds and
stop rules, the hand-back commit and the metrics line. CrewAI and the model are not involved (the coder is a function)."""
import importlib.machinery
import importlib.util
import json
import os
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "lib"))
import ollama_client as oc  # noqa: E402

loader = importlib.machinery.SourceFileLoader("ai_crew", str(HERE.parent / "ai-crew.py"))
spec = importlib.util.spec_from_loader("ai_crew", loader)
crew = importlib.util.module_from_spec(spec)
loader.exec_module(crew)

TASK = """# Add the greeting helper
SP: 2

## Goal
Add `greet()` to src/greet.py.

## Files
- `src/greet.py`
- src/test_greet.py (the test)

## Context
- docs/style.md

## Gate
```bash
python3 -m unittest src.test_greet
```

## Acceptance
- greet("a") returns "hello a"
"""


def task(**changes):
    t = crew.parse_task(TASK)
    t.update(changes)
    return t


class Assignment(unittest.TestCase):
    def test_issue_required_before_reading_the_task(self):
        for issue in ("0", "09", "９", "9a", ""):
            with self.subTest(issue=issue), patch.object(Path, "read_text") as read:
                with self.assertRaises(SystemExit):
                    crew.main([issue, "task.md"])
                read.assert_not_called()

    def test_worker_inherits_the_assigned_issue(self):
        with patch.dict(os.environ, {"AI_ISSUE": "463"}), patch.object(Path, "read_text", return_value=""), \
                patch.object(crew, "parse_task", side_effect=RuntimeError("stop before dispatch")):
            with self.assertRaisesRegex(RuntimeError, "stop before dispatch"):
                crew.main(["9", "task.md"])
            self.assertEqual(os.environ["AI_ISSUE"], "9")


class TaskFile(unittest.TestCase):
    def test_parses_the_sections(self):
        t = crew.parse_task(TASK)
        self.assertEqual((t["title"], t["sp"]), ("Add the greeting helper", 2))
        self.assertEqual(t["files"], ["src/greet.py", "src/test_greet.py"])
        self.assertEqual(t["context"], ["docs/style.md"])
        self.assertEqual(t["gate"], "python3 -m unittest src.test_greet")

    def test_refusals(self):
        for text, expected in [(TASK.replace("SP: 2", "SP: 5"), "above 3"),
                               (TASK.replace("SP: 2\n", ""), "missing 'SP"),
                               (TASK.replace("- `src/greet.py`", "- a\n- b\n- c\n- d\n- e\n- f"), "more than 5"),
                               (TASK.split("## Gate")[0] + "## Acceptance\n- x\n", "Gate"),
                               (TASK.replace("## Files", "## Other"), "lists no file"),
                               *[(TASK.replace("- `src/greet.py`", f"- `{p}`"), "protected path")
                                 for p in ("Makefile", "bin/check/run.sh", "bin/lib/common.sh", ".env", ".env.dist",
                                           "./bin/lib/x.py", "backend/.env.local")]]:
            with self.assertRaises(ValueError, msg=expected) as cm:
                crew.parse_task(text)
            self.assertIn(expected, str(cm.exception))


class Tools(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        (self.root / "docs").mkdir()
        (self.root / "docs/style.md").write_text("style")
        (self.root / ".env").write_text("SECRET=1")
        self.box = crew.Toolbox(self.root, ["src/greet.py", "./src/test_greet.py"], ["docs/style.md"])

    def tearDown(self):
        self.tmp.cleanup()

    def test_write_only_the_allow_list(self):
        self.assertTrue(self.box.write_file("src/greet.py", "x").startswith("written"))
        self.assertEqual((self.root / "src/greet.py").read_text(), "x")
        self.assertTrue(self.box.write_file("src/test_greet.py", "t").startswith("written"))  # './' normalized
        for bad in ("src/other.py", "../escape.py", "/etc/passwd", "docs/style.md", ".env", "src/../src/x.py"):
            self.assertTrue(self.box.write_file(bad, "x").startswith("REFUSED"), bad)
        self.assertFalse((self.root.parent / "escape.py").exists())

    def test_read_allow_list_includes_context_but_never_secrets(self):
        self.assertEqual(self.box.read_file("docs/style.md"), "style")
        self.assertIn("does not exist yet", self.box.read_file("src/greet.py"))
        self.assertTrue(self.box.read_file(".env").startswith("REFUSED"))
        self.assertTrue(self.box.read_file("../x").startswith("REFUSED"))

    def test_edit_replaces_one_unique_piece(self):
        self.box.write_file("src/greet.py", "a = 1\nb = 1\nc = 2\n")
        self.assertEqual(self.box.edit_file("src/greet.py", "c = 2", "c = 3"), "edited src/greet.py")
        self.assertEqual((self.root / "src/greet.py").read_text(), "a = 1\nb = 1\nc = 3\n")
        self.assertTrue(self.box.edit_file("src/greet.py", "= 1", "= 9").startswith("REFUSED"))  # twice in the file
        self.assertTrue(self.box.edit_file("src/greet.py", "zzz", "x").startswith("REFUSED"))  # absent
        self.assertTrue(self.box.edit_file("src/test_greet.py", "a", "b").startswith("REFUSED"))  # no such file yet
        self.assertTrue(self.box.edit_file("docs/style.md", "style", "x").startswith("REFUSED"))  # read-only context
        self.assertEqual((self.root / "docs/style.md").read_text(), "style")

    def test_protected_files_are_readable_as_context_but_not_writable(self):
        (self.root / "bin/lib").mkdir(parents=True)
        (self.root / "bin/lib/x.py").write_text("lib")
        box = crew.Toolbox(self.root, ["src/a.py", "bin/lib/x.py"], ["bin/lib/y.py"])
        self.assertTrue(box.write_file("bin/lib/x.py", "evil").startswith("REFUSED"))
        self.assertTrue(box.edit_file("bin/lib/x.py", "lib", "evil").startswith("REFUSED"))
        self.assertEqual(box.read_file("bin/lib/x.py"), "lib")
        self.assertEqual((self.root / "bin/lib/x.py").read_text(), "lib")

    def test_symlinks_cannot_carry_a_write(self):
        outside = Path(self.tmp.name).parent / "outside-target.txt"
        outside.write_text("safe")
        self.addCleanup(outside.unlink)
        (self.root / "bin/lib").mkdir(parents=True)
        (self.root / "bin/lib/common.sh").write_text("lib")
        (self.root / "src").mkdir(exist_ok=True)
        (self.root / "src/link.py").symlink_to(outside)
        (self.root / "src/alias.py").symlink_to("../bin/lib/common.sh")
        (self.root / "dir").symlink_to(self.root / "src")
        box = crew.Toolbox(self.root, ["src/link.py", "src/alias.py", "dir/greet.py"], [])
        for path in ("src/link.py", "src/alias.py", "dir/greet.py"):
            self.assertTrue(box.write_file(path, "evil").startswith("REFUSED"), path)
            self.assertTrue(box.edit_file(path, "safe", "evil").startswith("REFUSED"), path)
            self.assertTrue(box.read_file(path).startswith("REFUSED"), path)
        self.assertEqual((outside.read_text(), (self.root / "bin/lib/common.sh").read_text()), ("safe", "lib"))
        self.assertFalse((self.root / "src/greet.py").exists())

    def test_protected_check_ignores_case(self):
        for path in ("makefile", "BIN/LIB/x.sh", "Bin/Check/a", ".ENV", "a/.Env.local"):
            self.assertTrue(crew.protected(path), path)

    def test_repeat_limits(self):
        self.box.read_file("docs/style.md")
        self.box.read_file("docs/style.md")
        self.assertTrue(self.box.read_file("docs/style.md").startswith("REFUSED"))  # third identical read
        self.assertTrue(self.box.write_file("src/greet.py", "a").startswith("written"))
        self.assertTrue(self.box.write_file("src/greet.py", "a").startswith("REFUSED"))  # same content again
        self.assertTrue(self.box.write_file("src/greet.py", "b").startswith("written"))


class Loop(unittest.TestCase):
    def run_loop(self, gates, minutes=20):
        briefs, results, now = [], iter(gates), [0.0]
        clock = lambda: now[0]  # noqa: E731

        def coder(prompt, left):
            briefs.append(prompt)
            now[0] += 60

        out = crew.crew_loop(task(), coder, lambda s: next(results), minutes * 60, clock)
        return out, briefs

    def test_green_on_the_first_try(self):
        out, briefs = self.run_loop([(0, "ok")])
        self.assertEqual((out["status"], out["rounds"]), ("green", 1))
        self.assertNotIn("FAILED", briefs[0])
        self.assertIn("src/greet.py", briefs[0])

    def test_failure_tail_is_fed_into_the_next_round(self):
        out, briefs = self.run_loop([(1, "assert 1 != 2"), (0, "ok")])
        self.assertEqual((out["status"], out["rounds"]), ("green", 2))
        self.assertIn("The gate FAILED", briefs[1])
        self.assertIn("assert 1 != 2", briefs[1])

    def test_same_failure_twice_stops(self):
        out, _ = self.run_loop([(1, "line 12: boom"), (1, "line 40: boom")])  # numbers are ignored
        self.assertEqual((out["status"], out["rounds"], out["reason"]), ("stuck", 2, "same failure twice"))

    def test_three_different_failures_stop_after_three_rounds(self):
        out, _ = self.run_loop([(1, "a"), (1, "b"), (1, "c"), (0, "never reached")])
        self.assertEqual((out["status"], out["rounds"]), ("stuck", 3))
        self.assertIn("3 gate rounds", out["reason"])

    def test_coder_crash_is_a_stuck_result(self):
        def coder(prompt, left):
            raise TimeoutError("execution timed out after 988 seconds")

        out = crew.crew_loop(task(), coder, lambda s: (0, "ok"), 1200, lambda: 0.0)
        self.assertEqual((out["status"], out["rounds"]), ("stuck", 1))
        self.assertIn("coder failed: TimeoutError", out["reason"])

    def test_time_limit(self):
        out, briefs = self.run_loop([(1, "a"), (1, "b")], minutes=1)
        self.assertEqual((out["status"], out["reason"], len(briefs)), ("stuck", "time limit", 1))


class Gate(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def makefile(self, recipe):
        (self.root / "Makefile").write_text(f"check-fast:\n\t{recipe}\n")

    def test_exit_code_decides_and_tail_is_40_lines(self):
        self.makefile("@echo fast")
        rc, tail = crew.run_gate(self.root, "seq 1 100; exit 1", 60)
        self.assertEqual(rc, 1)
        self.assertEqual(tail.splitlines()[0], "61")
        self.assertEqual(len(tail.splitlines()), 40)
        self.assertEqual(crew.run_gate(self.root, "true", 60)[0], 0)

    def test_failing_check_fast_skips_the_test(self):
        self.makefile("@exit 1")
        rc, _ = crew.run_gate(self.root, "touch ran", 60)
        self.assertNotEqual(rc, 0)
        self.assertFalse((self.root / "ran").exists())

    def test_gate_env_is_scrubbed(self):
        self.makefile("@echo fast")
        os.environ.update(GITEA_TOKEN="leak-me", DATABASE_URL="leak-me", LC_ALL="C")
        self.addCleanup(lambda: [os.environ.pop(k, None) for k in ("GITEA_TOKEN", "DATABASE_URL")])
        rc, tail = crew.run_gate(self.root, 'env | grep -c leak-me; test -z "$GITEA_TOKEN" && test "$LC_ALL" = C', 60)
        self.assertEqual(rc, 0, tail)
        self.assertEqual(set(k for k in crew.gate_env() if not k.startswith("LC_")) - {"PATH", "LANG", "LANGUAGE"}, set())

    def test_gate_home_is_a_temporary_directory(self):
        self.makefile("@echo fast")
        rc, tail = crew.run_gate(self.root, 'echo "HOME=$HOME"', 60)
        self.assertEqual(rc, 0, tail)
        self.assertNotIn(os.environ["HOME"], tail.replace("ai-crew-home-", ""))
        self.assertIn("ai-crew-home-", tail)

    def test_gate_keeps_the_caller_path_order(self):
        self.makefile("@echo fast")
        first = str(self.root / "first")
        (self.root / "first").mkdir()
        os.environ["PATH"] = f"{first}:{os.environ['PATH']}"
        self.addCleanup(lambda: os.environ.__setitem__("PATH", os.environ["PATH"].split(":", 1)[1]))
        rc, tail = crew.run_gate(self.root, 'test "${PATH%%:*}" = ' + f"'{first}'", 60)
        self.assertEqual(rc, 0, tail)

    def test_gate_timeout_returns_124_and_kills_children(self):
        self.makefile("@echo fast")
        old = crew.MIN_GATE_SECONDS
        crew.MIN_GATE_SECONDS = 1
        self.addCleanup(setattr, crew, "MIN_GATE_SECONDS", old)
        started = time.time()
        rc, tail = crew.run_gate(self.root, "echo started; sleep 30 & sleep 30", 1)
        self.assertEqual(rc, 124)
        self.assertIn("started", tail)
        self.assertIn("GATE TIMEOUT after", tail)
        self.assertLess(time.time() - started, 15)

    def test_gate_timeout_still_ends_in_result_and_metrics(self):
        self.makefile("@echo fast")
        old = crew.MIN_GATE_SECONDS
        crew.MIN_GATE_SECONDS = 1
        self.addCleanup(setattr, crew, "MIN_GATE_SECONDS", old)
        os.environ["AI_LOG_DIR"] = str(self.root / "ai-log")
        oc.main_root = lambda: self.root
        res = crew.crew_loop(task(), lambda p, left: None, lambda s: crew.run_gate(self.root, "sleep 30", 1), 1200, lambda: 0.0)
        self.assertEqual(res["status"], "stuck")
        self.assertIn("GATE TIMEOUT", res["tail"])
        crew.log_metrics("951", res, 0.1, "m")
        self.assertIn('"status": "stuck"', (self.root / "ai-log/ollama-crew.jsonl").read_text())

    def test_signature_and_redaction(self):
        self.assertEqual(crew.signature("x 1 at 12:03"), crew.signature("x 99 at 07:44"))
        self.assertNotEqual(crew.signature("x"), crew.signature("y"))
        self.assertNotIn("abc123", crew.redact("API_TOKEN=abc123 and password: abc123"))


class HandBack(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name) / "wt"
        self.root.mkdir()
        self.git = lambda *a: subprocess.run(["git", "-C", str(self.root), *a], capture_output=True, text=True, check=True).stdout
        self.git("init", "-q")
        (self.root / "README").write_text("x")
        self.git("add", ".")
        self.git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "init")
        (self.root / "src").mkdir()
        (self.root / "src/greet.py").write_text("def greet(n): return f'hello {n}'\n")
        os.environ["AI_LOG_DIR"] = str(Path(self.tmp.name) / "ai-log")
        oc.main_root = lambda: Path(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def test_green_commits_as_ollama_bot_and_writes_result(self):
        t, out = task(files=["src/greet.py"]), Path(self.tmp.name) / "out"
        crew.hand_back("946", t, self.root, {"status": "green", "rounds": 1, "tail": "token=abc"}, 3.2, out)
        self.assertEqual(self.git("log", "-1", "--format=%an <%ae>|%s"),
                         "ollama-bot <ollama-bot@example.invalid>|chore(ollama): Add the greeting helper (#946)\n")
        self.assertIn("+def greet", (out / "diff.patch").read_text())
        result = (out / "result.md").read_text()
        self.assertIn("Status: green; gate rounds: 1", result)
        self.assertNotIn("abc", result)

    def test_protected_files_are_never_added(self):
        (self.root / "Makefile").write_text("evil:\n")
        t, out = task(files=["src/greet.py", "Makefile"]), Path(self.tmp.name) / "out"
        crew.hand_back("951", t, self.root, {"status": "green", "rounds": 1, "tail": ""}, 1, out)
        self.assertEqual(self.git("show", "--name-only", "--format=", "HEAD").split(), ["src/greet.py"])
        self.assertNotIn("Makefile", (out / "diff.patch").read_text())

    def test_untouched_checkout_is_never_green(self):
        t = task(files=["src/greet.py"], gate="true")
        self.git("add", "src/greet.py")
        self.git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "greet")
        (self.root / "Makefile").write_text("check-fast:\n\t@true\n")
        rc, tail = crew.judged_gate(self.root, t, 60)
        self.assertEqual(rc, 1)
        self.assertIn("NOTHING WRITTEN", tail)
        (self.root / "src/greet.py").write_text("def greet(n): return n\n")
        self.assertEqual(crew.judged_gate(self.root, t, 60)[0], 0)

    def test_stuck_commits_nothing(self):
        t, out = task(files=["src/greet.py"]), Path(self.tmp.name) / "out"
        crew.hand_back("946", t, self.root, {"status": "stuck", "reason": "same failure twice", "rounds": 2, "tail": "x"}, 1, out)
        self.assertEqual(self.git("log", "--format=%s"), "init\n")
        self.assertIn("same failure twice", (out / "result.md").read_text())

    def test_metrics_line(self):
        crew.log_metrics("946", {"status": "green", "rounds": 1}, 4.26, "m")
        crew.log_metrics("947", {"status": "stuck", "rounds": 3}, 20, "m")
        lines = [json.loads(x) for x in (Path(self.tmp.name) / "ai-log/ollama-crew.jsonl").read_text().splitlines()]
        self.assertEqual([(x["issue"], x["first_try_green"], x["rounds"], x["minutes"]) for x in lines],
                         [("946", True, 1, 4.3), ("947", False, 3, 20)])


if __name__ == "__main__":
    unittest.main()
