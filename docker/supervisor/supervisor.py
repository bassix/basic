#!/usr/bin/env python3
"""Supervisor of the development cycle (Gitea issue #1885).

A deterministic watcher outside the steering session: no AI, fixed rules, Python standard library only. It reads the
observable state (the Git host, the environments, the session's last activity), decides what is owed and since when,
and writes status.json, owed.txt and events.log into the state directory. It writes nothing to the Git host and
nothing to the repository, and it never prints a secret. Step 3 of the escalation goes to a messenger (notify.py).

  supervisor.py --loop                        the container's command: one run every `interval_seconds`
  supervisor.py --once                        one live run
  supervisor.py --health                      exit 0 when the last run is recent (the container's health check)
  supervisor.py --replay SNAP --now T         evaluate a stored snapshot at time T (ISO), print the result, change nothing

Environment (compose file, .env.dist): SUPERVISOR_CONFIG (default /data/config.json), SUPERVISOR_DATA (default /data:
holds.json and state/), SUPERVISOR_GITEA_TOKEN (read access only), GITEA_URL, GITEA_OWNER, GITEA_REPO.
"""
import glob
import http.client
import json
import os
import re
import shutil
import ssl
import sys
import time
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone

import notify

DONE = ("success", "failure", "cancelled", "skipped", "error")
DATA_DIR = os.environ.get("SUPERVISOR_DATA", "/data")
STATE_DIR = os.path.join(DATA_DIR, "state")
CONFIG_PATH = os.environ.get("SUPERVISOR_CONFIG", os.path.join(DATA_DIR, "config.json"))
HOLDS_PATH = os.path.join(DATA_DIR, "holds.json")


def parse(ts):
    """ISO time of the Git host or of this script to an aware datetime."""
    if not ts:
        return None
    return datetime.fromisoformat(ts.replace("Z", "+00:00"))


def iso(dt):
    return dt.astimezone(timezone.utc).isoformat(timespec="seconds")


def minutes(a, b):
    return (a - b).total_seconds() / 60.0


PROBLEMS = []  # unreadable or repaired input files of this run, shown in owed.txt and logged once
LIMIT_KEYS = ("handoff_minutes", "merge_minutes", "red_minutes", "max_pipelines", "gitea_seconds", "env_failures",
              "waker_minutes", "waker_beat_seconds", "remind_minutes", "wake_minutes", "wake_attempts", "notify_minutes",
              "notify_attempts", "notify_backoff_minutes")


def load_config(path=None):
    """Reads and validates the configuration; raises ValueError (also for malformed JSON) when it cannot be used."""
    with open(path or CONFIG_PATH) as fh:
        cfg = json.load(fh)
    num = (int, float)
    ok = isinstance(cfg, dict) and all(isinstance(cfg.get(k), str) and cfg[k] for k in ("po_login", "develop_branch", "notify_message"))
    ok = ok and all(isinstance(cfg.get(k), num) and cfg[k] > 0 for k in ("window_hours", "interval_seconds"))
    ok = ok and all(isinstance(cfg.get(k), list) and all(isinstance(m, str) for m in cfg[k])
                    for k in ("handoff_markers", "markers_answered_by_merge"))
    ok = ok and isinstance(cfg.get("probes"), dict) and all(isinstance(v, str) for v in cfg["probes"].values())
    ok = ok and isinstance(cfg.get("limits"), dict) and all(isinstance(cfg["limits"].get(k), num) for k in LIMIT_KEYS)
    if not ok:
        raise ValueError("configuration is incomplete or has wrong types")
    return cfg


# ---------------------------------------------------------------------------------------------------------- collect


class GitHostUnavailable(OSError):
    """The Git host cannot be read or returned unusable commit statuses."""


# What the client raises when the Git host did not answer: network, TLS, timeout and HTTP errors (URLError, HTTPError,
# ConnectionError, TimeoutError and ssl.SSLError are all OSError), a broken HTTP exchange and an answer that is not JSON.
# Every other exception of collect() is a defect or damaged data: a failed run, never an outage.
UNAVAILABLE = (OSError, http.client.HTTPException, json.JSONDecodeError)


class Api:
    """Read-only calls to the Git host; the token comes from the environment and never leaves this object."""

    def __init__(self, base, token):
        self.base, self.token, self.calls = base.rstrip("/"), token, 0

    def get(self, path, *, max_bytes=None):
        self.calls += 1
        req = urllib.request.Request(self.base + "/api/v1" + path, headers={"Authorization": "token " + self.token})
        with urllib.request.urlopen(req, timeout=25) as res:
            if max_bytes is None:
                return json.load(res)
            body = res.read(max_bytes + 1)
            if len(body) > max_bytes:
                raise GitHostUnavailable("Commit status response too large")
            try:
                return json.loads(body)
            except (ValueError, RecursionError) as exc:
                raise GitHostUnavailable("Invalid commit status JSON") from exc


def probe(url, verify_tls):
    ctx = ssl.create_default_context()
    if not verify_tls:  # an environment behind a local certificate authority
        ctx.check_hostname = False
        ctx.verify_mode = ssl.CERT_NONE
    try:
        with urllib.request.urlopen(urllib.request.Request(url), timeout=12, context=ctx) as res:
            body = res.read(400).decode("utf-8", "replace")
            ok = res.status == 200 and ('"status"' not in body or '"status":"ok"' in body.replace(" ", ""))
            return {"code": res.status, "ok": ok}
    except Exception as exc:  # a refused connection, a timeout or a 5xx answer
        return {"code": getattr(exc, "code", 0) or 0, "ok": False, "error": str(getattr(exc, "reason", exc))[:80]}


def probes(cfg):
    return {name: probe(url, cfg.get("probes_verify_tls", True)) for name, url in cfg.get("probes", {}).items()}


