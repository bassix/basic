import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { clippedText, listQuality, listRecords } from "../list-records.mjs";

const freshSources = [{ id: "gitea", status: "fresh" }, { id: "ailog", status: "fresh" }];
const emptyGitea = () => ({ issues: [], pulls: [], releases: [], runs: [], parts_failed: {}, truncated: [], pending: {} });

describe("current-snapshot list records", () => {
  test("projects issue and pull allowlists with stable identities and distinguishes outdated checks", () => {
    const snapshot = { objects: { gitea: {
      issues: [
        { number: 8, title: "Bounded issue", state: "open", updated_at: "2026-11-06T10:00:00Z", author: "writer", kind: "decision",
          milestone: { title: "v1", description: "private nested data" }, pull: { number: 21, state: "open", body: "private" }, body: "secret body", labels: [{ name: "private label" }] },
        { number: 0, title: "Invalid identity", state: "open", created_at: "2026-11-06T10:00:00Z" },
        { number: 9, title: "Invalid issue state", state: "merged", created_at: "2026-11-06T10:00:00Z" },
      ],
      pulls: [{ number: 21, title: "Bounded pull", state: "open", updated_at: "2026-11-06T11:00:00Z", author: "reviewer",
        head_sha: "a".repeat(40), status_outdated: true, status: { state: "red", contexts: [{ private: "secret" }] },
        status_reason: "pending refresh", review: { state: "approved", reviewer: "private" }, body: "secret PR body", head: { ref: "secret branch" } }],
      releases: [], runs: [],
    } }, source_records: [{ kind: "issues", id: "historic:999", payload: { password: "must never be read" } }] };
    const records = [...listRecords(snapshot)];
    const issues = records.filter(({ kind }) => kind === "issues");
    const pulls = records.filter(({ kind }) => kind === "pulls");
    assert.equal(issues.length, 3);
    assert.equal(issues[0].row.id, "issues:8");
    assert.equal(issues[0].row.at, "2026-11-06T10:00:00.000Z");
    assert.deepEqual(issues[0].row.payload.target, { kind: "issue", number: 8 });
    assert.deepEqual(issues[0].row.payload.pull, { number: 21, state: "open" });
    assert.equal(issues[0].row.payload.body, undefined);
    assert.equal(JSON.stringify(issues[0]).includes("secret"), false);
    assert.equal(issues[1].row, null);
    assert.equal(issues[2].row, null);
    assert.equal(pulls.length, 1);
    assert.equal(pulls[0].row.id, "pulls:21");
    assert.deepEqual(pulls[0].row.payload.target, { kind: "pr", number: 21 });
    assert.equal(pulls[0].row.payload.check, null, "outdated head checks are unknown");
    assert.equal(pulls[0].row.payload.check_reason, "pending refresh");
    assert.equal(pulls[0].row.payload.body, undefined);
    assert.equal(JSON.stringify(pulls[0]).includes("secret"), false);
    assert.equal(JSON.stringify(records).includes("historic:999"), false, "legacy source_records do not add membership");
    assert.equal(JSON.stringify(records).includes("must never be read"), false);
  });

  test("clips UTF-8 text on code-point boundaries and keeps fifty maximum projections under the payload budget", () => {
    const clipped = clippedText(`${"a".repeat(319)}😀z`, 320);
    assert.equal(clipped, "a".repeat(319));
    assert.equal(clippedText(`x😀`, 5), "x😀");
    assert.equal(clipped.includes("�"), false);

    const long = "😀".repeat(1000);
    const snapshot = { objects: { gitea: { issues: Array.from({ length: 50 }, (_, index) => ({
      number: index + 1, title: long, state: "open", updated_at: "2026-11-06T10:00:00Z", author: long,
      kind: "x".repeat(300), milestone: { title: long }, pull: { number: index + 100, state: "merged" }, body: long,
    })), pulls: [], releases: [], runs: [] } } };
    const payloads = [...listRecords(snapshot)].filter(({ kind }) => kind === "issues").map(({ row }) => row.payload);
    assert.equal(payloads.length, 50);
    assert(payloads.every((payload) => payload.truncated));
    assert.equal(payloads.some((payload) => JSON.stringify(payload).includes("�")), false);
    assert(Buffer.byteLength(JSON.stringify(payloads), "utf8") <= 64 * 1024);
  });

  test("keeps the public hundred-signal JSON response within 128 KiB under escaping-heavy inputs", () => {
    const unit = String.fromCharCode(34, 92);
    const hostileId = (index) => `log-${String(index).padStart(2, "0")}${unit.repeat(45)}`;
    const hostileText = `${unit}\u0000😀`.repeat(1000);
    const at = "2026-11-06T13:00:00Z";
    const snapshot = { objects: { gitea: {
      issues: [{ number: 18, title: hostileText, state: "open", updated_at: at, author: hostileText, kind: hostileText, milestone: { title: hostileText } }],
      pulls: [{ number: 28, title: hostileText, state: "open", updated_at: at, author: hostileText, head_sha: "a".repeat(40), status_outdated: false, status: { state: hostileText }, status_reason: hostileText }],
      releases: [], runs: [],
    }, log_events: Array.from({ length: 100 }, (_, index) => ({
      id: hostileId(index), time: at, event: "answer", agent: "codex", sender: hostileText, recipient: "human", model: hostileText,
    })) } };
    const records = [...listRecords(snapshot)].map(({ row }) => row).filter(Boolean);
    const signals = records.filter(({ kind }) => kind === "signals");
    assert.equal(signals.length, 100, "all stable, bounded identities survive projection");
    assert(signals.every(({ id, payload }) => id.startsWith("ailog|") && payload.truncated));
    assert(signals.every((row) => row.payload.target.id === hostileId(Number(row.id.match(/log-(\d+)/)?.[1]))));
    const issuePullPayloads = records.filter(({ kind }) => kind === "issues" || kind === "pulls").map(({ payload }) => payload);
    assert.deepEqual(issuePullPayloads.map(({ target }) => target.kind), ["issue", "pr"]);
    assert(issuePullPayloads.every((payload) => payload.truncated));
    assert(Buffer.byteLength(JSON.stringify(issuePullPayloads), "utf8") <= 64 * 1024);
    const publicResponse = {
      matching: 100, total: 100, pages: 1, page: 1, size: 100,
      query: { q: "", page: 1, size: 100, sort: "updated", direction: "desc", category: "all", actor: "all", source: "all" },
      items: signals.map(({ payload }) => payload),
      available: true, revision: 1, published_at: at, building: false, cause: null,
      quality: listQuality({ sources: freshSources, objects: { ...snapshot.objects, log_events_total: 100 } }, "signals"),
    };
    const response = JSON.stringify(publicResponse);
    assert(Buffer.byteLength(response, "utf8") <= 128 * 1024, "count encoded JSON escaping in the response budget");
    assert.equal(response.includes("�"), false, "clipping must not introduce replacement characters");
    assert.equal(response.includes("\\u0000"), true, "control data is JSON escaped in bounded text fields");
  });

  test("projects signals with provenance and emits invalid signal evidence as null rows", () => {
    const snapshot = { objects: {
      log_events: [
        { id: "log-1", time: "2026-11-06T12:00:00Z", event: "answer", agent: "codex", sender: "codex", recipient: "human", issue: 7, model: "model-x", body: "private log body", password: "never" },
        { id: "", time: "2026-11-06T12:01:00Z", event: "answer", agent: "codex" },
        { id: "log-no-time", time: "not a time", event: "answer", agent: "codex" },
      ],
      gitea: {
        ...emptyGitea(),
        pulls: [{ number: 21, title: "A pull", state: "open", created_at: "2026-11-06T12:02:00Z", author: "reviewer", reviews: [
          { id: 5, state: "APPROVED", reviewer: "reviewer", at: "2026-11-06T12:03:00Z", commit: "a".repeat(40), private_data: "secret" },
        ] }],
        issues: [{ number: 7, title: "A task", state: "open", created_at: "2026-11-06T12:04:00Z", body: "private issue body" }],
        releases: [{ tag: "v0.5.0", name: "Five", draft: false, published_at: "2026-11-06T12:04:30Z", body: "private release body" }],
        runs: [{ id: 42, status: "completed", conclusion: "success", completed_at: "2026-11-06T12:05:00Z", workflow: "ci/main.yml", title: "main", branch: "develop", body: "private run body" }],
      },
      log_events_total: 3,
    } };
    const records = [...listRecords(snapshot)].filter(({ kind }) => kind === "signals");
    const valid = records.map(({ row }) => row).filter(Boolean);
    assert(valid.some((row) => row.id === "ailog|log-1" && row.source === "ailog" && row.actor === "codex"));
    assert(valid.some((row) => row.id.includes("pr:21:opened") && row.payload.target.kind === "pr"));
    assert(valid.some((row) => row.id.includes("review:5") && row.category === "review"));
    assert(valid.some((row) => row.id.includes("run:42") && row.payload.target.kind === "run"));
    assert(valid.some((row) => row.id.includes("issue:7:opened") && row.payload.target.kind === "issue"));
    assert(valid.some((row) => row.id.includes("release:v0.5.0") && row.payload.target.kind === "release" && row.payload.target.tag === "v0.5.0"));
    assert.equal(records.filter(({ row }) => row === null).length, 2);
    const log = valid.find((row) => row.id === "ailog|log-1");
    assert.deepEqual(Object.keys(log.payload).sort(), ["actor", "at", "category", "description", "id", "source", "target", "title", "tone", "truncated"].sort());
    assert.equal(JSON.stringify(log.payload).includes("private log body"), false);
    assert.equal(JSON.stringify(log.payload).includes("never"), false);
  });
});

