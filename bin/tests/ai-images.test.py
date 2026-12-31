"""Self-test of bin/ai-images against a fake Ollama: plan and brief handling, skip-if-exists, --force, unload order,
degenerate refusals, the repository path allow-list and the lock. No live model, Pillow only for the image cases."""
import base64
import importlib.machinery
import importlib.util
import io
import json
import os
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parent / "lib"))
import ollama_client as oc  # noqa: E402
from fake_ollama import FakeOllama  # noqa: E402

loader = importlib.machinery.SourceFileLoader("ai_images", str(HERE.parent / "ai-images"))
spec = importlib.util.spec_from_loader("ai_images", loader)
ai = importlib.util.module_from_spec(spec)
loader.exec_module(ai)

try:
    from PIL import Image
except ImportError:  # the pure tests still run
    Image = None

BRIEF = "# Art\n\n## STYLE SUFFIX\n\n```\nsoft light,\nflat colours\n```\n\n## NEGATIVE PROMPT\n\n```\ntext, watermark\n```\n"


def png(uniform=False):
    img = Image.new("RGB", (64, 64), (120, 120, 120))
    if not uniform:
        for x in range(64):
            for y in range(64):
                img.putpixel((x, y), (x * 4, y * 4, (x * y) % 256))
    buf = io.BytesIO()
    img.save(buf, "PNG")
    return base64.b64encode(buf.getvalue()).decode()


class Pure(unittest.TestCase):
    def test_fenced_block_and_slug(self):
        self.assertEqual(ai.fenced_block_after("STYLE SUFFIX", BRIEF), "soft light, flat colours")
        self.assertEqual(ai.fenced_block_after("MISSING", BRIEF), "")
        self.assertEqual(ai.slug("Hero  Studio!"), "hero-studio")
        self.assertEqual(ai.slug("../../etc"), "etc")

    def test_snap_keeps_ratio_and_multiples_of_16(self):
        self.assertEqual(ai.snap(2048, 1024, 1024), (1024, 512))
        w, h = ai.snap(1200, 700, 1024)
        self.assertEqual((w % 16, h % 16), (0, 0))
        self.assertEqual(ai.snap(0, 0, 1024), (1024, 1024))

    def test_prompt_has_style_and_negative(self):
        p = ai.prompt_for({"subject": "a desk"}, "soft light", "text")
        self.assertEqual(p, "a desk, soft light. Avoid: text")


@unittest.skipIf(Image is None, "Pillow missing")
class Encode(unittest.TestCase):
    def test_jpeg_and_webp_magic_bytes(self):
        raw = base64.b64decode(png())
        jpeg_out = ai.encode(raw, "jpeg")
        self.assertTrue(jpeg_out.startswith(b"\xff\xd8"))
        webp_out = ai.encode(raw, "webp")
        self.assertTrue(webp_out.startswith(b"RIFF"))

    def test_quality_changes_the_size(self):
        import random
        random.seed(1)
        noise = Image.frombytes("RGB", (200, 200), random.randbytes(200 * 200 * 3))
        buf = io.BytesIO()
        noise.save(buf, "PNG")
        raw = buf.getvalue()
        small = len(ai.encode(raw, "jpeg", 30))
        large = len(ai.encode(raw, "jpeg", 95))
        self.assertLess(small, large)

    def test_max_bytes_shrinks_the_image(self):
        import random
        random.seed(1)
        noise = Image.frombytes("RGB", (900, 900), random.randbytes(900 * 900 * 3))
        buf = io.BytesIO()
        noise.save(buf, "PNG")
        raw = buf.getvalue()
        out = ai.encode(raw, "jpeg", None, 60_000)
        self.assertLessEqual(len(out), 60_000)
        decoded = Image.open(io.BytesIO(out))
        self.assertLess(decoded.width, 900)

    def test_impossible_limit_dies_and_bad_format_is_refused(self):
        import random
        random.seed(1)
        noise = Image.frombytes("RGB", (900, 900), random.randbytes(900 * 900 * 3))
        buf = io.BytesIO()
        noise.save(buf, "PNG")
        raw = buf.getvalue()
        with self.assertRaises(SystemExit):
            ai.encode(raw, "jpeg", None, 10)
        with self.assertRaises(ValueError):
            ai.encode(raw, "gif")

    def test_default_limit_is_two_megabytes(self):
        self.assertEqual(ai.MAX_BYTES, 2_000_000)


