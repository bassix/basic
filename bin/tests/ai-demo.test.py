"""Self-test of bin/ai-demo.py: the validator rules, JSON extraction, the single retry with fed-back errors, the written
loader layout, the section cache and the unload. bin/ai-ollama.sh is replaced by a script that plays canned answers."""
import copy
import importlib.machinery
import importlib.util
import json
import os
import re
import shutil
import stat
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parent / "lib"))
import ollama_client as oc  # noqa: E402
from fake_ollama import FakeOllama  # noqa: E402

loader = importlib.machinery.SourceFileLoader("ai_demo", str(HERE.parent / "ai-demo.py"))
spec = importlib.util.spec_from_loader("ai_demo", loader)
demo = importlib.util.module_from_spec(spec)
loader.exec_module(demo)

LOC = ["en", "de"]
CATS = ["news", "guides"]
WORDS = " ".join(["word"] * 30)


def good(slug="first-post", category="news", image=None):
    return {"category": category, "image": image,
            "title": {"en": "First post", "de": "Erster Beitrag"},
            "slug": {"en": slug, "de": f"{slug}-de"},
            "excerpt": {"en": "A short sentence.", "de": "Ein kurzer Satz."},
            "body": {"en": WORDS, "de": WORDS}}


class Validator(unittest.TestCase):
    def errors(self, mutate):
        post = copy.deepcopy(good())
        mutate(post)
        return demo.validate_post(post, LOC, CATS)

    def test_accepts_a_good_post(self):
        self.assertEqual(demo.validate_post(good(image="demo-blog-news"), LOC, CATS), [])

    def test_rules(self):
        self.assertTrue(any("category" in e for e in self.errors(lambda p: p.update(category="shop"))))
        self.assertTrue(any("image" in e for e in self.errors(lambda p: p.update(image="x.png"))))
        self.assertTrue(any("exactly the keys" in e for e in self.errors(lambda p: p["title"].pop("de"))))
        self.assertTrue(any("exactly the keys" in e for e in self.errors(lambda p: p["title"].update(fr="x"))))
        self.assertTrue(any("empty" in e for e in self.errors(lambda p: p["excerpt"].update(de=" "))))
        self.assertTrue(any("kebab" in e for e in self.errors(lambda p: p["slug"].update(en="Not A Slug"))))
        self.assertTrue(any("calendar date" in e for e in self.errors(lambda p: p["body"].update(en=WORDS + " 2026-11-10"))))
        self.assertTrue(any("URL" in e for e in self.errors(lambda p: p["body"].update(en=WORDS + " see https://x.io"))))
        self.assertTrue(any("URL" in e for e in self.errors(lambda p: p["body"].update(en=WORDS + " a@real.com"))))
        self.assertFalse(any("URL" in e for e in self.errors(lambda p: p["body"].update(en=WORDS + " a@example.invalid"))))
        self.assertTrue(any("fewer than 25" in e for e in self.errors(lambda p: p["body"].update(en="too short"))))
        self.assertTrue(any("longer than" in e for e in self.errors(lambda p: p["excerpt"].update(en="x" * 201))))

    def test_duplicate_slugs_across_posts(self):
        self.assertEqual(demo.validate_set([good("a"), good("b")], LOC), [])
        self.assertTrue(demo.validate_set([good("a"), good("a")], LOC))

    def test_json_extraction(self):
        self.assertEqual(demo.parse_json_object('Sure:\n```json\n{"a": 1}\n```\nDone'), {"a": 1})
        with self.assertRaises(ValueError):
            demo.parse_json_object("no json here")
        with self.assertRaises(ValueError):
            demo.parse_json_object("{broken")

    def test_categories_of_the_real_manifest(self):
        manifest = (HERE.parents[1] / "fixtures/demo/blog.yaml").read_text()
        self.assertIn("news", demo.categories_of(manifest))
        self.assertNotIn("posts", demo.categories_of(manifest))