describe("list quality", () => {
  test("fresh empty source lists are complete, while unavailable and null data stay incomplete", () => {
    const empty = { sources: freshSources, objects: { gitea: emptyGitea(), log_events: [], log_events_total: 0 } };
    assert.equal(listQuality(empty, "issues").complete, true);
    assert.equal(listQuality(empty, "signals").complete, true);
    const unavailable = listQuality({ sources: [], objects: { gitea: { issues: null } } }, "issues");
    assert.equal(unavailable.complete, false);
    assert(unavailable.causes.some((cause) => cause.includes("issues unavailable")));
    assert.equal(unavailable.sources[0].status, "unavailable");
  });

  test("reports pagination, part failures, and log-window limits", () => {
    const pagination = listQuality({ sources: freshSources, objects: { gitea: { ...emptyGitea(), issues: [], truncated: ["issues"] } } }, "issues");
    assert.equal(pagination.complete, false);
    assert(pagination.causes.some((cause) => cause.includes("pagination incomplete")));
    const failed = listQuality({ sources: freshSources, objects: { gitea: { ...emptyGitea(), parts_failed: { pulls: { code: "NETWORK" } } } } }, "pulls");
    assert(failed.causes.some((cause) => cause.includes("fetch failed")));
    const logWindow = listQuality({ sources: freshSources, objects: { gitea: emptyGitea(), log_events: [{ id: "one" }], log_events_total: 51 } }, "signals");
    assert(logWindow.causes.some((cause) => cause.includes("current snapshot window")));
  });
});
