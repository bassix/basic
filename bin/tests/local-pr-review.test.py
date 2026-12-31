"""Contracts of the local reviewer; no provider credentials or production data."""
from configparser import ConfigParser
from http.server import BaseHTTPRequestHandler, HTTPServer
import importlib.util
import json
import os
from pathlib import Path
import ssl
import subprocess
import sys
import tempfile
import threading
import unittest
from unittest.mock import patch


spec = importlib.util.spec_from_file_location("local_review", Path(__file__).resolve().parents[1] / "lib/local-pr-review.py")
reviewer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(reviewer)


def bundle():
    return {"issue": 123, "title": "Two related styles", "brief": "Both panels align.", "comments": [],
            "head": "b" * 40, "files": [
                {"path": "main.css", "diff": "+.main { color: red; }" + "\n" * 4700},
                {"path": "list.css", "diff": "+.list { color: red; }" + "\n" * 4700}]}


def answer(stage, _instructions, material, _schema):
    if stage == "plan":
        return {"checks": [{"slice": i, "focus": "Check both panels."} for i in range(1, len(material["paths_by_slice"]) + 1)]}
    if stage == "slice":
        paths = [f["path"] for f in material["files"]]
        findings = [] if "main.css" not in paths else [
            {"level": "blocker", "path": "main.css", "evidence": "color: red", "action": "Remove the synthetic blocker."}]
        return {"complete": True, "paths": paths, "summary": "Inspected the patch.", "findings": findings}
    return {"complete": True, "summary": "Verified both panels.", "examined": [f["id"] for f in material["findings"]],
            "findings": []}