class Flow(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name).resolve()
        (self.root / "fixtures/demo").mkdir(parents=True)
        shutil.copy(HERE.parents[1] / "fixtures/demo/blog.yaml", self.root / "fixtures/demo/blog.yaml")
        oc.repo_root = lambda: self.root
        oc.main_root = lambda: self.root
        os.environ["AI_OLLAMA_LOCK"] = str(self.root / "lock")
        self.answers = self.root / "answers"
        self.answers.mkdir()
        self.stub = self.root / "stub.sh"
        self.stub.write_text(f"""#!/bin/bash
n=$(( $(cat '{self.answers}/n' 2>/dev/null || echo 0) + 1 )); echo $n >'{self.answers}/n'
cp "$2" '{self.answers}'/prompt.$n
[ -f '{self.answers}'/rc.$n ] && {{ echo 'ERROR: Ollama not reachable' >&2; exit "$(cat '{self.answers}'/rc.$n)"; }}
cat '{self.answers}'/$n.json
""")
        self.stub.chmod(self.stub.stat().st_mode | stat.S_IEXEC)
        os.environ["AI_OLLAMA_BIN"] = str(self.stub)

    def tearDown(self):
        self.tmp.cleanup()

    def answer(self, n, content):
        (self.answers / f"{n}.json").write_text(content if isinstance(content, str) else json.dumps(content))

    def calls(self):
        return int((self.answers / "n").read_text()) if (self.answers / "n").exists() else 0

    def run_tool(self, fake, *args):
        os.environ["OLLAMA_BASE_URL"] = fake.url
        return demo.main(["--locales", "en,de", "--topics", "one;two", *args])

    def test_retry_feeds_the_errors_back(self):
        self.answer(1, "I cannot do that")
        self.answer(2, good())
        post = demo.make_post("t", LOC, CATS, "b", self.root)
        self.assertEqual(post["slug"]["en"], "first-post")
        self.assertIn("no JSON object", (self.answers / "prompt.2").read_text())
        self.assertNotIn("rejected", (self.answers / "prompt.1").read_text())

    def test_two_bad_answers_raise(self):
        bad = good()
        bad["slug"]["en"] = "Bad Slug"
        self.answer(1, bad)
        self.answer(2, bad)
        with self.assertRaises(ValueError):
            demo.make_post("t", LOC, CATS, "b", self.root)
        self.assertEqual(self.calls(), 2)
        self.assertIn("kebab", (self.answers / "prompt.2").read_text())

    def test_full_run_writes_the_loader_layout_and_caches(self):
        self.answer(1, good("first-post", "news", "demo-blog-news"))
        self.answer(2, good("second-post", "guides"))
        with FakeOllama({("POST", "/api/generate"): [{"done": True}]}) as fake:
            self.assertEqual(self.run_tool(fake), 0)
            out = self.root / "fixtures/demo/web-agency"
            self.assertEqual(sorted(p.name for p in (out / "blog").iterdir()),
                             ["01-first-post.de.md", "01-first-post.en.md", "02-second-post.de.md", "02-second-post.en.md"])
            md = (out / "blog/01-first-post.de.md").read_text().split("\n")
            self.assertEqual(md[0], "---")
            self.assertEqual(json.loads(md[1]), {"title": "Erster Beitrag", "slug": "first-post-de", "excerpt": "Ein kurzer Satz."})
            manifest = (out / "blog.yaml").read_text()
            self.assertTrue(manifest.startswith("categories:\n"))
            self.assertIn('01-first-post: {"daysAgo":40,"categories":["news"],"image":"demo-blog-news"}', manifest)
            self.assertIn('02-second-post: {"daysAgo":10,"categories":["guides"]}', manifest)
            self.assertEqual(fake.requests[-1][2], {"model": "gemma4:12b", "keep_alive": 0, "stream": False})
            self.assertFalse((self.root / "lock").exists())

            self.assertEqual(self.run_tool(fake), 0)  # cached: no further model call
            self.assertEqual(self.calls(), 2)
            self.assertEqual(self.run_tool(fake, "--validate-only"), 0)

    def test_validate_only_needs_a_cache(self):
        with FakeOllama({}) as fake, self.assertRaises(SystemExit):
            self.run_tool(fake, "--validate-only")
        self.assertEqual(self.calls(), 0)

    def test_ollama_unavailable_exits_2_and_releases_the_lock(self):
        (self.answers / "rc.1").write_text("2")
        with FakeOllama({("POST", "/api/generate"): [{"done": True}]}) as fake:
            with self.assertRaises(SystemExit) as cm:
                self.run_tool(fake)
            self.assertEqual(cm.exception.code, 2)
        self.assertFalse((self.root / "lock").exists())

    def test_output_outside_the_repository_is_refused(self):
        with FakeOllama({}) as fake, self.assertRaises(SystemExit):
            self.run_tool(fake, "--out", "/tmp/elsewhere")

    def test_output_may_not_be_the_root_or_git(self):
        with FakeOllama({}) as fake:
            for bad in (self.root, self.root / ".git", self.root / ".git" / "hooks"):
                with self.assertRaises(SystemExit, msg=str(bad)):
                    self.run_tool(fake, "--out", str(bad))
            self.assertEqual(fake.requests, [])
        self.assertEqual(self.calls(), 0)

    def test_set_name_with_trailing_newline_is_refused(self):
        self.assertIsNone(demo.SLUG.fullmatch("a-b\n"))
        with FakeOllama({}) as fake, self.assertRaises(SystemExit):
            self.run_tool(fake, "--set", "web-agency\n")
        bad = good(slug="first-post\n")
        self.assertTrue(any("slug" in e for e in demo.validate_post(bad, LOC, CATS)))

    def test_model_to_unload_comes_from_the_same_source_as_the_model_that_ran(self):
        saved = os.environ.pop("OLLAMA_MODEL", None)
        self.addCleanup(lambda: os.environ.__setitem__("OLLAMA_MODEL", saved) if saved else os.environ.pop("OLLAMA_MODEL", None))
        self.assertEqual(demo.ollama_model(), "gemma4:12b")
        (self.root / ".env").write_text("OTHER=1\nOLLAMA_MODEL='from-env-file:7b'\n")
        self.assertEqual(demo.ollama_model(), "from-env-file:7b")
        os.environ["OLLAMA_MODEL"] = "from-environment:1b"
        self.assertEqual(demo.ollama_model(), "from-environment:1b")
        os.environ.pop("OLLAMA_MODEL")
        self.answer(1, good("one"))
        self.answer(2, good("two", "guides"))
        with FakeOllama({("POST", "/api/generate"): [{"done": True}]}) as fake:
            self.run_tool(fake)
            unload = [b for _, p, b in fake.requests if p == "/api/generate"]
        self.assertEqual([b["model"] for b in unload], ["from-env-file:7b"])


if __name__ == "__main__":
    unittest.main()