def _reviews(api, repo, number):
    out = []
    for r in api.get("/repos/%s/pulls/%d/reviews" % (repo, number)):
        out.append({"user": r["user"]["login"], "state": r["state"], "commit_id": r.get("commit_id") or "",
                    "stale": bool(r.get("stale")), "dismissed": bool(r.get("dismissed")), "at": r.get("submitted_at")})
    return out


def _status_page(api, repo, sha, page):
    data = api.get("/repos/%s/commits/%s/status?limit=50&page=%d" % (repo, sha, page),
                   max_bytes=2 * 1024 * 1024)
    if not isinstance(data, dict) or "statuses" not in data:
        raise GitHostUnavailable("Missing commit statuses")
    rows = data["statuses"]
    if (rows is None and data.get("sha") == sha and data.get("state") == "pending"
            and type(data.get("total_count")) is int and data["total_count"] == 0):
        return None
    if not isinstance(rows, list) or not 1 <= len(rows) <= 50:
        raise GitHostUnavailable("Invalid commit status page")
    latest = {}
    for row in rows:
        if not isinstance(row, dict):
            raise GitHostUnavailable("Invalid commit status")
        name, ident = row.get("context"), row.get("id") or 0
        status = row.get("status")
        if status is None or status is False:
            status = row.get("state")
        at = row.get("updated_at")
        # JSON can decode a lone surrogate that the UTF-8 alert in owed.txt cannot represent.
        if (not isinstance(name, str) or len(name) > 256 or re.search(r"[\ud800-\udfff]", name)
                or not isinstance(status, str) or len(status) > 64
                or type(ident) is not int or abs(ident) > 2**63 - 1
                or (at is not None and (not isinstance(at, str) or len(at) > 64 or not _time_ok(at, for_alert=True)))):
            raise GitHostUnavailable("Invalid commit status")
        if name not in latest or ident >= latest[name][0]:
            latest[name] = (ident, {"context": name, "status": status, "at": at})
    return latest


def _contexts(api, repo, sha):
    """New statuses move to the front, even when no context crosses a page boundary."""
    for _ in range(3):
        seen = {}
        for page in range(1, 21):
            latest = _status_page(api, repo, sha, page)
            if latest is None:
                if page == 1 or _status_page(api, repo, sha, 1) == first:
                    return list(seen.values())
                break
            if page == 1:
                first = latest
            if seen.keys() & latest.keys():
                break
            seen.update({name: item for name, (_, item) in latest.items()})
        else:
            raise GitHostUnavailable("Commit status exceeds 20 pages")
    raise GitHostUnavailable("Commit status changed in three readings")


def _status(states):
    if "failure" in states or "error" in states:
        return "failure"
    if not states or "pending" in states:
        return "pending"
    return "success" if all(s in ("success", "skipped") for s in states) else "warning"


def collect(cfg, now, cache):
    """One snapshot of everything the rules look at. Raises when the Git host does not answer."""
    token = os.environ.get("SUPERVISOR_GITEA_TOKEN", "")
    if not token:
        raise GitHostUnavailable("SUPERVISOR_GITEA_TOKEN is empty")
    api = Api(os.environ["GITEA_URL"], token)
    repo = "%s/%s" % (os.environ["GITEA_OWNER"], os.environ["GITEA_REPO"])
    window = cfg["window_hours"]
    snap = {"taken": iso(now)}
    started = time.time()
    api.get("/version")
    snap["gitea"] = {"ok": True, "latency": round(time.time() - started, 3)}
    since = urllib.parse.quote(iso(now - timedelta(hours=window)))

    pulls = []
    listed = api.get("/repos/%s/pulls?state=open&limit=50" % repo)
    for page in range(1, 5):  # closed pull requests of the window, newest first
        batch = api.get("/repos/%s/pulls?state=closed&sort=recentupdate&limit=50&page=%d" % (repo, page))
        recent = [p for p in batch if minutes(now, parse(p["updated_at"])) < window * 60]
        listed += recent
        if len(recent) < len(batch) or len(batch) < 50:
            break
    known = cache.setdefault("closed_pulls", {})
    for p in listed:
        hit = known.get(str(p["number"]))
        if p["state"] == "closed" and hit and hit["updated_at"] == p["updated_at"]:
            pulls.append(hit["item"])
            continue
        item = {"number": p["number"], "state": p["state"], "head_sha": p["head"]["sha"],
                "head_ref": p["head"]["label"] if p["head"]["ref"].startswith("refs/") else p["head"]["ref"],
                "base": p["base"]["ref"], "author": p["user"]["login"], "labels": [x["name"] for x in p["labels"]],
                "merged": bool(p.get("merged")), "merged_at": p.get("merged_at"), "title": p["title"],
                "reviews": _reviews(api, repo, p["number"]), "contexts": []}
        if p["state"] == "open":
            item["contexts"] = _contexts(api, repo, item["head_sha"])
        if p["state"] == "closed":
            known[str(p["number"])] = {"updated_at": p["updated_at"], "item": item}
        pulls.append(item)
    for number in [n for n in known if int(n) not in {p["number"] for p in listed}]:
        del known[number]
    snap["pulls"] = pulls

    kept = {c["id"]: c for c in cache.get("comments", []) if minutes(now, parse(c["at"])) < window * 60}
    if cache.get("comments_at"):
        since = urllib.parse.quote(iso(parse(cache["comments_at"]) - timedelta(minutes=10)))
    comments = []
    for page in range(1, 11):
        batch = api.get("/repos/%s/issues/comments?since=%s&limit=50&page=%d" % (repo, since, page))
        for c in batch:
            url = c.get("issue_url") or c.get("pull_request_url") or ""
            first = next((ln.strip() for ln in (c.get("body") or "").splitlines() if ln.strip()), "")
            comments.append({"id": c["id"], "issue": int(url.rstrip("/").split("/")[-1] or 0),
                             "user": c["user"]["login"], "at": c["created_at"], "first": first[:200],
                             "text": " ".join((c.get("body") or "").split())[:400]})
        if len(batch) < 50:
            break
    kept.update({c["id"]: c for c in comments})
    comments = sorted(kept.values(), key=lambda c: c["id"])
    cache["comments"], cache["comments_at"] = comments, iso(now)
    snap["comments"] = comments

    marked = sorted({c["issue"] for c in comments if marker(cfg, c)})
    snap["issues"] = {}
    closed = cache.setdefault("closed_issues", {})  # a closed issue is read once; a reopened one shows by new activity
    for n in marked:
        if str(n) not in closed:
            issue = api.get("/repos/%s/issues/%d" % (repo, n))
            if issue["state"] != "closed":
                snap["issues"][str(n)] = {"state": issue["state"], "closed_at": None}
                continue
            closed[str(n)] = {"state": "closed", "closed_at": issue.get("closed_at")}
        snap["issues"][str(n)] = closed[str(n)]

    runs = api.get("/repos/%s/actions/tasks?limit=50" % repo).get("workflow_runs") or []
    snap["active_runs"] = [{"head_sha": r["head_sha"], "branch": r["head_branch"], "event": r["event"], "name": r["name"],
                            "workflow": r.get("workflow_id", "")}
                           for r in runs if r["status"] not in DONE]

    branch = api.get("/repos/%s/branches/%s" % (repo, cfg["develop_branch"]))
    dev_sha = branch["commit"]["id"]
    dev_status = _contexts(api, repo, dev_sha)
    snap["develop"] = {"sha": dev_sha, "failed": sorted(s["context"] for s in dev_status
                                                        if s["status"] in ("failure", "error"))}
    snap["api_calls"] = api.calls
    _save("cache.json", cache)
    return snap