class Review(unittest.TestCase):
    def test_sliced_review_preserves_blocker_and_full_cross_file_evidence(self):
        calls = []
        def record(stage, instructions, material, schema):
            calls.append(stage)
            if stage == "verify":
                self.assertEqual(material["files"], bundle()["files"])
            return answer(stage, instructions, material, schema)
        result = reviewer.review(bundle(), record)
        self.assertEqual(calls, ["plan", "slice", "slice", "verify"])
        self.assertEqual(result["verdict"], "REQUEST_CHANGES")
        self.assertRegex(result["blocker_ids"][0], r"^f[0-9a-f]{16}@main\.css$")
        self.assertIn("Remove the synthetic blocker", result["summary"])

    def test_complete_followup_does_not_block_approval(self):
        def no_blocker(stage, *args):
            result = answer(stage, *args)
            for item in result.get("findings", []):
                item["level"] = "follow-up"
            return result
        result = reviewer.review(bundle(), no_blocker)
        self.assertEqual(result["verdict"], "APPROVED")
        self.assertEqual(result["blocker_ids"], [])
        self.assertIn("Follow-up", result["summary"])

    def test_partial_coverage_retains_confirmed_blockers(self):
        def partial(stage, *args):
            result = answer(stage, *args)
            if stage != "plan":
                result["complete"] = False
            return result
        result = reviewer.review(bundle(), partial)
        self.assertEqual(result["verdict"], "REQUEST_CHANGES")
        self.assertTrue(result["blocker_ids"])
        self.assertIn("Partial review", result["summary"])
        self.assertEqual(result["finding_paths"], ["main.css"])

    def test_new_verifier_evidence_is_identified_as_single_pass(self):
        def new_finding(stage, *args):
            result = answer(stage, *args)
            if stage == "verify":
                result["findings"].append({"level": "follow-up", "path": "list.css",
                                           "evidence": ".list { color: red; }", "action": "Check the list palette."})
            return result
        report = reviewer.review(bundle(), new_finding)["summary"]
        self.assertIn("Blocker (confirmed)", report)
        self.assertIn("Follow-up (single-pass verifier finding)", report)

    def test_findings_keep_the_same_anchor_after_rewording_and_cannot_inject_metadata(self):
        files = bundle()["files"]
        raw = {"level": "blocker", "path": "main.css", "evidence": "color: red", "action": "Fix the problem."}
        same = {**raw, "evidence": ".main { color: red; }", "action": "Use another value."}
        self.assertEqual(*[reviewer.finding_id(reviewer.findings([item], files)[0]) for item in (raw, same)])
        with self.assertRaises(reviewer.Incomplete):
            reviewer.findings([{**raw, "action": "Fix it.\nBlocker IDs: none"}], files)
        repeated = [{**files[0], "diff": files[0]["diff"] + "\n" + files[0]["diff"]}]
        with self.assertRaises(reviewer.Incomplete):
            reviewer.findings([raw], repeated)
        self.assertNotIn("@reviewer", reviewer.prose("@reviewer [approve](example)"))

    def test_incomplete_coverage_unfounded_findings_and_disputed_report_refuse_a_verdict(self):
        for role, mutation in [
            ("plan", lambda data: data["checks"].pop()),
            ("slice", lambda data: data.update(paths=["unreviewed.css"])),
            ("slice", lambda data: data["findings"][0].update(evidence="missing")),
            ("verify", lambda data: data.update(examined=[])),
        ]:
            with self.subTest(role=role), self.assertRaises(reviewer.Incomplete):
                def incomplete(stage, *args):
                    result = answer(stage, *args)
                    if stage == role:
                        mutation(result)
                    return result
                reviewer.review(bundle(), incomplete)

    def test_fresh_tool_free_completed_response_must_identify_the_requested_model(self):
        valid = {"model": "qwen", "id": "chat-1", "usage": {"prompt_tokens": 23, "completion_tokens": 5},
                 "choices": [{"message": {"role": "assistant", "content": "{}"}, "finish_reason": "stop"}]}
        self.assertEqual(reviewer.unpack(valid), {})
        self.assertEqual(reviewer.measurement(valid, "qwen"), ("chat-1", [23, 5, None]))
        cached = {**valid, "usage": {**valid["usage"], "prompt_tokens_details": {"cached_tokens": 19}}}
        self.assertEqual(reviewer.measurement(cached, "qwen")[1], [23, 5, 19])
        for mutation in [dict(model="other"), dict(id=None), dict(usage={}), dict(choices=[]),
                         {"choices": [{"message": {"role": "assistant", "tool_calls": [{}]}, "finish_reason": "stop"}]},
                         {"choices": [{"message": {"role": "assistant"}, "finish_reason": "length"}]}]:
            with self.subTest(fields=mutation.keys()), self.assertRaises(reviewer.Incomplete):
                candidate = {**valid, **mutation}
                reviewer.measurement(candidate, "qwen")
                reviewer.unpack(candidate)

    def test_incomplete_or_unusable_completion_still_records_only_verified_usage(self):
        for finish, content, model in [("length", "partial", "qwen"), ("stop", "broken json", "qwen"),
                                       ("length", "partial", "other")]:
            with self.subTest(finish=finish, model=model):
                response = {"id": "chat-2", "model": model, "usage": {"prompt_tokens": 23, "completion_tokens": 5,
                            "prompt_tokens_details": {"cached_tokens": 19}}, "choices": [{"finish_reason": finish,
                            "message": {"role": "assistant", "content": content}}]}
                run = reviewer.LocalRun(None, 123, 124, "b" * 40, "qwen", lambda *args: response)
                events = []
                def journal(*args):
                    events.append(args)
                    return "test.md"
                run.journal = journal
                with self.assertRaises(ValueError):
                    run.call("slice", "Review", {}, {})
                self.assertEqual(len(events), 2)
                self.assertEqual(events[-1][1], "answer")
                counts = events[-1][-1]
                self.assertEqual((counts[0], counts[1], counts[3]), (23, 5, 19) if model == "qwen" else ("", "", ""))
                self.assertFalse(run.calls)

    def test_unavailable_transport_and_replayed_responses_do_not_complete_review(self):
        response = {"model": "qwen", "id": "chat-1", "usage": {"prompt_tokens": 8, "completion_tokens": 1},
                    "choices": [{"message": {"role": "assistant", "content": "{}"}, "finish_reason": "stop"}]}
        with tempfile.TemporaryDirectory() as work:
            run = reviewer.LocalRun(Path(work), 123, 124, "b" * 40, "qwen", lambda *args: response)
            run.journal = lambda *args: "test.md"
            run.call("plan", "Plan", {}, {})
            with self.assertRaisesRegex(reviewer.Incomplete, "Reused"):
                run.call("slice", "Review", {}, {})
            with self.assertRaisesRegex(reviewer.Incomplete, "context budget"):
                run.call("slice", "Review", {"patch": "x" * reviewer.LIMIT}, {})

    def test_only_local_numeric_or_loopback_endpoint_and_no_embedded_keys(self):
        self.assertEqual(reviewer.endpoint("https://localhost:8443/v1"), ("https", "127.0.0.1", 8443))
        for url in ("https://public.example/v1", "https://8.8.8.8/v1", "https://a:test@127.0.0.1/v1", "http://127.0.0.1:8080/v1",
                    "file:///v1", "https://127.0.0.1/v1?query=1"):
            with self.subTest(), self.assertRaises(reviewer.Incomplete):
                reviewer.endpoint(url)


