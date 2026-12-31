"""Cases of the supervisor rules (docker/supervisor, #1885): the gap of 2026-11-27 replayed, and per rule one case that
fires and one that does not; the notifier's signature against a fixed vector. No network, no Docker."""
import copy
import io
import json
import os
import sys
import http.client
import tempfile
import urllib.error
import unittest
from unittest.mock import Mock, patch
from datetime import datetime, timedelta, timezone

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
sys.path.insert(0, os.path.join(ROOT, "docker", "supervisor"))
TMP = tempfile.mkdtemp(prefix="supervisor-test-")
os.environ["SUPERVISOR_DATA"] = TMP
import notify  # noqa: E402
import supervisor as sv  # noqa: E402

CFG = sv.load_config(os.path.join(ROOT, "docker", "supervisor", "config.example.json"))
with open(os.path.join(ROOT, "bin", "tests", "fixtures", "supervisor", "gap-20261127.json")) as _fh:
    GAP = json.load(_fh)["snapshot"]
T0 = "2026-11-28T10:00:00+00:00"


def at(minutes_after, base=T0):
    return sv.iso(sv.parse(base) + sv.timedelta(minutes=minutes_after))


def snap(**kw):
    s = {"gitea": {"ok": True, "latency": 0.1}, "pulls": [], "comments": [], "issues": {}, "active_runs": [], "env": {},
         "develop": {"sha": "a" * 40, "failed": []}, "po": {"last_activity": at(0), "waker_alive": True}}
    s.update(kw)
    return s


def comment(cid, user, first, issue=7, minutes=0):
    return {"id": cid, "issue": issue, "user": user, "at": at(minutes), "first": first, "text": first}


def pr(number=7, contexts=None, reviews=None, **kw):
    p = {"number": number, "state": "open", "head_sha": "b" * 40, "head_ref": "feature/%d-x" % number, "base": "develop",
         "author": "dev-bot", "labels": [], "merged": False, "merged_at": None, "title": "t", "reviews": reviews or [],
         "contexts": contexts or []}
    p.update(kw)
    return p


def ctx(status, minutes=0):
    return {"context": "CI / job", "status": status, "at": at(minutes)}


def keys(snapshot, minutes, counters=None, holds=None):
    owed = sv.evaluate(CFG, snapshot, sv.parse(at(minutes)), {} if counters is None else counters, holds or [])
    return [o["key"] for o in owed if not o["held"]]


class Gap(unittest.TestCase):
    def owed(self, when):
        return [o["key"] for o in sv.evaluate(CFG, GAP, sv.parse(when), {}, [])]

    def test_replay(self):
        cases = [
            ("2026-11-27T17:35:00+01:00", "handoff:1855:43810", False),  # three minutes after the line
            ("2026-11-27T17:45:00+01:00", "handoff:1855:43810", True),  # the action line of 17:32, owed after ten minutes
            ("2026-11-27T17:45:00+01:00", "handoff:1877:43792", True),  # the hand-off of 17:15 without an answer
            ("2026-11-27T18:20:00+01:00", "handoff:1849:43819", True),  # a Blocked line on a closed issue still counts
            ("2026-11-27T18:20:00+01:00", "handoff:1858:43813", True),
            ("2026-11-27T17:45:00+01:00", "handoff:1821", False),  # a hand-off about a pull request merged already
            ("2026-11-27T17:45:00+01:00", "handoff:1831", False),
            ("2026-11-28T10:40:00+01:00", "handoff:", False),  # everything answered by the morning's comments and merges
        ]
        for when, key, want in cases:
            with self.subTest(when=when, key=key):
                self.assertEqual(any(k.startswith(key) for k in self.owed(when)), want)