def last_message(path):
    """Time of the session's own last message: the last assistant entry of the main conversation in its transcript.
    Other writers touch the file too, so its change time is not the session's activity."""
    size = os.path.getsize(path)
    with open(path, "rb") as fh:
        fh.seek(max(0, size - 6000000))
        lines = fh.read().split(b"\n")
    for raw in reversed(lines):
        if b'"type":"assistant"' not in raw or b'"isSidechain":true' in raw:
            continue
        try:
            entry = json.loads(raw)
        except ValueError:
            continue
        if entry.get("type") == "assistant" and entry.get("timestamp"):
            return parse(entry["timestamp"])
    return datetime.fromtimestamp(os.path.getmtime(path), timezone.utc)


def session_state(cfg, now):
    """The session's last activity (read-only transcript mount; none mounted means unknown) and whether the host's waker
    wrote its heartbeat file recently (bin/supervisor-wait-event.sh)."""
    files = glob.glob(cfg.get("session_transcripts", "")) if cfg.get("session_transcripts") else []
    last = last_message(max(files, key=os.path.getmtime)) if files else None
    beat = os.path.join(STATE_DIR, "waker.alive")
    alive = os.path.exists(beat) and time.time() - os.path.getmtime(beat) < cfg["limits"]["waker_beat_seconds"]
    return {"last_activity": iso(last) if last else None, "waker_alive": alive}


# --------------------------------------------------------------------------------------------------------- evaluate


def marker(cfg, comment):
    if comment["user"] == cfg["po_login"]:
        return None
    for m in cfg["handoff_markers"]:
        if comment["first"].lstrip("*_ ").startswith(m):
            return m
    return None


def linked(pulls, issue, line=""):
    """Pull requests that belong to a hand-off: the pull request itself, a branch named <kind>/<issue>-..., and the
    pull requests the line names (`PR #n`, `/pulls/n`)."""
    pattern = re.compile(r"(^|/)%d-" % issue)
    named = {int(n) for n in re.findall(r"(?:PR #|pulls/)(\d+)", line)}
    return [p for p in pulls if p["number"] == issue or p["number"] in named or pattern.search(p["head_ref"])]