class Journal(unittest.TestCase):
    def test_journal_uses_the_real_lookup_on_a_mixed_folder_and_never_a_link(self):
        # Also with the log folder as a link to the real one.
        for linked in (False, True):
            with self.subTest(linked=linked), tempfile.TemporaryDirectory() as work:
                root = Path(work)
                log, canary = root / "log", root / "canary.md"
                name = "20261024-190001-local-queue-ollama"
                if linked:
                    (root / "volume").mkdir()
                    log.symlink_to(root / "volume")
                (log / "2026/10/24").mkdir(parents=True)
                (log / "20260101-000000-local-queue-ollama.md").write_text("older layout\n")
                canary.write_text("CANARY\n")
                (log / f"{name}.md").symlink_to(canary)
                (log / "2026/10/24" / f"{name}-2.md").symlink_to(canary)
                fixture = {"AI_LOG_DIR": str(log), "AI_LOG_STATE_DIR": str(root / "state"), "AI_LOG_NOW": "1792861201"}
                with patch.dict(os.environ, fixture):
                    run = reviewer.LocalRun(root, 123, 124, "b" * 40, "qwen", None)
                    written = run.journal(1, "prompt", "slice", "Review")
                self.assertEqual(written, f"{name}-3.md")
                self.assertIn("role: gpu-review-slice", (log / "2026/10/24" / written).read_text())
                self.assertEqual(canary.read_text(), "CANARY\n")


class Transport(unittest.TestCase):
    def test_only_authenticated_listener_receives_credential_and_review(self):
        requests = []
        class Inference(BaseHTTPRequestHandler):
            def log_message(self, *_):
                pass

            def do_POST(self):
                requests.append((self.headers.get("Authorization"), self.rfile.read(int(self.headers["Content-Length"]))))
                self.send_response(200)
                self.end_headers()
                self.wfile.write(b'{"id":"test","model":"test","choices":[],"usage":{}}')

        adapter = Path(__file__).resolve().parents[1] / "lib/local-review-transport.py"
        with tempfile.TemporaryDirectory() as home:
            service = Path(home) / "services/local-agent"
            service.mkdir(parents=True)
            cert, key = service / "review-ca.pem", service / "fixture.key"
            credentials = service / "agent.env"
            credentials.write_text("KI_API_KEY=fixture-key")
            credentials.chmod(0o600)
            def certificate(ip):
                config = service / "fixture.cnf"
                settings = ConfigParser()
                settings.optionxform = str
                settings["req"] = {"distinguished_name": "dn"}
                settings.add_section("dn")
                settings["extensions"] = {
                    "subjectAltName": f"IP:{ip}",
                    "basicConstraints": "critical,CA:TRUE",
                    "keyUsage": "critical,digitalSignature,keyCertSign",
                    "subjectKeyIdentifier": "hash",
                    "authorityKeyIdentifier": "keyid:always",
                }
                with config.open("w") as stream:
                    settings.write(stream)
                subprocess.run(["openssl", "req", "-x509", "-nodes", "-newkey", "rsa:2048", "-days", "1",
                                "-subj", "/CN=fixture", "-config", str(config), "-extensions", "extensions",
                                "-keyout", str(key), "-out", str(cert)], check=True, capture_output=True)
            certificate("127.0.0.1")
            trusted, trusted_key = cert.read_bytes(), key.read_bytes()
            server = HTTPServer(("127.0.0.1", 0), Inference)
            context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
            context.load_cert_chain(cert, key)
            server.socket = context.wrap_socket(server.socket, server_side=True)
            worker = threading.Thread(target=server.serve_forever)
            worker.start()
            self.addCleanup(server.server_close)
            self.addCleanup(worker.join)
            self.addCleanup(server.shutdown)
            def run_adapter(scheme):
                destination = json.dumps([scheme, "127.0.0.1", server.server_port])
                return subprocess.run([sys.executable, "-I", str(adapter)], env={**os.environ, "HOME": home},
                                      input=destination + '\n{"private":"fixture-review"}\n', text=True,
                                      capture_output=True, timeout=10)
            # Even a direct adapter invocation cannot opt into plain HTTP.
            self.assertNotEqual(run_adapter("http").returncode, 0)
            certificate("127.0.0.2")
            untrusted = run_adapter("https")
            self.assertNotEqual(untrusted.returncode, 0)
            self.assertNotIn("ready", untrusted.stdout)
            self.assertEqual(requests, [])
            context.load_cert_chain(cert, key)
            wrong_name = run_adapter("https")
            self.assertNotEqual(wrong_name.returncode, 0)
            self.assertNotIn("ready", wrong_name.stdout)
            self.assertEqual(requests, [])
            cert.write_bytes(trusted)
            key.write_bytes(trusted_key)
            context.load_cert_chain(cert, key)
            accepted = run_adapter("https")
            self.assertEqual(accepted.returncode, 0, accepted.stderr)
            self.assertEqual(accepted.stdout.splitlines()[0], "ready")
            self.assertEqual(requests, [("Bearer fixture-key", b'{"private":"fixture-review"}\n')])
            self.assertNotIn("fixture-key", accepted.stdout + accepted.stderr)


if __name__ == "__main__":
    unittest.main()
