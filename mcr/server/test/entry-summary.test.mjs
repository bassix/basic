import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { entrySummary } from "../entry-summary.mjs";

const at = "2026-11-06T10:00:00Z";
const sixSources = ["git", "ailog", "plan", "retro", "stats", "gitea"].map((id) => ({ id, status: "fresh", last_success_at: at, observed_at: at, notes: [] }));

function input({ current = { value: "v0.5.0/sprint:1", plan_number: 6, release: "v0.5.0", sub_sprint: 1, sub_sprints: 2, label: "Sprint 6 · v0.5.0 · sprint 1 of 2" }, issues = [], pulls = [], extras = {} } = {}) {
  const snapshot = {
    revision: 42, published_at: at, project: "basic",
    objects: { gitea: { base_url: "https://git.example.test", repository: "owner/repo", issues, pulls, branches: { main: { sha: "a".repeat(40), at }, develop: { sha: "b".repeat(40), at } }, ...extras }, log_events_total: 0 },
    metrics: {
      "K-01": { value: current },
      "K-05": { value: [{ number: "v0.5.0/sprint:1", goal: "Build-out goal", open: 2, closed: 1, percent: 33, secret: "must not appear" }] },
      "K-43": { value: [] }, "K-51": { value: 0 }, "K-52": { value: 0 },
    },
    local: { head: "c".repeat(40), branch: "feature/640-test", local_main: "d".repeat(40), changed_tracked: 0, untracked: 0, private_path: "must not appear" },
    notices: [], arbitrary: "must not appear", password: "must not appear", ...extras.snapshot,
  };
  return { snapshot, freshness: { cycle: 8, checked_at: at, sources: sixSources } };
}

describe("entry summary DTO", () => {
  test("keeps the release-scoped sprint key, plan number, progress and K-01 conflict reason", () => {
    const source = input();
    const dto = entrySummary(source);
    assert.deepEqual(dto.summary.sprint, {
      key: "v0.5.0/sprint:1", number: 6, plan_number: 6, release: "v0.5.0", label: "Sprint 6 · v0.5.0 · sprint 1 of 2",
      sub_sprint: 1, sub_sprints: 2, reason: null, goal: "Build-out goal", open: 2, closed: 1, percent: 33,
      progress_reason: null, source: "plan/README.md and Gitea milestone/sprint labels",
    });
    source.snapshot.metrics["K-01"].value = null;
    source.snapshot.metrics["K-01"].unknown_reason = "Published release conflicts with active plan";
    const unavailable = entrySummary(source).summary.sprint;
    assert.equal(unavailable.key, null);
    assert.equal(unavailable.number, null);
    assert.equal(unavailable.reason, "Published release conflicts with active plan");
  });

  test("distinguishes unavailable pull counts from a complete empty pull list", () => {
    const unavailable = input({ pulls: null });
    assert.equal(entrySummary(unavailable).summary.work.known_open_pulls, null);
    const empty = input({ pulls: [] });
    assert.equal(entrySummary(empty).summary.work.known_open_pulls, 0);
  });

  test("projects a positive DTO without source collections, bodies, prompts, passwords or arbitrary properties", () => {
    const source = input({
      issues: [{ number: 1, state: "open", body: "issue body canary", comments: [{ body: "review body canary" }] }],
      pulls: [{ number: 2, state: "open", body: "pull body canary", reviews: [{ body: "review body canary" }] }],
    });
    source.snapshot.metrics["K-43"].value = [{ id: "decision:1", kind: "decision", text: "Review decision", ref: 1, prompt: "prompt canary", password: "password canary", extra: { secret: "nested canary" } }];
    source.snapshot.metrics["K-51"].value = 4;
    source.snapshot.metrics["K-52"].value = 2;
    source.snapshot.metrics.unrelated = { prompt: "private prompt", password: "private password", arbitrary: "private metric" };
    source.snapshot.local.private_path = "private local field";
    source.snapshot.password = "snapshot password";
    const dto = entrySummary(source);
    const json = JSON.stringify(dto);
    for (const secret of ["issue body canary", "pull body canary", "review body canary", "prompt canary", "password canary", "nested canary", "private metric", "private local field", "snapshot password"]) assert.equal(json.includes(secret), false, secret);
    assert.equal("issues" in dto.summary, false);
    assert.equal("pulls" in dto.summary, false);
    assert.deepEqual(dto.summary.attention.items[0], { id: "decision:1", kind: "decision", text: "Review decision", ref: 1 });
  });

  test("caps attention, retention, source and note collections despite large hostile inputs", () => {
    const hostile = `"\\\u0000😀`.repeat(3000);
    const source = input({ issues: [], pulls: [] });
    source.snapshot.metrics["K-43"].value = Array.from({ length: 10000 }, (_, i) => ({ id: `blocker-${i}`, kind: "review", text: hostile, ref: i, arbitrary: hostile }));
    source.snapshot.notices = Array.from({ length: 10000 }, (_, i) => ({ id: `notice-${i}`, text: hostile, password: hostile }));
    source.freshness.sources = Array.from({ length: 10000 }, (_, i) => ({ id: i < 6 ? sixSources[i].id : `extra-${i}`, status: "fresh", notes: Array(10000).fill(hostile), error: { code: "ERR", message: hostile }, secret: hostile }));
    const dto = entrySummary(source);
    assert.equal(dto.summary.attention.total, 10000);
    assert.equal(dto.summary.attention.items.length, 5);
    assert.equal(dto.summary.retention.total, 10000);
    assert.equal(dto.summary.retention.items.length, 3);
    assert.equal(dto.freshness.sources.length, 6);
    assert(dto.freshness.sources.every((item) => item.notes.length === 3 && item.notes_total === 10000));
    assert.deepEqual(dto.freshness.sources.map(({ id }) => id), ["git", "ailog", "plan", "retro", "stats", "gitea"]);
    const json = JSON.stringify(dto);
    assert(Buffer.byteLength(json, "utf8") <= 128 * 1024);
    assert.equal(json.includes("�"), false);
    assert.equal(json.includes("password"), false);
  });

  test("rejects unsafe repository origins without reflecting raw credentials or URL components", () => {
    const secrets = [
      "http://git.example.test", "https://user:TOPSECRET@git.example.test", "https://git.example.test/path?token=TOPSECRET",
      "https://git.example.test/#TOPSECRET", "https://git.example.test",
    ];
    const repos = ["owner/repo", "owner/repo", "owner/repo", "owner/repo", "owner/repo?token=TOPSECRET"];
    for (let index = 0; index < secrets.length; index += 1) {
      const source = input();
      source.snapshot.objects.gitea.base_url = secrets[index];
      source.snapshot.objects.gitea.repository = repos[index];
      const dto = entrySummary(source);
      assert.equal(dto.summary.repository, null);
      assert.equal(JSON.stringify(dto).includes("TOPSECRET"), false);
    }
    const valid = input();
    valid.snapshot.objects.gitea.base_url = "https://git.example.test/path";
    assert.deepEqual(entrySummary(valid).summary.repository, { base_url: "https://git.example.test", repository: "owner/repo" });
  });
});