def evaluate(cfg, snap, now, counters, holds):
    """The rules. Returns the owed items; everything dated after `now` is ignored, so a snapshot can be replayed."""
    owed = []
    lim = cfg["limits"]
    po = cfg["po_login"]
    pulls = snap.get("pulls", [])
    comments = [c for c in snap.get("comments", []) if parse(c["at"]) <= now]

    def add(key, text, since):
        held = next((h for h in holds if key.startswith(h["key"]) and parse(h["until"]) > now), None)
        owed.append({"key": key, "text": text, "since": iso(since), "held": held["reason"] if held else None,
                     "held_until": held["until"] if held else None})

    # R1: a developer's hand-off line without an answer of the Product Owner.
    latest = {}
    for c in comments:
        if marker(cfg, c) and (c["issue"] not in latest or parse(c["at"]) > parse(latest[c["issue"]]["at"])):
            latest[c["issue"]] = c
    for issue, c in sorted(latest.items()):
        at = parse(c["at"])
        closed = parse((snap.get("issues", {}).get(str(issue)) or {}).get("closed_at"))
        if closed and at < closed <= now:  # closing the issue after the line answers it; a line on a closed issue counts
            continue
        text = c.get("text") or c["first"]
        related = linked(pulls, issue, text)
        numbers = {issue} | {p["number"] for p in related}
        answered = any(x["user"] == po and x["issue"] in numbers and parse(x["at"]) > at for x in comments)
        for p in related:
            answered = answered or any(r["user"] == po and r["at"] and at < parse(r["at"]) <= now for r in p["reviews"])
            merged_at = parse(p.get("merged_at"))
            named = ("PR #%d" % p["number"]) in text or ("pulls/%d" % p["number"]) in text
            # A merge after the line answers it; a line about a pull request that is merged already owes nothing.
            if marker(cfg, c) in cfg["markers_answered_by_merge"] and merged_at and merged_at <= now and (at < merged_at or named):
                answered = True
        if not answered and minutes(now, at) >= lim["handoff_minutes"]:
            add("handoff:%d:%d" % (issue, c["id"]), "#%d: \"%s\" by %s has no answer of the Product Owner"
                % (issue, text[:90], c["user"]), at)

    for p in pulls:
        if p["state"] != "open":
            continue
        states = [x["status"] for x in p["contexts"]]
        stamps = [parse(x["at"]) for x in p["contexts"] if x["at"]]
        settled = max(stamps) if stamps else None
        approvals = [r for r in p["reviews"] if r["state"] == "APPROVED" and r["user"] != p["author"]
                     and r["commit_id"] == p["head_sha"] and not r["dismissed"] and not r["stale"]
                     and r["at"] and parse(r["at"]) <= now]
        # R2: approved on its head and green, not merged.
        if approvals and settled and _status(states) == "success":
            since = max([settled] + [parse(r["at"]) for r in approvals])
            if minutes(now, since) >= lim["merge_minutes"]:
                add("merge:%d:%s" % (p["number"], p["head_sha"][:9]),
                    "pull request #%d is approved on its head and green, not merged" % p["number"], since)
        # R3: a red pipeline nobody reacted to (no job pending means no rerun is under way).
        red = sorted(x["context"] for x in p["contexts"] if x["status"] in ("failure", "error"))
        if red and "pending" not in states and settled and minutes(now, settled) >= lim["red_minutes"]:
            add("red:%d:%s" % (p["number"], p["head_sha"][:9]), "pull request #%d is red in %d job(s): %s"
                % (p["number"], len(red), "; ".join(red)[:140]), settled)

    def repeated(name, bad, threshold):
        counters[name] = counters.get(name, 0) + 1 if bad else 0
        return counters[name] >= threshold

    # R4: more pipelines at a time than allowed. A deploy workflow is one job with one checkout and does not count.
    heavy = [r for r in snap.get("active_runs", []) if r.get("workflow", "") not in cfg.get("deploy_workflows", [])]
    heads = sorted({r["branch"] for r in heavy})
    if repeated("pipelines", len({r["head_sha"] for r in heavy}) > lim["max_pipelines"], 2):
        add("pipelines", "more than %d pipeline(s) running: %s" % (lim["max_pipelines"], ", ".join(heads)[:160]), now)
    # R5: the Git host answers slowly or not at all.
    gitea = snap.get("gitea", {})
    if repeated("gitea", not gitea.get("ok") or gitea.get("latency", 0) > lim["gitea_seconds"], 2):
        add("gitea", "the Git host is slow or unreachable (%s)" % (gitea.get("error") or "%.1f s" % gitea.get("latency", 0)), now)
    # R6: an environment does not answer.
    for name, result in sorted(snap.get("env", {}).items()):
        if repeated("env:" + name, not result["ok"], lim["env_failures"]):
            add("env:" + name, "environment check '%s' fails (HTTP %s)" % (name, result["code"]), now)
    # R7: the last run on develop is red.
    dev = snap.get("develop") or {}
    if dev.get("failed"):
        add("develop:%s" % dev["sha"][:9], "develop is red in: %s" % "; ".join(dev["failed"])[:160], now)
    # R8: the session has no waker of its own running while it is idle.
    state = snap.get("po") or {}
    last = parse(state.get("last_activity"))
    if cfg.get("waker_required") and state and not state.get("waker_alive") and last and minutes(now, last) >= lim["waker_minutes"]:
        add("waker", "no in-session waker is running: events cannot reach the steering session", last)
    return owed


# ------------------------------------------------------------------------------------------------------------- run


def step(cfg, owed, state, now, po_last):
    """Compare with the last run: what is new, what is still owed, what cleared, what escalates. Returns event lines.
    The escalation clock runs from the moment the item became owed to the Product Owner (the hand-off line's own time,
    for the other rules the time the condition began; where a rule only knows `now`, the first run that saw it)."""
    lim = cfg["limits"]
    events = []
    items = state.setdefault("items", {})
    outbox = state.setdefault("outbox", [])
    current = {o["key"]: o for o in owed}
    for key in sorted(set(items) - set(current)):
        events.append("CLEARED %s after %d min" % (key, minutes(now, parse(items[key]["first_seen"]))))
        del items[key]
    outbox[:] = [m for m in outbox if m.get("kept") or m["key"] in items or m["key"] in current]  # a cleared item needs no message
    idle = minutes(now, po_last) if po_last else 10 ** 6
    for key, o in sorted(current.items()):
        if o["held"]:
            items.pop(key, None)
            continue
        entry = items.get(key)
        if entry is None:
            entry = items[key] = {"first_seen": iso(now), "last_emitted": iso(now), "level": 1, "wakes": 0}
            events.append("OWED %s | %s (since %s)" % (key, o["text"], o["since"][11:16]))
        elif minutes(now, parse(entry["last_emitted"])) >= lim["remind_minutes"]:
            entry["last_emitted"] = iso(now)
            events.append("STILL OWED %s | %s (since %s)" % (key, o["text"], o["since"][11:16]))
        seen = minutes(now, min(parse(o["since"]), parse(entry["first_seen"])))
        idle_text = min(idle, 99999)
        if seen >= lim["notify_minutes"] and idle >= lim["notify_minutes"] and entry["level"] < 3:
            entry["level"] = 3
            text = "owed for %d min, session idle for %d min" % (seen, idle_text)
            events.append("ESCALATE-STAKEHOLDER %s | %s" % (key, text))
            # delivery is separate (deliver): it stays pending until the messenger accepted it
            outbox.append({"key": key, "text": text, "attempts": 0, "next": iso(now), "state": "pending"})
        elif (seen >= lim["wake_minutes"] and idle >= lim["wake_minutes"] and entry["wakes"] < lim["wake_attempts"]
              and minutes(now, parse(entry.get("last_wake") or "2000-01-01T00:00:00+00:00")) >= lim["wake_minutes"]):
            entry["level"] = max(entry["level"], 2)
            entry["wakes"] += 1
            entry["last_wake"] = iso(now)
            events.append("ESCALATE-WAKE %s | owed for %d min, session idle for %d min (attempt %d)"
                          % (key, seen, idle_text, entry["wakes"]))
    return events