class CommitStatus(unittest.TestCase):
    def test_context_51_on_pull_and_develop(self):
        def get(path, *, max_bytes=None):
            if "pulls?state=open" in path:
                return [{"number": 7, "state": "open", "head": {"sha": "b", "ref": "feature"},
                         "base": {"ref": "develop"}, "user": {"login": "dev"}, "labels": [], "title": "test"}]
            if "/branches/" in path:
                return {"commit": {"id": "a"}}
            if "/commits/" in path:
                if path.endswith("limit=50&page=3"):
                    return {"sha": path.split("/")[-2], "statuses": None, "total_count": 0, "state": "pending"}
                if path.endswith("limit=50&page=2"):
                    return {"statuses": [{"context": "last", "state": "failure", "updated_at": at(0)}]}
                return {"state": "success", "total_count": 50, "statuses": [
                    {"context": str(i), "status": "success", "updated_at": at(0)} for i in range(50)]}
            return {} if "/actions/" in path else []

        env = {"SUPERVISOR_GITEA_TOKEN": "fixture", "GITEA_URL": "fixture", "GITEA_OWNER": "org", "GITEA_REPO": "repo"}
        with patch.dict(os.environ, env), patch.object(sv, "Api") as api, patch.object(sv, "_save"):
            api.return_value.get.side_effect = get
            result = sv.collect(CFG, sv.parse(T0), {})
        self.assertEqual(keys(snap(pulls=result["pulls"]), 16), ["red:7:b"])
        self.assertEqual(result["develop"]["failed"], ["last"])

    def test_status_body_is_bounded_before_decoding(self):
        api = sv.Api("https://example.invalid", "fixture")
        limit = 2 * 1024 * 1024
        end = json.dumps({"sha": "a", "statuses": None, "total_count": 0, "state": "pending"}).encode()
        with patch("urllib.request.urlopen", return_value=io.BytesIO(end.ljust(limit))):
            self.assertEqual(sv._contexts(api, "repo", "a"), [])
        body = io.BytesIO(end.ljust(limit + 100))
        with patch("urllib.request.urlopen", return_value=body), patch.object(body, "read", wraps=body.read) as read:
            with self.assertRaisesRegex(sv.GitHostUnavailable, "too large"):
                sv._contexts(api, "repo", "a")
            read.assert_called_once_with(limit + 1)

    def test_bounds_on_retained_fields(self):
        api = Mock()
        for key, value in (("context", "x" * 257), ("status", "x" * 65), ("updated_at", "x" * 65), ("updated_at", {})):
            with self.subTest(key=key, value=type(value)):
                api.get.side_effect = [{"statuses": [{"context": "job", "status": "success", key: value}]},
                                       {"sha": "a", "statuses": None, "total_count": 0, "state": "pending"}]
                with self.assertRaisesRegex(sv.GitHostUnavailable, "Invalid commit status"):
                    sv._contexts(api, "repo", "a")

    def test_failure_inserted_after_short_page(self):
        first = {"statuses": [{"context": "job", "status": "success"}]}
        changed = {"statuses": [{"context": "new", "status": "failure"}, *first["statuses"]]}
        end = {"sha": "a", "statuses": None, "total_count": 0, "state": "pending"}
        api = Mock()
        api.get.side_effect = [first, end, changed, changed, end, changed]
        self.assertEqual(sv._status([row["status"] for row in sv._contexts(api, "repo", "a")]), "failure")

        api.get.side_effect = [first, end, changed] * 3
        with self.assertRaisesRegex(sv.GitHostUnavailable, "three readings"):
            sv._contexts(api, "repo", "a")

    def test_moving_context_and_invalid_end(self):
        page = {"statuses": [{"context": "job", "id": 2, "status": "pending"},
                             {"context": "job", "id": 1, "status": "success"}]}
        end = {"sha": "a", "statuses": None, "total_count": 0, "state": "pending"}
        api = Mock()
        api.get.side_effect = [page, page, page, end, page]
        self.assertEqual(sv._contexts(api, "repo", "a"), [{"context": "job", "status": "pending", "at": None}])
        for pages in ([page, end], [page, {"statuses": []}], [page] * 6):
            api.get.side_effect = pages
            with self.assertRaises(sv.GitHostUnavailable):
                sv._contexts(api, "repo", "other")

        api.get.side_effect = [{"statuses": [{"context": str(i), "status": "success"}]} for i in range(20)]
        with self.assertRaisesRegex(sv.GitHostUnavailable, "20 pages"):
            sv._contexts(api, "repo", "a")

    def test_undecodable_status_is_host_unavailability(self):
        api = sv.Api("https://example.invalid", "fixture")
        for body in (b"\xff", b"[" * 10000):
            with patch("urllib.request.urlopen", return_value=io.BytesIO(body)):
                with self.assertRaisesRegex(sv.GitHostUnavailable, "Invalid commit status JSON"):
                    sv._contexts(api, "repo", "a")

    def test_warning_is_never_announced_as_green(self):
        state = {}
        sv.news(CFG, snap(), state)
        lines = sv.news(CFG, snap(pulls=[pr(contexts=[ctx("warning")])]), state)
        self.assertIn("finished: warning", lines[-1])
        self.assertEqual(sv._status(["success", "skipped"]), "success")
        self.assertEqual(sv._status(["pending", "error"]), "failure")
        self.assertEqual(sv._status([]), "pending")