@unittest.skipIf(Image is None, "Pillow missing")
class Flow(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        root = Path(self.tmp.name).resolve()
        self.root = root
        oc.repo_root = lambda: root
        os.environ["AI_OLLAMA_LOCK"] = str(root / "ollama.lock")
        os.environ["AI_LOG_DIR"] = str(root / "ai-log")
        (root / "fixtures/demo/images").mkdir(parents=True)
        (root / "fixtures/demo/images/brief.md").write_text(BRIEF)
        plan = {"images": [{"name": "Hero Studio", "subject": "a long desk", "width": 1600, "height": 900},
                           {"name": "team", "subject": "three people", "width": 800, "height": 800}]}
        (root / "fixtures/demo/images/plan.json").write_text(json.dumps(plan))
        os.chdir(root)

    def tearDown(self):
        os.chdir("/")
        self.tmp.cleanup()

    def run_tool(self, fake, *args):
        os.environ["OLLAMA_BASE_URL"] = fake.url
        buf = io.StringIO()
        with redirect_stdout(buf):
            rc = ai.main(["--backend", "ollama"] + list(args))
        return rc, buf.getvalue()

    def routes(self, image):
        return {("GET", "/api/ps"): [{"models": [{"name": "gemma4:12b"}]}],
                ("POST", "/api/generate"): lambda b: {"done": True} if b.get("keep_alive") == 0 else {"image": image(b)}}

    def generated(self, fake):
        return [b for _, p, b in fake.requests if p == "/api/generate" and "keep_alive" not in b]

    def test_render_skip_force_and_unload_order(self):
        with FakeOllama(self.routes(lambda b: png())) as fake:
            rc, _ = self.run_tool(fake)
            self.assertEqual(rc, 0)
            out = self.root / "fixtures/demo/images"
            for name in ("hero-studio", "team"):
                data = (out / f"{name}.webp").read_bytes()
                self.assertEqual(data[:4], b"RIFF")
                self.assertLess(len(data), 2_000_000)
            first = next(b for _, p, b in fake.requests if p == "/api/generate")
            self.assertEqual((first["model"], first["keep_alive"]), ("gemma4:12b", 0))  # LLM unloaded before rendering
            body = self.generated(fake)[0]
            self.assertEqual((body["model"], body["width"], body["height"]), ("x/z-image-turbo", 1024, 576))
            self.assertIn("soft light, flat colours. Avoid: text, watermark", body["prompt"])
            self.assertEqual(fake.requests[-1][2]["model"], "x/z-image-turbo")  # image model unloaded last
            self.assertFalse((self.root / "ollama.lock").exists())
            answers = sorted((self.root / "ai-log").glob("*/*/*/*-ollama-claude-code*.md"))
            self.assertEqual(len(answers), 2)  # one entry pair per image, token block as in the Claude entries
            head = answers[0].read_text()
            self.assertIn("ollama → claude-code (x_z-image-turbo)", head.splitlines()[0])
            self.assertRegex(head, r"tokens:\n  input: 0\n  output: 0\n  cache_read: 0\n  duration_ms: \d+")

            before = len(self.generated(fake))
            self.run_tool(fake)
            self.assertEqual(len(self.generated(fake)), before, "existing images are skipped")
            self.run_tool(fake, "--force", "Team")
            self.assertEqual(len(self.generated(fake)), before + 1)
            self.assertEqual(self.generated(fake)[-1]["prompt"].split(",")[0], "three people")
            _, listing = self.run_tool(fake, "--list")
            self.assertIn("rendered", listing)

    def test_unusable_render_is_refused_and_not_kept(self):
        with FakeOllama(self.routes(lambda b: png(uniform=True))) as fake:
            with self.assertRaises(SystemExit):
                self.run_tool(fake)
            self.assertFalse((self.root / "fixtures/demo/images/hero-studio.webp").exists())
            self.assertFalse((self.root / "ollama.lock").exists(), "lock released after a failure")

    def test_paths_outside_the_repository_are_refused(self):
        with FakeOllama({}) as fake:
            with self.assertRaises(SystemExit):
                self.run_tool(fake, "--out", "/tmp/elsewhere")
            with self.assertRaises(SystemExit):
                self.run_tool(fake, "--plan", "../outside.json")
            self.assertEqual(fake.requests, [])

    def test_unknown_force_name_and_dry_run(self):
        with FakeOllama({}) as fake:
            with self.assertRaises(SystemExit):
                self.run_tool(fake, "--force", "nope")
            _, text = self.run_tool(fake, "--dry-run")
            self.assertIn("hero-studio 1024x576: a long desk, soft light", text)
            self.assertEqual(fake.requests, [])

    def test_large_image_is_shrunk_under_two_megabytes(self):
        import random
        random.seed(1)
        noise = Image.frombytes("RGB", (900, 900), random.randbytes(900 * 900 * 3))
        buf = io.BytesIO()
        noise.save(buf, "PNG")
        self.assertLessEqual(len(ai.to_webp(buf.getvalue())), 2_000_000)

    def test_ollama_sidecar(self):
        with FakeOllama(self.routes(lambda b: png())) as fake:
            rc, _ = self.run_tool(fake, "--force", "team")
            self.assertEqual(rc, 0)
            sidecar = self.root / "fixtures/demo/images/team.webp.json"
            self.assertTrue(sidecar.exists())
            data = json.loads(sidecar.read_text())
            self.assertEqual(data["backend"], "ollama")
            self.assertEqual(data["model"], "x/z-image-turbo")
            self.assertEqual(data["tool_version"], "ollama")
            self.assertIsNone(data["quantize"])


@unittest.skipIf(Image is None, "Pillow missing")
class Mflux(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        root = Path(self.tmp.name).resolve()
        self.root = root
        oc.repo_root = lambda: root
        os.environ["AI_OLLAMA_LOCK"] = str(root / "ollama.lock")
        os.environ["AI_LOG_DIR"] = str(root / "ai-log")
        (root / "fixtures/demo/images").mkdir(parents=True)
        (root / "fixtures/demo/images/brief.md").write_text(BRIEF)
        plan = {"images": [{"name": "Hero Studio", "subject": "a long desk", "width": 1600, "height": 900},
                           {"name": "team", "subject": "three people", "width": 800, "height": 800}]}
        (root / "fixtures/demo/images/plan.json").write_text(json.dumps(plan))

        # Create fake mflux executable
        self.fake_mflux = root / "fake-mflux"
        fake_script = f"""#!/usr/bin/env python3
import sys
import json
import os
from pathlib import Path

# Record argv
call_record = {{
    "argv": sys.argv,
    "lock_held": os.path.isdir(os.environ.get("AI_OLLAMA_LOCK", ""))
}}
with open("{root / "mflux-calls.jsonl"}", "a") as f:
    f.write(json.dumps(call_record) + "\\n")

# Check for failure mode
if Path("{root / "mflux-fail"}").exists():
    sys.stderr.write("mflux failed as requested")
    sys.exit(1)

# Parse --output and write a non-uniform 64x64 PNG
output_path = None
for i, arg in enumerate(sys.argv):
    if arg == "--output" and i + 1 < len(sys.argv):
        output_path = sys.argv[i + 1]
        break

if output_path:
    from PIL import Image
    img = Image.new("RGB", (64, 64), (120, 120, 120))
    for x in range(64):
        for y in range(64):
            img.putpixel((x, y), (x * 4, y * 4, (x * y) % 256))
    img.save(output_path, "PNG")
"""
        self.fake_mflux.write_text(fake_script)
        self.fake_mflux.chmod(0o755)
        os.environ["AI_MFLUX_BIN"] = str(self.fake_mflux)
        os.environ["OLLAMA_BASE_URL"] = "http://127.0.0.1:9"  # dead port: a test must never touch the real Ollama

        os.chdir(root)

    def tearDown(self):
        os.chdir("/")
        os.environ.pop("AI_MFLUX_BIN", None)
        self.tmp.cleanup()

    def run_tool(self, *args):
        buf = io.StringIO()
        with redirect_stdout(buf):
            rc = ai.main(list(args))
        return rc, buf.getvalue()

    def test_mflux_default_backend_renders_images(self):
        rc, _ = self.run_tool()
        self.assertEqual(rc, 0)
        out = self.root / "fixtures/demo/images"
        for name in ("hero-studio", "team"):
            data = (out / f"{name}.webp").read_bytes()
            self.assertEqual(data[:4], b"RIFF")
            self.assertLess(len(data), 2_000_000)

        # Check mflux calls
        calls = [json.loads(line) for line in (self.root / "mflux-calls.jsonl").read_text().strip().split("\n") if line]
        self.assertEqual(len(calls), 2)
        first = calls[0]
        self.assertIn("-q", first["argv"])
        self.assertIn("8", first["argv"])
        self.assertIn("--steps", first["argv"])
        self.assertIn("9", first["argv"])
        self.assertIn("--width", first["argv"])
        self.assertIn("1024", first["argv"])
        self.assertIn("--height", first["argv"])
        self.assertIn("576", first["argv"])
        self.assertIn("--seed", first["argv"])
        self.assertIn("--prompt", first["argv"])
        self.assertIn("Avoid: text, watermark", " ".join(first["argv"]))
        self.assertTrue(first["lock_held"])

        # Check lock is released
        self.assertFalse((self.root / "ollama.lock").exists())

    def test_mflux_evicts_resident_models_but_never_calls_ollama_to_render(self):
        routes = {("GET", "/api/ps"): [{"models": [{"name": "gemma4:12b"}]}], ("POST", "/api/generate"): [{"done": True}]}
        with FakeOllama(routes) as fake:
            os.environ["OLLAMA_BASE_URL"] = fake.url
            rc, _ = self.run_tool()
            sent = [b for _, p, b in fake.requests if p == "/api/generate"]
        self.assertEqual(rc, 0)
        self.assertEqual([(b["model"], b["keep_alive"]) for b in sent], [("gemma4:12b", 0)])

    def test_mflux_failure_raises_systemexit(self):
        (self.root / "mflux-fail").write_text("")
        with self.assertRaises(SystemExit):
            self.run_tool()
        out = self.root / "fixtures/demo/images"
        self.assertEqual(list(out.glob("*.webp")), [])
        self.assertFalse((self.root / "ollama.lock").exists())

    def test_mflux_journal_uses_z_image_turbo_mflux(self):
        rc, _ = self.run_tool()
        self.assertEqual(rc, 0)
        answers = sorted((self.root / "ai-log").glob("*/*/*/*-ollama-claude-code*.md"))
        self.assertEqual(len(answers), 2)
        head = answers[0].read_text()
        self.assertIn("z-image-turbo-mflux", head.splitlines()[0])

    def test_sidecar_makes_the_image_reproducible(self):
        (self.root / "venv/bin").mkdir(parents=True)
        (self.root / "venv/lib/python3.13/site-packages/mflux-0.24.0.dist-info").mkdir(parents=True)
        fake_path = self.root / "venv/bin/fake-mflux"
        fake_path.write_text(self.fake_mflux.read_text())
        fake_path.chmod(0o755)
        os.environ["AI_MFLUX_BIN"] = str(fake_path)
        rc, _ = self.run_tool("--force", "team")
        self.assertEqual(rc, 0)
        sidecar = self.root / "fixtures/demo/images/team.webp.json"
        self.assertTrue(sidecar.exists())
        data = json.loads(sidecar.read_text())
        self.assertEqual(data["name"], "team")
        self.assertEqual(data["backend"], "mflux")
        self.assertEqual(data["model"], "Tongyi-MAI/Z-Image-Turbo")
        self.assertEqual(data["tool_version"], "0.24.0")
        w, h = ai.snap(800, 800, 1024)
        self.assertEqual((data["width"], data["height"]), (w, h))
        self.assertEqual(data["seed"], ai.seed_for({"name": "team"}))
        self.assertEqual(data["quantize"], 8)
        self.assertEqual(data["prompt"], ai.prompt_for({"subject": "three people"}, "soft light, flat colours", "text, watermark"))
        calls = [json.loads(line) for line in (self.root / "mflux-calls.jsonl").read_text().strip().split("\n") if line]
        last_call = calls[-1]
        seed = ai.seed_for({"name": "team"})
        self.assertIn(str(seed), last_call["argv"])
        self.assertTrue(last_call["argv"].index("--seed") < last_call["argv"].index(str(seed)))

    def test_jpeg_output_with_quality_and_limit(self):
        self.run_tool("--format", "jpeg", "--quality", "70", "--max-bytes", "50000", "--force", "team")
        out = self.root / "fixtures/demo/images"
        data = (out / "team.jpg").read_bytes()
        self.assertEqual(data[:2], b"\xff\xd8")
        self.assertLessEqual(len(data), 50000)
        self.assertFalse((out / "team.webp").exists())
        meta = json.loads((out / "team.jpg.json").read_text())
        self.assertEqual((meta["format"], meta["quality"], meta["max_bytes"]), ("jpeg", 70, 50000))

    def test_default_output_stays_webp(self):
        self.run_tool("--force", "team")
        out = self.root / "fixtures/demo/images"
        self.assertTrue((out / "team.webp").exists())
        self.assertFalse((out / "team.jpg").exists())
        meta = json.loads((out / "team.webp.json").read_text())
        self.assertEqual((meta["format"], meta["max_bytes"]), ("webp", 2_000_000))

    def test_bad_quality_and_limit_are_refused(self):
        for args in (("--quality", "0"), ("--quality", "96"), ("--max-bytes", "5")):
            with self.assertRaises(SystemExit, msg=str(args)):
                self.run_tool(*args)
        self.assertFalse((self.root / "mflux-calls.jsonl").exists(), "the fake must not have run")

    def test_list_uses_the_format_extension(self):
        self.run_tool("--format", "jpeg", "--force", "team")
        _, jpeg_listing = self.run_tool("--format", "jpeg", "--list")
        _, webp_listing = self.run_tool("--list")
        self.assertTrue(any("rendered" in x for x in jpeg_listing.splitlines() if x.startswith("team")))
        self.assertTrue(any("missing/unusable" in x for x in webp_listing.splitlines() if x.startswith("team")))

    def test_sidecar_version_is_unknown_without_a_dist_info(self):
        self.assertEqual(ai.mflux_version(), "unknown")


class Lock(unittest.TestCase):
    def test_second_holder_waits_then_exits_2(self):
        with tempfile.TemporaryDirectory() as tmp:
            os.environ["AI_OLLAMA_LOCK"] = str(Path(tmp) / "l")
            with oc.lock("a"):
                with self.assertRaises(SystemExit) as cm, oc.lock("b", wait=0):
                    pass
                self.assertEqual(cm.exception.code, 2)
            self.assertFalse((Path(tmp) / "l").exists())
            with oc.lock("c", wait=0):  # free again
                pass

    def test_dead_owner_is_reported_not_taken_over(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "l"
            path.mkdir()
            (path / "owner").write_text("pid=999999 role=x\n")
            os.environ["AI_OLLAMA_LOCK"] = str(path)
            with self.assertRaises(SystemExit), oc.lock("b", wait=0):
                pass
            self.assertTrue(path.exists())

    def test_nonlocal_base_url_refused(self):
        os.environ["OLLAMA_BASE_URL"] = "http://example.com:11434"
        with self.assertRaises(SystemExit):
            oc.base_url()


if __name__ == "__main__":
    unittest.main()