def deliver(cfg, state, now, stamp, sender=None):
    """Step 3 of the escalation: sends the pending messages in one message. A failed attempt is retried with a doubling
    back-off (notify_backoff_minutes, at most 30 minutes between attempts) up to notify_attempts times, then the message
    stays in the outbox as failed and owed.txt says so. Only keys and minutes are sent, never text somebody else wrote.
    Every attempt and its result goes to the event log, without the address or the secret."""
    lim = cfg["limits"]
    sender = sender or (lambda text: notify.send_from_env(text, os.environ))
    due = [m for m in state.get("outbox", []) if m["state"] == "pending" and parse(m["next"]) <= now][:8]
    if not due:
        return
    parts = [re.sub(r"[^A-Za-z0-9:,.() \n-]", "", "%s (%s)" % (m["key"], m["text"])) for m in due]
    try:
        ok, line = sender(cfg["notify_message"].replace("{keys}", "; ".join(parts)))
    except Exception as exc:  # the sender must not stop the run
        ok, line = False, "FAILED (%s)" % type(exc).__name__
    lines = []
    for m in due:
        m["attempts"] += 1
        lines.append("NOTIFY %s attempt %d of %d: %s" % (m["key"], m["attempts"], lim["notify_attempts"], line))
        if not ok:
            if m["attempts"] >= lim["notify_attempts"]:
                m["state"] = "failed"
                lines.append("NOTIFY-GAVE-UP %s after %d attempts" % (m["key"], m["attempts"]))
            else:
                delay = min(lim["notify_backoff_minutes"] * 2 ** (m["attempts"] - 1), 30)
                m["next"] = iso(now + timedelta(minutes=delay))
    if ok:
        state["outbox"] = [m for m in state["outbox"] if m not in due]
    _append_events(stamp, lines)


def news(cfg, snap, state):
    """Things the session should hear at once, owed or not: a new hand-off line, a settled pipeline, a new or merged
    pull request. The first run only records what is there."""
    first = "seen" not in state
    seen = state.setdefault("seen", {"comments": [], "settled": [], "pulls": [], "merged": []})
    out = []

    def once(kind, key, text):
        if key not in seen[kind]:
            seen[kind] = (seen[kind] + [key])[-400:]
            out.append(text)

    for c in snap.get("comments", []):
        if marker(cfg, c):
            once("comments", c["id"], "HANDOFF #%d by %s: %s" % (c["issue"], c["user"], c["first"][:110]))
    for p in snap.get("pulls", []):
        if p["state"] == "open":
            once("pulls", p["number"], "OPENED pull request #%d by %s: %s" % (p["number"], p["author"], p["title"][:70]))
            states = [x["status"] for x in p["contexts"]]
            status = _status(states)
            if status != "pending" and "pending" not in states:
                red = [x["context"] for x in p["contexts"] if x["status"] in ("failure", "error")]
                result = "green" if status == "success" else "warning"
                if red:
                    result = "RED in " + "; ".join(red)[:120]
                once("settled", "%d:%s:%d" % (p["number"], p["head_sha"][:9], len(states)),
                     "PIPELINE of #%d on %s finished: %s" % (p["number"], p["head_sha"][:9], result))
        elif p["merged"]:
            once("merged", p["number"], "MERGED pull request #%d" % p["number"])
    return [] if first else out


def load_holds(now):
    """Holds are things left as they are on purpose: each needs a key, a reason and an end time with a time zone, never
    open-ended. Returns the valid ones and the labels of the entries that were ignored (or one label for an unreadable file)."""
    try:
        with open(HOLDS_PATH) as fh:
            raw = json.load(fh)
    except FileNotFoundError:
        return [], []
    except (OSError, ValueError):
        return [], ["holds.json unreadable"]
    if not isinstance(raw, list):
        return [], ["holds.json is not a list"]
    valid, ignored = [], []
    for h in raw:
        try:
            until = parse(h["until"])
            if isinstance(h["key"], str) and h["key"] and isinstance(h["reason"], str) and h["reason"] and until.tzinfo:
                valid.append(h)
                continue
        except (KeyError, TypeError, ValueError, AttributeError):
            pass
        label = h.get("key") if isinstance(h, dict) else None
        ignored.append(re.sub(r"[^A-Za-z0-9:._-]", "", str(label))[:40] or "?")
    return valid, ignored


def _time_ok(value, *, for_alert=False):
    try:
        stamp = parse(value)
        if stamp is None or stamp.tzinfo is None:
            return False
        if for_alert:
            iso(stamp)  # A timezone offset can put the UTC alert time outside the datetime range.
        return True
    except (TypeError, ValueError, AttributeError, OverflowError):
        return False


def _count(value, top):
    """An integer in 0..top; a bool or a float is damage."""
    return isinstance(value, int) and not isinstance(value, bool) and 0 <= value <= top


