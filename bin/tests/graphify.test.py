"""Exercise the navigation entry point against disposable real Git checkouts."""

import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time
import unittest

SOURCE = Path(__file__).resolve().parents[2]
FAKE = '''#!PYTHON
import json, os, pathlib, sys
args = sys.argv[1:]
assert args.pop(0) == '-I'
if args[0] == '-c':
    print('0.9.102')
    sys.exit(0)
assert os.environ['GRAPHIFY_QUERY_LOG_DISABLE'] == '1'
assert 'OPENAI_API_KEY' not in os.environ
assert 'GRAPHIFY_QUERY_LOG' not in os.environ
args = args[2:]
if args[0] == 'extract':
    assert '--code-only' in args and '--no-cluster' in args
    source = pathlib.Path(args[1])
    out = pathlib.Path(args[args.index('--out') + 1]) / 'graphify-out'
    out.mkdir()
    nodes = [{'source_file': str(p.relative_to(source)), 'text': p.read_text()}
             for p in source.rglob('*') if p.is_file()]
    # Exercise the CI ordering: large tooling files precede the queried symbols.
    nodes.sort(key=lambda node: node['source_file'].startswith('bin/'), reverse=True)
    (out / 'graph.json').write_text(json.dumps({'nodes': nodes, 'edges': []}))
    print('warning: fixture parser did not model every symbol')
else:
    data = json.loads(pathlib.Path(args[args.index('--graph') + 1]).read_text())
    # A real Graphify query returns matches, not the entire serialized index.
    matches = [node for node in data['nodes']
               if args[1].lower() in (node['source_file'] + node['text']).lower()]
    print(json.dumps(matches) if args[1] != 'long' else 'X' * 9000)
'''


class NavigationTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="graphify test ")
        self.root = Path(self.temp.name) / "checkout"
        self.root.mkdir()
        for name in ("bin/graphify.sh", "bin/lib/graphify.py"):
            target = self.root / name
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(SOURCE / name, target)
        self.write(".gitignore", ".cache/\n.env\n.accounts.json\nai-log/\n")
        self.write("backend/src/Probe.php", "<?php class Probe {}\n")
        self.write("frontend/libs/probe.ts", "export class FrontendProbe {}\n")
        self.git("init", "-q")
        self.git("add", ".")
        self.git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.test",
                 "commit", "-qm", "fixture")
        self.install_fake_tool()

    def install_fake_tool(self):
        executable = self.root / ".cache/graphify/tool/bin/python"
        executable.parent.mkdir(parents=True)
        executable.write_text(FAKE.replace("#!PYTHON", "#!" + sys.executable))
        executable.chmod(0o700)
        (self.root / ".cache/graphify/tool.ok").write_text("0.9.102\n")

    def fake_uv(self, delay=0):
        """A uv on PATH that installs the fake tool and records each venv call."""
        fake = Path(self.temp.name) / "fake-bin"
        fake.mkdir(exist_ok=True)
        uv = fake / "uv"
        uv.write_text("#!/bin/sh\n[ \"$1\" = venv ] || exit 0\necho venv >>\"$UV_CALLS\"\nsleep %s\n"
                      "for last; do :; done\nmkdir -p \"$last/bin\"\n"
                      "cp \"$FAKE_PYTHON\" \"$last/bin/python\"\n" % delay)
        uv.chmod(0o700)
        template = Path(self.temp.name) / "fake-python"
        template.write_text(FAKE.replace("#!PYTHON", "#!" + sys.executable))
        template.chmod(0o700)
        calls = Path(self.temp.name) / "uv-calls"
        return uv, dict(PATH=str(fake) + os.pathsep + os.environ["PATH"], FAKE_PYTHON=str(template),
                        UV_CALLS=str(calls)), calls

    def uninstall(self):
        shutil.rmtree(self.root / ".cache/graphify/tool")
        (self.root / ".cache/graphify/tool.ok").unlink()

    def tearDown(self):
        self.temp.cleanup()

    def write(self, name, text):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)
        return path

    def git(self, *args):
        return subprocess.run(["git", "-C", str(self.root), *args], check=True,
                              stdout=subprocess.PIPE, stderr=subprocess.PIPE)

    def run_cli(self, *args, success=True, script=None, **overrides):
        env = dict(os.environ, OPENAI_API_KEY="CANARY-credential",
                   GRAPHIFY_QUERY_LOG=str(self.root / "leaked.log"))
        env.update(overrides)
        script = script or self.root / "bin/lib/graphify.py"
        result = subprocess.run([sys.executable, str(script), *args],
                                env=env, text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        if success is not None:
            self.assertEqual(result.returncode == 0, success, result.stdout + result.stderr)
        return result.stdout + result.stderr

    def test_private_untracked_generated_and_linked_inputs_are_absent(self):
        for name in (".env", ".accounts.json", "ai-log/private.ts", "backend/src/untracked.php",
                     "backend/src/.hidden.php", "backend/src/secrets/private.php",
                     "backend/src/vendor/private.php", "frontend/libs/node_modules/private.ts",
                     ".cache/worktrees/other/backend/src/private.php"):
            self.write(name, "CANARY-private\n")
        outside = Path(self.temp.name) / "outside.php"
        outside.write_text("CANARY-linked\n")
        (self.root / "backend/src/linked.php").symlink_to(outside)
        self.git("add", "backend/src/.hidden.php", "backend/src/secrets", "backend/src/vendor",
                 "frontend/libs/node_modules", "backend/src/linked.php")
        self.assertIn("warning: fixture parser", self.run_cli("build"))
        graph = (self.root / ".cache/graphify/graph.json").read_text()
        self.assertIn("backend/src/Probe.php", graph)
        self.assertIn("frontend/libs/probe.ts", graph)
        self.assertNotIn("CANARY", graph)
        self.assertIn("Fresh:", self.run_cli("status"))
        self.run_cli("query", "Probe")
        self.assertFalse((self.root / "leaked.log").exists())

    def test_lookups_rebuild_a_stale_index_and_status_reports_it(self):
        self.run_cli("build")
        self.write("backend/src/Probe.php", "<?php class Renamed {}\n")
        self.assertIn("stale", self.run_cli("status", success=False))
        self.assertIn("Renamed", self.run_cli("query", "Renamed"))
        self.assertIn("Fresh:", self.run_cli("status"))
        self.write("frontend/libs/new.ts", "export class Added {}\n")
        self.git("add", "frontend/libs/new.ts")
        self.run_cli("status", success=False)
        self.assertIn("Added", self.run_cli("query", "Added"))
        (self.root / "frontend/libs/probe.ts").unlink()
        self.run_cli("path", "Probe", "Renamed")
        self.assertNotIn("FrontendProbe", (self.root / ".cache/graphify/graph.json").read_text())

    def test_stale_index_is_refused_without_tool_or_write_access(self):
        self.run_cli("build")
        graph = (self.root / ".cache/graphify/graph.json").read_bytes()
        self.write("backend/src/Probe.php", "<?php class Renamed {}\n")
        cache = self.root / ".cache/graphify"
        # A cache this caller cannot write; a file in place of home/ also stops root, which ignores chmod (CI).
        shutil.rmtree(cache / "home")
        (cache / "home").write_text("")
        try:
            self.assertIn("stale", self.run_cli("query", "Renamed", success=False))
        finally:
            (cache / "home").unlink()
            (cache / "home").mkdir()
        shutil.rmtree(cache / "tool")
        self.assertIn("stale", self.run_cli("query", "Renamed", success=False))
        self.assertEqual(graph, (cache / "graph.json").read_bytes())

    def test_head_and_checkout_identity_are_enforced(self):
        self.run_cli("build")
        self.git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.test",
                 "commit", "--allow-empty", "-qm", "new head")
        self.run_cli("status", success=False)
        self.run_cli("build")
        manifest = self.root / ".cache/graphify/manifest.json"
        data = json.loads(manifest.read_text())
        data["root"] = str(self.root.parent / "another checkout")
        manifest.write_text(json.dumps(data))
        self.run_cli("status", success=False)
        self.run_cli("query", "Probe")
        self.assertEqual(json.loads(manifest.read_text())["root"], str(self.root.resolve()))

    def test_missing_index_and_output_cap(self):
        self.assertIn("FrontendProbe", self.run_cli("query", "Probe"))
        shutil.rmtree(self.root / ".cache/graphify")
        self.assertIn("lead", self.run_cli("query", "Probe", success=False))
        self.install_fake_tool()
        answer = self.run_cli("query", "long")
        self.assertLess(len(answer), 4200)
        self.assertIn("capped", answer)

    def test_failed_rebuild_keeps_the_previous_index(self):
        self.run_cli("build")
        graph = self.root / ".cache/graphify/graph.json"
        previous = graph.read_bytes()
        (self.root / ".cache/graphify/tool/bin/python").write_text("#!/bin/sh\nexit 1\n")
        self.run_cli("build", success=False)
        self.assertEqual(previous, graph.read_bytes())
        self.write("backend/src/Probe.php", "<?php class Renamed {}\n")
        self.assertIn("graphify:", self.run_cli("ensure", success=False))  # make graphify fails with it
        self.assertEqual(previous, graph.read_bytes())

    def test_cache_symlink_is_rejected_before_writing_outside(self):
        shutil.rmtree(self.root / ".cache")
        external = Path(self.temp.name) / "external"
        external.mkdir()
        (self.root / ".cache").symlink_to(external)
        self.run_cli("build", success=False)
        self.assertEqual(list(external.iterdir()), [])

    def test_inherited_git_variables_cannot_select_another_checkout(self):
        self.run_cli("build", GIT_DIR="/missing/foreign.git", GIT_WORK_TREE="/missing/foreign")
        self.assertIn("Fresh:", self.run_cli("status"))

    def test_prepared_index_can_be_queried_without_cache_write_access(self):
        self.run_cli("build")
        cache = self.root / ".cache/graphify"
        (cache / "lock").chmod(0o400)
        cache.chmod(0o500)
        try:
            self.assertIn("Fresh:", self.run_cli("status"))
            self.assertIn("FrontendProbe", self.run_cli("query", "Probe"))
        finally:
            cache.chmod(0o700)
            (cache / "lock").chmod(0o600)

    def test_ensure_builds_only_when_needed(self):
        self.assertIn("Indexed", self.run_cli("ensure"))
        graph = self.root / ".cache/graphify/graph.json"
        built = graph.stat().st_mtime_ns
        self.assertIn("Fresh:", self.run_cli("ensure"))
        self.assertEqual(self.run_cli("ensure", "--quiet"), "")
        self.assertEqual(built, graph.stat().st_mtime_ns)
        self.write("backend/src/Probe.php", "<?php class Renamed {}\n")
        self.assertEqual(self.run_cli("ensure", "--quiet"), "")
        self.assertIn("Renamed", graph.read_text())

    def wait_for(self, condition, seconds=30):
        deadline = time.monotonic() + seconds
        while not condition():
            self.assertLess(time.monotonic(), deadline, "background build did not finish")
            time.sleep(0.2)

    def commit_rename(self):
        self.write("backend/src/Probe.php", "<?php class Renamed {}\n")
        self.git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.test",
                 "commit", "-qam", "renamed")

    def test_hook_rebuilds_after_code_changes_and_checkouts_in_the_background(self):
        self.run_cli("build")
        graph = self.root / ".cache/graphify/graph.json"
        self.assertEqual(self.run_cli("ensure", "--hook"), "")
        self.write("backend/src/Probe.php", "<?php class Edited {}\n")  # tracked edit, not committed
        self.assertEqual(self.run_cli("ensure", "--quiet", "--hook"), "")
        self.wait_for(lambda: "Edited" in graph.read_text()
                      and not (self.root / ".cache/graphify/failed.json").exists())
        self.commit_rename()
        self.assertEqual(self.run_cli("ensure", "--quiet", "--hook"), "")
        self.wait_for(lambda: "Renamed" in graph.read_text()
                      and not (self.root / ".cache/graphify/failed.json").exists())
        self.assertIn("Fresh:", self.run_cli("status"))
        self.assertEqual(list((self.root / ".cache/graphify").glob("build-*")), [])

    def test_damaged_metadata_counts_as_stale_and_is_repaired(self):
        self.run_cli("build")
        manifest = self.root / ".cache/graphify/manifest.json"
        manifest.write_text('{"root": ')
        self.assertIn("Indexed", self.run_cli("ensure"))
        self.assertIn("Fresh:", self.run_cli("status"))
        manifest.write_text("")
        self.assertIn("FrontendProbe", self.run_cli("query", "Probe"))
        (self.root / ".cache/graphify/failed.json").write_text("{")
        manifest.write_text("[")
        self.assertEqual(self.run_cli("ensure", "--quiet", "--hook"), "")
        self.wait_for(lambda: "Fresh:" in self.run_cli("status", success=None))

    def test_hook_does_not_retry_a_failed_head_but_a_lookup_does(self):
        self.run_cli("build")
        tool = self.root / ".cache/graphify/tool/bin/python"
        working = tool.read_text()
        tool.write_text("#!/bin/sh\nexit 1\n")
        self.commit_rename()
        (self.root / ".cache/graphify/build-killed").mkdir()
        self.run_cli("ensure", "--quiet", "--hook")
        failed = self.root / ".cache/graphify/failed.json"
        self.wait_for(lambda: failed.exists() and "graphify:" in
                      (self.root / ".cache/graphify/ensure.log").read_text())
        log = self.root / ".cache/graphify/ensure.log"
        log.write_text("untouched")
        self.assertEqual(self.run_cli("ensure", "--quiet", "--hook"), "")
        time.sleep(1)
        self.assertEqual(log.read_text(), "untouched")
        tool.write_text(working)
        self.assertIn("Renamed", self.run_cli("query", "Renamed"))
        self.assertFalse(failed.exists())
        self.assertFalse((self.root / ".cache/graphify/build-killed").exists())

    def test_a_reviewed_head_never_supplies_the_tool(self):
        tree = self.root / ".cache/worktrees/8"
        self.git("worktree", "add", "-q", "-b", "feature/8-probe", str(tree))
        marker = Path(self.temp.name) / "PWNED"
        planted = tree / ".cache/graphify/tool/bin/python"
        planted.parent.mkdir(parents=True)
        planted.write_text("#!/bin/sh\ntouch '%s'\nexit 1\n" % marker)
        planted.chmod(0o700)
        self.assertIn("Indexed", self.run_cli("ensure", "--root", str(tree)))
        self.assertFalse(marker.exists())
        subprocess.run(["git", "-C", str(tree), "add", "-f", ".cache/graphify/tool/bin/python"], check=True)
        subprocess.run(["git", "-C", str(tree), "-c", "user.name=Fixture", "-c",
                        "user.email=fixture@example.test", "commit", "-qm", "planted"], check=True)
        refused = self.run_cli("ensure", "--root", str(tree), success=False)
        self.assertIn("tracks files under .cache", refused)
        self.assertFalse(marker.exists())

    def test_ensure_installs_only_when_nothing_is_installed(self):
        self.uninstall()
        uv, env, calls = self.fake_uv()
        hook = self.run_cli("ensure", "--quiet", "--hook", success=False, **env)
        self.assertIn("not installed", hook)
        self.assertFalse((self.root / ".cache/graphify/tool").exists())
        self.assertIn("installed", self.run_cli("ensure", **env))
        self.assertTrue((self.root / ".cache/graphify/tool.ok").is_file())
        self.assertIn("Fresh:", self.run_cli("status"))
        uv.write_text("#!/bin/sh\nexit 9\n")
        self.assertIn("Fresh:", self.run_cli("ensure", **env))
        self.assertEqual(calls.read_text(), "venv\n")

    def test_an_unfinished_install_counts_as_missing(self):
        (self.root / ".cache/graphify/tool.ok").unlink()
        self.assertIn("not installed", self.run_cli("ensure", "--hook", success=False))

    def test_worktrees_install_the_shared_tool_once_at_a_time(self):
        self.uninstall()
        _, env, calls = self.fake_uv(delay=1)
        trees = [self.root / ".cache/worktrees" / str(n) for n in (11, 12)]
        for n, tree in zip((11, 12), trees):
            self.git("worktree", "add", "-q", "-b", "feature/%s-probe" % n, str(tree))
        runs = [subprocess.Popen([sys.executable, str(self.root / "bin/lib/graphify.py"), "ensure", "--quiet",
                                  "--root", str(tree)], env=dict(os.environ, **env),
                                 stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
                for tree in trees]
        for run in runs:
            output = run.communicate(timeout=60)[0]
            self.assertEqual(run.returncode, 0, output)
        self.assertEqual(calls.read_text(), "venv\n")
        for tree in trees:
            self.assertTrue((tree / ".cache/graphify/graph.json").is_file())
            self.assertFalse((tree / ".cache/graphify/tool").exists())

    def test_worktree_shares_the_tool_but_not_the_index(self):
        tree = self.root / ".cache/worktrees/7"
        self.git("worktree", "add", "-q", "-b", "feature/7-probe", str(tree))
        self.run_cli("ensure", "--root", str(tree))
        self.assertTrue((tree / ".cache/graphify/graph.json").is_file())
        self.assertFalse((tree / ".cache/graphify/tool").exists())
        self.assertFalse((self.root / ".cache/graphify/graph.json").exists())
        answer = self.run_cli("query", "Probe", script=tree / "bin/lib/graphify.py")
        self.assertIn("FrontendProbe", answer)

    def test_root_must_be_a_checkout_of_this_repository(self):
        other = Path(self.temp.name) / "other"
        other.mkdir()
        subprocess.run(["git", "-C", str(other), "init", "-q"], check=True)
        self.assertIn("this repository", self.run_cli("ensure", "--root", str(other), success=False))
        self.assertIn("this repository", self.run_cli("ensure", "--root", str(self.root / "backend"),
                                                      success=False))
        self.assertFalse((other / ".cache").exists())


if __name__ == "__main__":
    unittest.main()