class Rules(unittest.TestCase):
    def test_handoff(self):
        s = snap(comments=[comment(1, "dev-bot", "Ready for review: PR #7")])
        self.assertEqual(keys(s, 9), [])
        self.assertEqual(keys(s, 11), ["handoff:7:1"])
        s["comments"].append(comment(2, "claude-bot", "taken", minutes=5))
        self.assertEqual(keys(s, 11), [])

    def test_merge(self):
        review = {"user": "claude-bot", "state": "APPROVED", "commit_id": "b" * 40, "stale": False, "dismissed": False, "at": at(0)}
        s = snap(pulls=[pr(contexts=[ctx("success")], reviews=[review])])
        self.assertEqual(keys(s, 9), [])
        self.assertEqual(keys(s, 11), ["merge:7:" + "b" * 9])
        s["pulls"][0]["contexts"][0]["at"] = None
        self.assertEqual(keys(s, 11), [])
        s["pulls"][0]["contexts"] = [ctx("success"), ctx("failure")]
        self.assertEqual([k for k in keys(s, 11) if k.startswith("merge")], [])

    def test_red(self):
        s = snap(pulls=[pr(contexts=[ctx("failure")])])
        self.assertEqual(keys(s, 14), [])
        self.assertEqual(keys(s, 16), ["red:7:" + "b" * 9])
        s["pulls"][0]["contexts"].append(ctx("pending"))
        self.assertEqual(keys(s, 16), [])

    def test_pipelines(self):
        runs = [{"head_sha": "1" * 40, "branch": "#1", "workflow": "ci.yml"}, {"head_sha": "2" * 40, "branch": "#2", "workflow": "ci.yml"}]
        counters = {}
        self.assertEqual(keys(snap(active_runs=runs), 1, counters), [])  # needs two runs in a row
        self.assertEqual(keys(snap(active_runs=runs), 3, counters), ["pipelines"])
        deploy = [dict(runs[0]), dict(runs[1], workflow="cd.yml")]
        self.assertEqual(keys(snap(active_runs=deploy), 5, counters), [])  # a deploy job does not count

    def test_git_host(self):
        counters = {}
        slow = snap(gitea={"ok": True, "latency": 3.5})
        self.assertEqual(keys(slow, 1, counters), [])
        self.assertEqual(keys(slow, 3, counters), ["gitea"])
        self.assertEqual(keys(snap(), 5, counters), [])

    def test_environment(self):
        counters = {}
        down = snap(env={"dev": {"code": 502, "ok": False}})
        self.assertEqual([keys(down, i, counters) for i in (1, 2)], [[], []])
        self.assertEqual(keys(down, 3, counters), ["env:dev"])
        self.assertEqual(keys(snap(env={"dev": {"code": 200, "ok": True}}), 4, counters), [])

    def test_develop(self):
        red = snap(develop={"sha": "c" * 40, "failed": ["CI / job"]})
        self.assertEqual(keys(red, 1), ["develop:" + "c" * 9])
        self.assertEqual(keys(snap(), 1), [])

    def test_waker(self):
        idle = snap(po={"last_activity": at(0), "waker_alive": False})
        self.assertEqual(keys(idle, 4), [])
        self.assertEqual(keys(idle, 6), ["waker"])
        self.assertEqual(keys(snap(po={"last_activity": at(0), "waker_alive": True}), 6), [])

    def test_hold(self):
        s = snap(develop={"sha": "c" * 40, "failed": ["x"]})
        hold = [{"key": "develop:", "reason": "parked", "until": at(60)}]
        self.assertEqual(keys(s, 1, holds=hold), [])
        self.assertEqual(keys(s, 61, holds=hold), ["develop:" + "c" * 9])  # a hold ends at its time

    def test_escalation_counts_from_the_original_time(self):
        """Hand-off at t0, nobody reacts, no waker: one run every polling interval, evaluate() and step() together."""
        s = snap(comments=[comment(1, "dev-bot", "Ready for review: PR #7")], po={"last_activity": None, "waker_alive": False})
        state, wake, notice = {}, None, None
        for m in range(0, 61, CFG["interval_seconds"] // 60):
            now = sv.parse(at(m))
            owed = sv.evaluate(CFG, s, now, state.setdefault("counters", {}), [])
            for e in sv.step(CFG, owed, state, now, None):
                wake = wake if wake is not None or not e.startswith("ESCALATE-WAKE") else m
                notice = notice if notice is not None or not e.startswith("ESCALATE-STAKEHOLDER") else m
        self.assertLessEqual(wake, 15)  # the session works on it within fifteen minutes
        self.assertLessEqual(notice, 30)  # the stakeholder has a message within thirty
        self.assertGreaterEqual(wake, 10)

    def test_a_session_that_reacts_is_not_escalated(self):
        s = snap(comments=[comment(1, "dev-bot", "Question: x")])
        state = {}
        out = []
        for m in range(0, 61, 2):
            now = sv.parse(at(m))
            owed = sv.evaluate(CFG, s, now, state.setdefault("counters", {}), [])
            out += sv.step(CFG, owed, state, now, now)  # active right now, every run
        self.assertEqual([e for e in out if e.startswith("ESCALATE")], [])
        self.assertTrue(any(e.startswith("OWED") for e in out))

    def test_wake_repeats_and_clears(self):
        state, owed = {}, [{"key": "k", "text": "t", "since": at(0), "held": None, "held_until": None}]
        now = lambda m: sv.parse(at(m))  # noqa: E731
        self.assertTrue(sv.step(CFG, owed, state, now(0), now(-60))[0].startswith("OWED"))
        self.assertEqual(sv.step(CFG, owed, state, now(5), now(-60)), [])
        self.assertTrue(sv.step(CFG, owed, state, now(13), now(-60))[0].startswith("ESCALATE-WAKE"))
        self.assertEqual(sv.step(CFG, owed, state, now(15), now(-60)), [])  # one wake per interval
        self.assertTrue(sv.step(CFG, [], state, now(40), now(39))[0].startswith("CLEARED"))

    def test_hold_file_needs_reason_and_end_with_time_zone(self):
        path = os.path.join(TMP, "holds.json")
        entries = [{"key": "a", "reason": "r", "until": at(5)}, {"key": "b", "reason": "r"}, {"key": "c", "until": at(5)},
                   {"key": "d", "reason": "r", "until": "2026-11-29T12:00:00"},  # no time zone
                   {"key": 5, "reason": "r", "until": at(5)}, {"key": "e", "reason": ["x"], "until": at(5)}, "text", None]
        with open(path, "w") as fh:
            json.dump(entries, fh)
        sv.HOLDS_PATH = path
        valid, ignored = sv.load_holds(sv.parse(at(0)))
        self.assertEqual(([h["key"] for h in valid], len(ignored)), (["a"], 7))
        self.assertIn("d", ignored)
        # monitoring goes on: the evaluation with the surviving holds does not raise
        self.assertEqual(keys(snap(develop={"sha": "c" * 40, "failed": ["x"]}), 1, holds=valid), ["develop:" + "c" * 9])


def workdir(files=None):
    """A data directory of its own for one run of the loop; files maps a name to text."""
    root = tempfile.mkdtemp(dir=TMP)
    sv.STATE_DIR, sv.HOLDS_PATH, sv.CONFIG_PATH = os.path.join(root, "state"), os.path.join(root, "holds.json"), os.path.join(root, "config.json")
    os.makedirs(sv.STATE_DIR)
    base = dict(CFG, probes={}, session_transcripts="")
    with open(sv.CONFIG_PATH, "w") as fh:
        json.dump(base, fh)
    for name, text in (files or {}).items():
        path = os.path.join(root, name) if name in ("holds.json", "config.json") else os.path.join(sv.STATE_DIR, name)
        with open(path, "w") as fh:
            fh.write(text)
    return root


def read(name):
    with open(os.path.join(sv.STATE_DIR, name)) as fh:
        return fh.read()


class Delivery(unittest.TestCase):
    def setUp(self):
        workdir()
        self.state = {"outbox": [{"key": "handoff:7:1", "text": "owed for 28 min", "attempts": 0, "next": at(0), "state": "pending"}]}

    def attempt(self, m, results):
        sent = []

        def sender(text):
            sent.append(text)
            return results.pop(0)

        sv.deliver(CFG, self.state, sv.parse(at(m)), "stamp", sender)
        return sent

    def test_failure_then_success_delivers_exactly_once(self):
        results = [(False, "FAILED (URLError)"), (True, "sent (HTTP 201)")]
        self.assertEqual(len(self.attempt(0, results)), 1)  # fails
        self.assertEqual(self.attempt(1, results), [])  # back-off: not yet due
        self.assertEqual(len(self.attempt(2, results)), 1)  # second attempt succeeds
        self.assertEqual(self.state["outbox"], [])
        self.assertEqual(self.attempt(60, results), [])  # delivered: never again
        log = read("events.log")
        self.assertIn("attempt 1 of 6: FAILED (URLError)", log)
        self.assertIn("attempt 2 of 6: sent (HTTP 201)", log)

    def test_permanent_failure_is_bounded_and_visible(self):
        sent = 0
        for m in range(0, 400, 1):
            sent += len(self.attempt(m, [(False, "FAILED (URLError)")] * 3))
        self.assertEqual(sent, CFG["limits"]["notify_attempts"])
        self.assertEqual(self.state["outbox"][0]["state"], "failed")
        self.assertIn("NOTIFY-GAVE-UP handoff:7:1", read("events.log"))

    def test_owed_txt_shows_the_undelivered_message(self):
        self.state["outbox"][0].update(attempts=6, state="failed")
        entry = {"first_seen": at(0), "last_emitted": at(0), "level": 3, "wakes": 0}
        self.state["items"] = {"handoff:7:1": entry}
        workdir({"state.json": json.dumps(self.state)})
        sv.run_once(dict(CFG, probes={}, session_transcripts=""))
        self.assertIn("NOT DELIVERED (1)", read("owed.txt"))
        self.assertIn("gave up", read("owed.txt"))


class MalformedFiles(unittest.TestCase):
    """No damaged input file may stop the loop: the run goes on, says so in owed.txt and logs it once."""

    def run_loop(self, files, sets_config=False):
        workdir(files)
        cfg, wait = sv.cycle(None)
        return cfg, wait

    def test_holds_not_json(self):
        cfg, _ = self.run_loop({"holds.json": "[{"})
        self.assertIsNotNone(cfg)
        self.assertIn("holds.json unreadable", read("owed.txt"))

    def test_holds_naive_time(self):
        self.run_loop({"holds.json": json.dumps([{"key": "gitea", "reason": "r", "until": "2026-11-29T12:00:00"}])})
        self.assertIn("hold ignored: gitea", read("owed.txt"))
        self.assertEqual(sv.cycle(sv.load_config())[1], 120)  # and the next run works as well

    def test_config_damaged_keeps_the_last_good_one(self):
        root = workdir()
        cfg, _ = sv.cycle(None)
        with open(os.path.join(root, "config.json"), "w") as fh:
            fh.write('{"po_login": ')
        again, _ = sv.cycle(cfg)
        self.assertEqual(again, cfg)
        self.assertIn("config.json unusable", read("owed.txt"))

    def test_config_missing_a_limit_and_no_good_one(self):
        root = workdir()
        bad = dict(CFG)
        bad["limits"] = {k: v for k, v in CFG["limits"].items() if k != "wake_minutes"}
        with open(os.path.join(root, "config.json"), "w") as fh:
            json.dump(bad, fh)
        cfg, wait = sv.cycle(None)
        self.assertEqual((cfg, wait), (None, 60))
        self.assertIn("NOT watching", read("owed.txt"))
        self.assertFalse(os.path.exists(os.path.join(sv.STATE_DIR, "heartbeat")))  # unhealthy, not silent

    def test_state_json_wrong_shape(self):
        for text in ("[]", "{\"items\": {\"k\": {\"first_seen\": \"2026-11-28T10:00:00\"}}, \"outbox\": 5, \"seen\": 3}", "not json"):
            with self.subTest(text=text):
                cfg, _ = self.run_loop({"state.json": text})
                self.assertIsNotNone(cfg)
                self.assertTrue(os.path.exists(os.path.join(sv.STATE_DIR, "heartbeat")))
                self.assertIn("state.json", read("owed.txt"))

    def test_cache_json_damaged(self):
        cfg, _ = self.run_loop({"cache.json": json.dumps({"comments": [{"id": 1}], "closed_pulls": []})})
        self.assertIsNotNone(cfg)
        self.assertIn("cache.json damaged", read("owed.txt"))
        self.assertTrue(sv.cache_damaged({"comments": "x"}))


def aside(prefix):
    return sorted(f for f in os.listdir(sv.STATE_DIR) if f.startswith(prefix + ".damaged-"))


def beat():
    return os.path.exists(os.path.join(sv.STATE_DIR, "heartbeat"))


class DamagedValues(unittest.TestCase):
    """Damage anywhere in state.json or cache.json is answered by a clean start, never by a repair of single fields, and
    nothing may stop the loop (#1885, reviews 2116 and 2117)."""

    def setUp(self):
        self.saved = (sv.collect, sv.evaluate, sv.news, sv.report_cycle_failure)
        sv.FAILED_IN_A_ROW[0], sv.LAST_FAILURE[0] = 0, None

    def tearDown(self):
        sv.collect, sv.evaluate, sv.news, sv.report_cycle_failure = self.saved

    def stub_snapshot(self, **kw):
        sv.collect = lambda cfg, now, cache: snap(**kw)

    def test_string_counter_with_the_git_host_unavailable(self):
        workdir({"state.json": json.dumps({"counters": {"gitea": "broken", "pipelines": -3, "env:dev": True}})})
        cfg, _ = sv.cycle(None)  # no token: the Git host is unavailable, so the gitea rule counts
        self.assertEqual(len(aside("state.json")), 1)
        self.assertIn("STATE-RESET state.json damaged value", read("events.log"))
        self.assertIn("state.json damaged, set aside", read("owed.txt"))
        self.assertTrue(beat())
        self.assertEqual(json.loads(read("state.json"))["counters"], {"gitea": 1, "pipelines": 0})
        os.remove(os.path.join(sv.STATE_DIR, "heartbeat"))
        sv.cycle(cfg)  # the next run reads the new file and works
        self.assertTrue(beat())
        self.assertEqual(json.loads(read("state.json"))["counters"]["gitea"], 2)
        self.assertEqual(len(aside("state.json")), 1)

    def test_detector_knows_each_kind_of_value(self):
        good = {"first_seen": at(0), "last_emitted": at(0), "level": 1, "wakes": 0}
        msg = {"key": "k", "text": "t", "attempts": 0, "next": at(0), "state": "pending"}
        self.assertFalse(sv.state_damaged({"items": {"a": good}, "outbox": [msg], "counters": {"x": 1}, "problems": ["p"],
                                           "seen": {"comments": [1], "settled": ["a"], "pulls": [], "merged": []}}))
        for bad in ({"items": {"a": dict(good, level="x")}}, {"items": {"a": dict(good, wakes=-1)}},
                    {"items": {"a": dict(good, first_seen="soon")}}, {"outbox": [dict(msg, attempts="many")]},
                    {"outbox": [dict(msg, attempts=-1)]}, {"outbox": [dict(msg, next="never")]}, {"problems": [3]},
                    {"seen": {"comments": [{"x": 1}], "settled": [], "pulls": [], "merged": []}}, {"counters": {"a": 1.5}}):
            with self.subTest(bad=bad):
                self.assertTrue(sv.state_damaged(bad))

    def test_pending_message_is_delivered_after_the_fresh_start(self):
        """Review 2117: a pending message with attempts=-1 and its item at level 3 must not lose the alert."""
        first = sv.iso(datetime.now(timezone.utc) - timedelta(minutes=40))
        item = {"first_seen": first, "last_emitted": first, "level": 3, "wakes": 0}
        msg = {"key": "handoff:7:1", "text": "owed for 40 min", "attempts": -1, "next": first, "state": "pending"}
        workdir({"state.json": json.dumps({"items": {"handoff:7:1": item}, "outbox": [msg]})})
        line = dict(comment(1, "dev-bot", "Ready for review: PR #7"), at=first)
        self.stub_snapshot(comments=[line])
        sent = []
        sv.run_once(dict(CFG, probes={}, session_transcripts=""), None, lambda text: sent.append(text) or (True, "sent"))
        self.assertEqual(len(sent), 1)
        self.assertIn("handoff:7:1", sent[0])
        self.assertEqual(json.loads(read("state.json"))["outbox"], [])
        self.assertEqual(len(aside("state.json")), 1)

    def test_cached_closed_pull_without_merged(self):
        """Review 2117: news() raised KeyError('merged') every run. The cache is set aside and the run goes on."""
        closed = {"number": 7, "state": "closed", "head_sha": "b" * 40, "head_ref": "feature/7-x", "base": "develop", "author": "a",
                  "labels": [], "merged_at": None, "title": "t", "reviews": [], "contexts": []}
        workdir({"cache.json": json.dumps({"closed_pulls": {"7": {"updated_at": at(0), "item": closed}}})})
        sv.collect = lambda cfg, now, cache: snap(pulls=[h["item"] for h in cache.get("closed_pulls", {}).values()])
        sv.cycle(None)
        self.assertTrue(beat())
        self.assertEqual(len(aside("cache.json")), 1)
        self.assertIn("STATE-RESET cache.json damaged value", read("events.log"))
        self.assertTrue(sv.cache_damaged({"closed_pulls": {"7": {"updated_at": at(0), "item": closed}}}))
        self.assertTrue(sv.cache_damaged({"comments": [dict(comment(1, "u", "f"), id="1")]}))
        self.assertFalse(sv.cache_damaged({"comments": [comment(1, "u", "f")], "comments_at": at(0)}))

    def test_failure_report_survives_invalid_utf8(self):
        """Review 2117: an owed.txt with invalid UTF-8 made the reporter raise and ended the loop."""
        workdir()
        cfg, _ = sv.cycle(None)
        with open(os.path.join(sv.STATE_DIR, "owed.txt"), "wb") as fh:
            fh.write(b"line \xff\xfe broken\n")
        sv.evaluate = lambda *a, **k: (_ for _ in ()).throw(TypeError("boom"))
        self.assertEqual(sv.cycle(cfg)[0], cfg)
        self.assertIn("LAST RUN FAILED", read("owed.txt").splitlines()[0])
        sv.evaluate = self.saved[1]
        os.remove(os.path.join(sv.STATE_DIR, "heartbeat"))
        sv.cycle(cfg)
        self.assertTrue(beat())
        self.assertNotIn("LAST RUN FAILED", read("owed.txt"))

    def test_a_failing_reporter_does_not_end_the_loop(self):
        workdir()
        cfg, _ = sv.cycle(None)
        sv.evaluate = lambda *a, **k: (_ for _ in ()).throw(TypeError("boom"))
        sv.report_cycle_failure = lambda exc: (_ for _ in ()).throw(RuntimeError("reporter"))
        self.assertEqual(sv.cycle(cfg)[0], cfg)  # no exception leaves the cycle
        sv.evaluate, sv.report_cycle_failure = self.saved[1], self.saved[3]
        os.remove(os.path.join(sv.STATE_DIR, "heartbeat"))
        sv.cycle(cfg)
        self.assertTrue(beat())

    def test_two_failed_runs_in_a_row_start_clean_on_the_third(self):
        """A damage the detector does not know (injected: an extra key that news() chokes on)."""
        workdir({"state.json": json.dumps({"poison": 1}), "cache.json": json.dumps({"comments": []})})
        real = sv.news

        def news(cfg, snapshot, state):
            if "poison" in state:
                raise KeyError("poison")
            return real(cfg, snapshot, state)

        sv.news = news
        cfg, _ = sv.cycle(None)
        self.assertFalse(beat())
        self.assertEqual(aside("state.json"), [])  # one failure alone changes nothing
        sv.cycle(cfg)
        self.assertFalse(beat())
        self.assertEqual((len(aside("state.json")), len(aside("cache.json"))), (1, 1))
        self.assertIn("STATE-RESET state.json two failed runs in a row", read("events.log"))
        sv.cycle(cfg)  # the third run starts clean
        self.assertTrue(beat())
        self.assertNotIn("LAST RUN FAILED", read("owed.txt"))
        self.assertIn("set aside", read("owed.txt"))

    def test_pending_alert_survives_a_reset_during_an_outage(self):
        """Review 2118: a string counter, one valid pending alert, the Git host down: the alert still goes out."""
        msg = {"key": "handoff:7:1", "text": "owed for 40 min", "attempts": 0, "next": at(-60), "state": "pending"}
        workdir({"state.json": json.dumps({"counters": {"gitea": "broken"}, "outbox": [msg, dict(msg, key="b", attempts=-1)]})})

        def down(cfg, now, cache):
            raise OSError("connection refused")

        sv.collect = down
        sent = []
        sv.run_once(dict(CFG, probes={}, session_transcripts=""), None, lambda text: sent.append(text) or (True, "sent"))
        self.assertEqual(len(sent), 1)
        self.assertIn("handoff:7:1", sent[0])
        self.assertEqual(json.loads(read("state.json"))["outbox"], [])
        self.assertIn("damaged message dropped: b", read("events.log"))
        self.assertEqual(len(aside("state.json")), 1)

    def test_pending_alert_survives_the_two_failures_reset(self):
        msg = {"key": "handoff:7:1", "text": "t", "attempts": 0, "next": at(0), "state": "pending"}
        workdir({"state.json": json.dumps({"poison": 1, "outbox": [msg]})})
        real = sv.news
        sv.news = lambda cfg, snapshot, state: (_ for _ in ()).throw(KeyError("x")) if "poison" in state else real(cfg, snapshot, state)
        cfg, _ = sv.cycle(None)
        sv.cycle(cfg)
        fresh = json.loads(read("state.json"))
        self.assertEqual([m["key"] for m in fresh["outbox"]], ["handoff:7:1"])
        self.assertNotIn("poison", fresh)

    def alert_survives_failing_cycles(self, failing):
        """Review 2119: reset (damaged counter, one valid pending alert), collect() raises ValueError, then a healthy run."""
        msg = {"key": "handoff:7:1", "text": "owed for 40 min", "attempts": 0, "next": at(-60), "state": "pending"}
        workdir({"state.json": json.dumps({"counters": {"gitea": "broken"}, "outbox": [msg]})})

        def broken(cfg, now, cache):
            raise ValueError("not an outage")

        sv.collect = broken
        sent = []

        def sender(text):
            sent.append(text)
            return True, "sent"

        cfg = None
        for _ in range(failing):
            cfg, _ = sv.cycle(cfg, sender)
            self.assertFalse(beat())
            self.assertEqual([m["key"] for m in json.loads(read("state.json"))["outbox"]], ["handoff:7:1"])  # on disk already
        self.assertEqual(sent, [])
        self.stub_snapshot()
        sv.cycle(cfg, sender)
        self.assertEqual(len(sent), 1)
        self.assertIn("handoff:7:1", sent[0])
        self.assertEqual(json.loads(read("state.json"))["outbox"], [])
        sv.cycle(cfg, sender)
        self.assertEqual(len(sent), 1)  # delivered once

    def test_pending_alert_survives_a_reset_followed_by_a_failed_run(self):
        self.alert_survives_failing_cycles(1)

    def test_pending_alert_survives_a_reset_and_the_two_failures_reset(self):
        self.alert_survives_failing_cycles(2)
        self.assertEqual(len(aside("state.json")), 2)

    def test_a_lone_surrogate_in_a_second_alert_loses_nothing(self):
        """Review 2120: _save raised UnicodeEncodeError after the damaged file had been renamed away."""
        msg = {"key": "handoff:7:1", "text": "owed for 40 min", "attempts": 0, "next": at(-60), "state": "pending"}
        workdir({"state.json": json.dumps({"counters": {"gitea": "broken"}, "outbox": [msg, dict(msg, key="handoff:8:2", text="x\ud800")]})})
        self.stub_snapshot()
        sent = []
        cfg, _ = sv.cycle(None, lambda text: sent.append(text) or (True, "sent"))
        self.assertTrue(beat())
        self.assertEqual(len(sent), 1)
        self.assertIn("handoff:7:1", sent[0])
        self.assertEqual(json.loads(read("state.json"))["outbox"], [])

    def test_a_failed_save_during_the_reset_keeps_the_live_file_and_its_alert(self):
        """The old file stays the live file until the replacement is durable (a full disk is the realistic case)."""
        msg = {"key": "handoff:7:1", "text": "owed for 40 min", "attempts": 0, "next": at(-60), "state": "pending"}
        workdir({"state.json": json.dumps({"counters": {"gitea": "broken"}, "outbox": [msg]})})
        self.stub_snapshot()
        sent = []

        def sender(text):
            sent.append(text)
            return True, "sent"

        real_save = sv._save

        def failing(name, data):
            raise OSError(28, "No space left on device")

        sv._save = failing
        try:
            cfg, _ = sv.cycle(None, sender)
        finally:
            sv._save = real_save
        self.assertFalse(beat())
        self.assertIn("handoff:7:1", read("state.json"))  # still the live file, outbox included
        self.assertEqual(sent, [])
        sv.cycle(cfg, sender)
        self.assertTrue(beat())
        self.assertEqual(len(sent), 1)
        self.assertEqual(json.loads(read("state.json"))["outbox"], [])
        sv.cycle(cfg, sender)
        self.assertEqual(len(sent), 1)

    def test_cache_keys_that_collect_converts_are_numeric(self):
        pull = {"number": 7, "state": "closed", "head_sha": "b" * 40, "head_ref": "r", "base": "develop", "author": "a", "labels": [],
                "merged": False, "merged_at": None, "title": "t", "reviews": [], "contexts": []}
        self.assertFalse(sv.cache_damaged({"closed_pulls": {"7": {"updated_at": at(0), "item": pull}}}))
        self.assertTrue(sv.cache_damaged({"closed_pulls": {"bad-key": {"updated_at": at(0), "item": pull}}}))
        self.assertTrue(sv.cache_damaged({"closed_issues": {"x": {"closed_at": None}}}))

    def test_an_unknown_damage_inside_collect_is_a_failed_run_not_an_outage(self):
        """Review 2118: any exception of collect() that is not the client's error type must not look like an outage."""
        workdir({"cache.json": json.dumps({"poison": 1})})

        def collect(cfg, now, cache):
            if "poison" in cache:
                raise ValueError("invalid literal for int()")
            return snap()

        sv.collect = collect
        cfg, _ = sv.cycle(None)
        self.assertFalse(beat())
        self.assertIn("CYCLE-FAILED ValueError", read("events.log"))
        sv.cycle(cfg)
        self.assertFalse(beat())
        self.assertEqual(len(aside("cache.json")), 1)
        sv.cycle(cfg)  # the third run starts clean
        self.assertTrue(beat())

    def test_two_invalid_status_reads_preserve_active_state_and_cache(self):
        self.check_rejected_status_reads(None)

    def test_bad_second_page_timestamps_preserve_active_state_and_cache(self):
        for stamp in ("not-a-date", "2026-11-28T10:00:00", "", "0001-01-01T00:00:00+01:00"):
            with self.subTest(stamp=stamp):
                self.check_rejected_status_reads(stamp)

    def test_lone_surrogate_in_red_context_preserves_active_state_and_cache(self):
        for context in ("job\ud800", "job\udfff"):
            with self.subTest(context=context):
                self.check_rejected_status_reads(T0, context)

    def check_rejected_status_reads(self, stamp, context="last"):
        seen = {"comments": [42], "settled": [], "pulls": [7], "merged": []}
        item = {"first_seen": T0, "last_emitted": T0, "level": 3, "wakes": 1}
        cache = {"comments_at": T0, "comments": []}
        workdir({"state.json": json.dumps({"seen": seen, "items": {"red:7:b": item}}),
                 "cache.json": json.dumps(cache)})
        env = {"SUPERVISOR_GITEA_TOKEN": "fixture", "GITEA_URL": "https://example.invalid",
               "GITEA_OWNER": "org", "GITEA_REPO": "repo"}

        def answer(request, timeout):
            path = request.full_url
            if stamp is not None and "pulls?state=open" in path:
                return io.BytesIO(b'[{"number":7,"state":"open","head":{"sha":"b","ref":"feature"},'
                                  b'"base":{"ref":"develop"},"user":{"login":"dev"},"labels":[],"title":"test"}]')
            if "/commits/b/" in path:
                if path.endswith("page=3"):
                    return io.BytesIO(b'{"sha":"b","statuses":null,"total_count":0,"state":"pending"}')
                rows = [{"context": str(i), "status": "success"} for i in range(50)]
                if path.endswith("page=2"):
                    rows = [{"context": context, "status": "failure", "updated_at": stamp}]
                return io.BytesIO(json.dumps({"statuses": rows}).encode())
            if "/branches/" in path:
                return io.BytesIO(b'{"commit":{"id":"a"}}')
            if "/commits/" in path:
                if stamp is not None:
                    return io.BytesIO(b'{"sha":"a","statuses":null,"total_count":0,"state":"pending"}')
                return io.BytesIO(b'{"statuses":[]}')
            return io.BytesIO(b'{}' if "/actions/" in path else b'[]')

        with patch.dict(os.environ, env), patch("urllib.request.urlopen", side_effect=answer):
            for _ in range(2):
                sv.cycle(None, lambda text: (True, "sent"))
        self.assertEqual(aside("state.json") + aside("cache.json"), [])
        state = json.loads(read("state.json"))
        self.assertEqual(state["counters"]["gitea"], 2)
        self.assertEqual(state["seen"], seen)
        self.assertEqual(state["items"]["red:7:b"]["first_seen"], T0)
        self.assertEqual(json.loads(read("cache.json")), cache)
        self.assertIn("git host: UNREACHABLE", read("owed.txt"))
        self.assertTrue(beat())

    def test_a_real_outage_counts_as_outage_and_resets_nothing(self):
        workdir()
        for exc in (urllib.error.URLError("refused"), urllib.error.HTTPError("u", 502, "bad", None, None), TimeoutError("t"),
                    http.client.BadStatusLine("x"), json.JSONDecodeError("not json", "", 0)):
            with self.subTest(exc=type(exc).__name__):
                def down(cfg, now, cache, exc=exc):
                    raise exc

                sv.collect = down
                os.path.exists(os.path.join(sv.STATE_DIR, "heartbeat")) and os.remove(os.path.join(sv.STATE_DIR, "heartbeat"))
                sv.cycle(sv.load_config())
                self.assertTrue(beat())
                self.assertEqual(sv.FAILED_IN_A_ROW[0], 0)
                self.assertNotIn("CYCLE-FAILED", read("events.log") if os.path.exists(os.path.join(sv.STATE_DIR, "events.log")) else "")
                self.assertIn("git host: UNREACHABLE", read("owed.txt"))
        self.assertEqual([f for f in os.listdir(sv.STATE_DIR) if ".damaged-" in f], [])

    def test_state_files_are_written_atomically(self):
        workdir()
        sv._save("state.json", {"a": 1})
        self.assertEqual(sorted(f for f in os.listdir(sv.STATE_DIR) if f.startswith("state.json")), ["state.json"])  # no temporary file left

    def test_a_clean_state_is_never_reset(self):
        workdir()
        self.stub_snapshot(comments=[comment(1, "dev-bot", "Ready for review: PR #7")], po={"last_activity": None, "waker_alive": False})
        cfg = dict(CFG, probes={}, session_transcripts="")
        for _ in range(6):
            sv.run_once(cfg, None, lambda text: (True, "sent"))
        self.assertEqual(os.listdir(sv.STATE_DIR).count("state.json"), 1)
        self.assertEqual([f for f in os.listdir(sv.STATE_DIR) if ".damaged-" in f], [])
        self.assertNotIn("STATE-RESET", read("events.log"))


class Notifier(unittest.TestCase):
    def test_signature_vector(self):
        # openssl: printf '%s' abcdef0123Hello | openssl dgst -sha256 -hmac s3cret
        self.assertEqual(notify.signature("s3cret", "abcdef0123", "Hello"),
                         "65c1aeb8ed56ff526958aeb73e8b90cbde00dcef7777c6cd7c48cce09ed2c8c5")

    def test_dry_run_sends_nothing(self):
        ok, line = notify.send_from_env("hi", {"SUPERVISOR_NOTIFY_DRY": "1"})
        self.assertTrue(ok and line.startswith("dry run"))

    def test_refuses_plain_http_and_bad_room(self):
        for url, room in (("http://x.invalid", "abcd1234"), ("https://x.invalid", "../x")):
            env = {"SUPERVISOR_NOTIFY_DRY": "0", "SUPERVISOR_TALK_URL": url, "SUPERVISOR_TALK_ROOM": room}
            self.assertEqual(notify.send_from_env("hi", env), (False, "FAILED (ValueError)"))


if __name__ == "__main__":
    unittest.main(verbosity=1)