def _text(value):
    return isinstance(value, str)


def _item_ok(e):
    return (isinstance(e, dict) and _time_ok(e.get("first_seen")) and _time_ok(e.get("last_emitted"))
            and _count(e.get("wakes"), 1000) and _count(e.get("level"), 3)
            and (e.get("last_wake") is None or _time_ok(e.get("last_wake"))))


def _message_ok(m):
    return (isinstance(m, dict) and isinstance(m.get("kept", False), bool) and _text(m.get("text"))
            and _text(m.get("key")) and re.fullmatch(r"[A-Za-z0-9:._-]{1,80}", m["key"]) is not None
            and _count(m.get("attempts"), 1000) and _time_ok(m.get("next")) and m.get("state") in ("pending", "failed"))


def state_damaged(state):
    """The detector for state.json: True when any value the rules, step or delivery use is not what this script writes.
    Damage is never repaired field by field (a dropped entry can lose a message); the whole file is set aside."""
    try:
        seen = state.get("seen")
        return not (
            all(isinstance(state.get(k, d), type(d)) for k, d in (("items", {}), ("counters", {}), ("outbox", []), ("problems", [])))
            and all(_count(v, 10 ** 6) for v in state.get("counters", {}).values())
            and all(_item_ok(e) for e in state.get("items", {}).values())
            and all(_message_ok(m) for m in state.get("outbox", []))
            and all(_text(t) for t in state.get("problems", []))
            and ("seen" not in state or (isinstance(seen, dict) and all(
                isinstance(seen.get(k), list) and all(_text(x) or _count(x, 10 ** 12) for x in seen[k])
                for k in ("comments", "settled", "pulls", "merged")))))
    except (AttributeError, TypeError, ValueError):
        return True


def _pull_ok(h):
    item = h.get("item") if isinstance(h, dict) else None
    return (isinstance(item, dict) and _text(h.get("updated_at")) and _count(item.get("number"), 10 ** 9)
            and all(_text(item.get(k)) for k in ("state", "head_sha", "head_ref", "base", "author", "title"))
            and isinstance(item.get("merged"), bool)
            and isinstance(item.get("labels"), list) and (item.get("merged_at") is None or _time_ok(item["merged_at"]))
            and isinstance(item.get("reviews"), list) and isinstance(item.get("contexts"), list)
            and all(isinstance(r, dict) and _text(r.get("user")) and _text(r.get("state")) and _text(r.get("commit_id"))
                    and (r.get("at") is None or _time_ok(r["at"])) for r in item["reviews"])
            and all(isinstance(c, dict) and _text(c.get("context")) and _text(c.get("status"))
                    and (c.get("at") is None or _time_ok(c["at"])) for c in item["contexts"]))


def _comment_ok(c):
    return (isinstance(c, dict) and _count(c.get("id"), 10 ** 12) and _count(c.get("issue"), 10 ** 9)
            and all(_text(c.get(k)) for k in ("user", "first", "text")) and _time_ok(c.get("at")))


def cache_damaged(cache):
    try:
        return not (isinstance(cache.get("closed_pulls", {}), dict) and isinstance(cache.get("closed_issues", {}), dict)
                    and isinstance(cache.get("comments", []), list)
                    and all(k.isdigit() and _pull_ok(h) and str(h["item"]["number"]) == k  # collect() converts the key
                            for k, h in cache.get("closed_pulls", {}).items())
                    and all(k.isdigit() and isinstance(v, dict) and (v.get("closed_at") is None or _time_ok(v["closed_at"]))
                            for k, v in cache.get("closed_issues", {}).items())
                    and all(_comment_ok(c) for c in cache.get("comments", []))
                    and (not cache.get("comments_at") or _time_ok(cache["comments_at"])))
    except (AttributeError, TypeError, ValueError):
        return True


KEEP_DAMAGED = 3
DAMAGED_STAMP = "%Y%m%dT%H%M%SZ"


def set_aside(name, why, now=None):
    """Copies a damaged state file to <name>.damaged-<UTC time> (evidence, not the safeguard: the live file is replaced by
    reset_state afterwards, never removed first), keeps the newest few copies, logs one STATE-RESET line.
    The state is a derivation of the Git host and the clock: an empty start re-derives it, and an item still owed
    escalates by its original time. Delivery is therefore at-least-once: an alert sent before may be sent again."""
    now = now or datetime.now(timezone.utc)
    path = os.path.join(STATE_DIR, name)
    target, n = "%s.damaged-%s" % (path, now.strftime(DAMAGED_STAMP)), 0
    while os.path.exists(target):
        n += 1
        target = "%s.damaged-%s-%d" % (path, now.strftime(DAMAGED_STAMP), n)
    try:
        shutil.copy2(path, target)
        for old in sorted(glob.glob(path + ".damaged-*"))[:-KEEP_DAMAGED]:
            os.remove(old)
    except OSError:
        pass  # no copy, no evidence; the replacement of the live file does not depend on it
    try:
        _append_events(now.strftime("%Y-%m-%d %H:%MZ"), ["STATE-RESET %s %s" % (name, why)])
    except OSError:
        pass


def salvage(data):
    """The pending messages to the stakeholder are the one part of the state that the Git host cannot re-derive (the
    hand-off may be gone from the window by then). Every message that is valid on its own is kept, marked `kept` so that
    the pruning of cleared items does not drop it, until it is delivered. Returns the messages and the dropped keys."""
    kept, dropped = [], []
    outbox = data.get("outbox") if isinstance(data, dict) else None
    for m in outbox if isinstance(outbox, list) else []:
        if _message_ok(m):
            kept.append(dict(m, kept=True))
        else:
            dropped.append(re.sub(r"[^A-Za-z0-9:._-]", "", str(m.get("key") if isinstance(m, dict) else None))[:40] or "?")
    return kept, dropped


def reset_state(name, why, data, now):
    """Replaces a damaged file by a fresh one and returns its content; for state.json the pending messages come along.
    Order: copy the damaged file as evidence, then write the replacement atomically (_save). The live file is never
    removed first, so a save that fails leaves the old file with its outbox in place and the next run salvages again."""
    kept, dropped = salvage(data) if name == "state.json" else ([], [])
    if dropped:
        why += "; damaged message dropped: " + ", ".join(dropped)
    set_aside(name, why, now)
    fresh = {"outbox": kept} if kept else {}
    _save(name, fresh)
    return fresh


def load_clean(name, damaged, now):
    """A state or cache file that is missing gives {}; one that is unreadable, not a dictionary or damaged in any value
    is set aside whole and gives a fresh start (with the valid pending messages of state.json)."""
    try:
        with open(os.path.join(STATE_DIR, name)) as fh:
            data = json.load(fh)
    except FileNotFoundError:
        return {}
    except (OSError, ValueError):  # includes invalid UTF-8; the supervisor's own writes are atomic, so this is outside damage
        return reset_state(name, "unreadable", None, now)
    if not isinstance(data, dict) or damaged(data):
        return reset_state(name, "damaged value", data, now)
    return data


def recent_resets(now):
    """Damaged copies set aside during the last 24 hours, for owed.txt."""
    out = []
    for path in sorted(glob.glob(os.path.join(STATE_DIR, "*.damaged-*"))):
        base, _, stamp = os.path.basename(path).partition(".damaged-")
        try:
            at = datetime.strptime(stamp[:16], DAMAGED_STAMP).replace(tzinfo=timezone.utc)
        except ValueError:
            continue
        if timedelta(0) <= now - at < timedelta(hours=24):
            out.append("%s damaged, set aside as %s and started empty (an alert already sent may come again)"
                       % (base, os.path.basename(path)))
    return out


def _save(name, data):
    tmp = os.path.join(STATE_DIR, name + ".tmp")
    with open(tmp, "w") as fh:  # atomic: a temporary file in the same directory, then a rename
        json.dump(data, fh, indent=1)  # ASCII escapes: a lone surrogate is written as an escape, not raised on
        fh.flush()
        os.fsync(fh.fileno())
    os.replace(tmp, os.path.join(STATE_DIR, name))


def _append_events(stamp, lines):
    with open(os.path.join(STATE_DIR, "events.log"), "a") as fh:
        for line in lines:
            fh.write("%s %s\n" % (stamp, line))


def run_once(cfg, config_problem=None, sender=None):
    os.makedirs(STATE_DIR, exist_ok=True)
    del PROBLEMS[:]
    now = datetime.now(timezone.utc)
    state = load_clean("state.json", state_damaged, now)
    holds, ignored = load_holds(now)
    cache = load_clean("cache.json", cache_damaged, now)
    try:
        snap = collect(cfg, now, cache)
    except UNAVAILABLE as exc:  # the Git host or the token: mark the host, keep what was owed
        snap = {"taken": iso(now), "gitea": {"ok": False, "error": type(exc).__name__ + (" %s" % exc.code if hasattr(exc, "code") else "")}}
    snap["env"] = probes(cfg)
    snap["po"] = session_state(cfg, now)
    counters = state.setdefault("counters", {})
    owed = evaluate(cfg, snap, now, counters, holds)
    if not snap["gitea"].get("ok"):  # blind for Git host rules: keep what was owed before instead of clearing it
        known = {o["key"] for o in owed}
        for key in state.get("items", {}):
            if key.split(":")[0] in ("handoff", "merge", "red", "develop") and key not in known:
                owed.append({"key": key, "text": "(Git host unreachable, state of the last good run)", "since": iso(now),
                             "held": None, "held_until": None})
    events = news(cfg, snap, state) + step(cfg, owed, state, now, parse(snap["po"].get("last_activity")))
    stamp = now.strftime("%Y-%m-%d %H:%MZ")
    problems = ([config_problem] if config_problem else []) + ["hold ignored: %s" % h for h in ignored] + PROBLEMS
    for text in problems:  # a problem is logged when it first appears, not on every run
        if text not in state.get("problems", []):
            events.append("PROBLEM %s" % text)
    state["problems"] = problems
    if events:
        _append_events(stamp, events)
    deliver(cfg, state, now, stamp, sender)
    lines = ["Supervisor run of %s" % stamp, ""]
    lines += ["OWED (%d):" % len([o for o in owed if not o["held"]])]
    lines += ["  %s | %s | since %s" % (o["key"], o["text"], o["since"][:16].replace("T", " ")) for o in owed if not o["held"]]
    lines += ["", "HELD on purpose (%d):" % len([o for o in owed if o["held"]])]
    lines += ["  %s | %s | until %s | %s" % (o["key"], o["text"], o["held_until"][:16].replace("T", " "), o["held"])
              for o in owed if o["held"]]
    waiting = [m for m in state.get("outbox", [])]
    if waiting:
        lines += ["", "STAKEHOLDER MESSAGES NOT DELIVERED (%d):" % len(waiting)]
        lines += ["  %s | %s | attempts %d of %d | next try %s" % (m["key"], "gave up" if m["state"] == "failed" else "retrying",
                                                                  m["attempts"], cfg["limits"]["notify_attempts"], m["next"][:16].replace("T", " "))
                  for m in waiting]
    problems = problems + recent_resets(now)
    shown = problems + recent_resets(now)
    if shown:
        lines += ["", "PROBLEMS (%d):" % len(shown)] + ["  %s" % t for t in shown]
    po = snap["po"]
    lines += ["", "session: last activity %s, waker %s" % ((po.get("last_activity") or "unknown")[:16].replace("T", " "),
                                                         "alive" if po.get("waker_alive") else "NOT running"),
              "git host: %s" % ("%.2f s" % snap["gitea"]["latency"] if snap["gitea"].get("ok") else "UNREACHABLE"),
              "environments: %s" % ", ".join("%s %s" % (n, p["code"]) for n, p in sorted(snap.get("env", {}).items())),
              "pipelines active: %s" % (", ".join(sorted({r["branch"] for r in snap.get("active_runs", [])})) or "none")]
    with open(os.path.join(STATE_DIR, "owed.txt"), "w") as fh:
        fh.write("\n".join(lines) + "\n")
    _save("status.json", {"snapshot": snap, "owed": owed})
    _save("state.json", state)
    with open(os.path.join(STATE_DIR, "heartbeat"), "w") as fh:
        fh.write(iso(now) + "\n")


def report_config_problem(problem):
    """No usable configuration has ever been read: say so where the operator looks; no heartbeat, so the container is unhealthy."""
    os.makedirs(STATE_DIR, exist_ok=True)
    with open(os.path.join(STATE_DIR, "owed.txt"), "w") as fh:
        fh.write("Supervisor is NOT watching: %s\nFix %s; it is read again every minute.\n" % (problem, CONFIG_PATH))
    _append_events(datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%MZ"), ["PROBLEM %s" % problem])


LAST_FAILURE = [None]
FAILED_IN_A_ROW = [0]


def report_cycle_failure(exc):
    """A run that raised: type and a cleaned, short message (never the token) go to stderr, events.log (when the text
    changes) and the first line of owed.txt. The heartbeat is not written, so a failed run is not a healthy one. After
    two failed runs in a row both state files are set aside, so any damage nobody foresaw ends with a clean start."""
    text = "%s: %s" % (type(exc).__name__, exc)
    token = os.environ.get("SUPERVISOR_GITEA_TOKEN", "")
    if len(token) >= 4:
        text = text.replace(token, "[token]")
    text = re.sub(r"[^A-Za-z0-9:,.()/_ -]", "", text)[:160]
    print("run failed: " + text, file=sys.stderr, flush=True)
    now = datetime.now(timezone.utc)
    FAILED_IN_A_ROW[0] += 1
    if FAILED_IN_A_ROW[0] >= 2:
        FAILED_IN_A_ROW[0] = 0
        for name in ("state.json", "cache.json"):
            path = os.path.join(STATE_DIR, name)
            if os.path.exists(path):
                try:
                    with open(path) as fh:
                        data = json.load(fh)
                except (OSError, ValueError):
                    data = None
                reset_state(name, "two failed runs in a row", data, now)  # writes the salvaged outbox itself
    if text != LAST_FAILURE[0]:
        LAST_FAILURE[0] = text
        _append_events(now.strftime("%Y-%m-%d %H:%MZ"), ["CYCLE-FAILED " + text])
    path = os.path.join(STATE_DIR, "owed.txt")
    try:
        with open(path, encoding="utf-8", errors="replace") as fh:
            rest = [ln for ln in fh.read().splitlines() if not ln.startswith("LAST RUN FAILED")]
    except OSError:
        rest = []
    with open(path, "w", encoding="utf-8") as fh:
        fh.write("\n".join(["LAST RUN FAILED at %s (%s); the next run tries again" % (iso(now)[:16].replace("T", " "), text)] + rest) + "\n")


def health(cfg=None):
    try:
        interval = load_config()["interval_seconds"]
    except (OSError, ValueError):
        interval = 120
    beat = os.path.join(STATE_DIR, "heartbeat")
    return 0 if os.path.exists(beat) and time.time() - os.path.getmtime(beat) < 3 * interval + 60 else 1


def replay(cfg, path, at):
    now = parse(at)
    with open(path) as fh:
        snap = json.load(fh)
    snap = snap.get("snapshot", snap)
    owed = evaluate(cfg, snap, now, {}, [])
    for o in owed:
        print("%s | %s | since %s" % (o["key"], o["text"], o["since"][:16]))
    print("%d owed at %s" % (len(owed), iso(now)[:16]))


def cycle(cfg, sender=None):
    """One turn of the loop: re-reads the configuration (a damaged file keeps the last good one and is reported) and runs.
    Nothing that happens in a turn, the failure report included, may end the loop. Returns the configuration in use and
    the seconds to wait."""
    problem = None
    try:
        cfg = load_config()
    except Exception as exc:
        problem = "config.json unusable (%s)" % type(exc).__name__
    if cfg is None:
        try:
            report_config_problem(problem)
        except Exception as exc:
            print("report failed: %s" % type(exc).__name__, file=sys.stderr, flush=True)
        return None, 60
    try:
        run_once(cfg, problem, sender)
        LAST_FAILURE[0] = None
        FAILED_IN_A_ROW[0] = 0
    except Exception as exc:  # one failed run ends only that run; the heartbeat stays stale, so the health check says so
        try:
            report_cycle_failure(exc)
        except Exception as inner:  # the reporter may fail too, and then only says so on stderr
            print("report failed: %s" % type(inner).__name__, file=sys.stderr, flush=True)
    return cfg, cfg["interval_seconds"]


def main(argv):
    if argv == ["--health"]:
        return health()
    if argv == ["--once"]:
        run_once(load_config())
    elif argv == ["--loop"]:
        cfg = None
        while True:
            cfg, wait = cycle(cfg)
            time.sleep(wait)
    elif len(argv) == 4 and argv[0] == "--replay" and argv[2] == "--now":
        replay(load_config(), argv[1], argv[3])
    else:
        print(__doc__, file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
