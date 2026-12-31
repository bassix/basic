import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { createHandler } from "../http.mjs";
import { pullDetail } from "../list-detail.mjs";

const at = "2026-11-06T10:00:00Z";
const sha = "a".repeat(40);

function pull(overrides = {}) {
  return {
    number: 88, title: "Bounded pull", state: "open", author: "reviewer", head_sha: sha, head_ref: "feature/change", base_ref: "develop",
    created_at: at, updated_at: at, merged_at: null, merge_sha: null, merged_by: null, closed_at: null,
    reviews_current: true, reviews_reason: null, status_outdated: false, status_reason: null, size_current: true,
    closes: [640], refs: [641], reported_check: { state: "green", sha, command: "make check", body: "reported body canary", password: "reported secret" },
    review: { state: "approved", reviewer: "reviewer", at, commit: sha, reason: null, outdated: false, private: "review canary" },
    reviews: [{ id: 1, reviewer: "reviewer", state: "APPROVED", commit: sha, at, dismissed: false, stale: false, body: "raw review canary", password: "review secret", nested: { secret: "nested review canary" } }],
    status: { state: "present_green_required_unknown", required_known: false, reason: null,
      contexts: [{ context: "CI", state: "success", private: "context canary", body: "context body canary" }], private: "status canary" },
    size: { files: 2, complete: true, product: { added: 10, removed: 1, private: "size canary" }, tests: { added: 20, removed: 0, body: "size body canary" }, docs: { added: 3, removed: 0, password: "size secret" }, raw: "size raw canary" },
    body: "raw PR body canary", password: "top-level secret", arbitrary: { private: "arbitrary canary" },
    ...overrides,
  };
}

function snapshot(pulls, extra = {}) {
  return {
    revision: 27, published_at: at,
    sources: [{ id: "gitea", status: "fresh", reason: null }],
    objects: { gitea: { base_url: "https://git.example.test", repository: "owner/repo", pulls, source_records: [{ kind: "pulls", id: "ghost", payload: { password: "ghost secret" } }] } },
    ...extra,
  };
}

describe("pull detail projection", () => {
  test("keeps the fields required by the detail view and excludes arbitrary fields at every nested level", () => {
    const source = snapshot([pull()]);
    const before = JSON.stringify(source);
    const result = pullDetail(source, 88);
    assert.deepEqual([result.revision, result.repository], [27, { base_url: "https://git.example.test", repository: "owner/repo" }]);
    assert.equal(result.quality.sources[0].status, "fresh");
    assert.equal(result.pull.number, 88);
    for (const key of ["author", "head_sha", "head_ref", "base_ref", "closes", "refs", "created_at", "reported_check", "review", "reviews", "status", "size", "detail_truncated"]) assert(key in result.pull, key);
    assert.deepEqual(Object.keys(result.pull.reported_check).sort(), ["command", "sha", "state"]);
    assert.deepEqual(Object.keys(result.pull.review).sort(), ["at", "commit", "outdated", "reason", "reviewer", "state"]);
    assert.deepEqual(Object.keys(result.pull.reviews[0]).sort(), ["at", "commit", "dismissed", "id", "reviewer", "stale", "state"]);
    assert.deepEqual(Object.keys(result.pull.status).sort(), ["contexts", "reason", "required_known", "state"]);
    assert.deepEqual(Object.keys(result.pull.status.contexts[0]).sort(), ["context", "state"]);
    assert.deepEqual(Object.keys(result.pull.size).sort(), ["complete", "docs", "files", "product", "tests"]);
    for (const size of [result.pull.size.product, result.pull.size.tests, result.pull.size.docs]) assert.deepEqual(Object.keys(size).sort(), ["added", "removed"]);
    for (const canary of ["raw PR body", "top-level secret", "arbitrary canary", "reported body", "reported secret", "review canary", "raw review", "review secret", "nested review", "context canary", "context body", "status canary", "size canary", "size body", "size secret", "size raw", "ghost secret"]) {
      assert.equal(JSON.stringify(result).includes(canary), false, canary);
    }
    assert.equal(JSON.stringify(source), before, "projection does not mutate the source snapshot");
  });

  test("does not create detail membership from historical source records", () => {
    assert.equal(pullDetail(snapshot([]), 404), null);
  });

  test("bounds closes, refs, reviews and contexts together and marks truncation without mutating source", () => {
    const oversized = pull({
      closes: Array.from({ length: 110 }, (_, i) => i + 1),
      refs: Array.from({ length: 115 }, (_, i) => i + 500),
      reviews: Array.from({ length: 55 }, (_, i) => ({ id: i + 1, reviewer: `reviewer-${i}`, state: "COMMENT", commit: sha, at, dismissed: false, stale: false, password: "never" })),
      status: { state: "mixed", contexts: Array.from({ length: 60 }, (_, i) => ({ context: `context-${i}`, state: "success", secret: "never" })) },
    });
    const source = snapshot([oversized]);
    const before = JSON.stringify(source);
    const result = pullDetail(source, 88).pull;
    assert.equal(result.closes.length, 100);
    assert.equal(result.refs.length, 100);
    assert.equal(result.reviews.length, 50);
    assert.equal(result.status.contexts.length, 50);
    assert.equal(result.detail_truncated, true);
    assert.equal(JSON.stringify(result).includes("never"), false);
    assert.equal(JSON.stringify(source), before);
  });

  test("valid ordinary detail remains untruncated", () => {
    const detail = pullDetail(snapshot([pull()]), 88).pull;
    assert.equal(detail.detail_truncated, false);
    assert.equal(detail.reviews.length, 1);
    assert.equal(detail.status.contexts.length, 1);
    assert.deepEqual(detail.closes, [640]);
    assert.deepEqual(detail.refs, [641]);
  });
});

describe("pull detail route", () => {
  const port = 19876;
  const handler = createHandler({ collector: { store: { current: snapshot([pull()]) } }, frontendDir: "/tmp", port });
  async function request(path, { method = "GET", host = `127.0.0.1:${port}` } = {}) {
    const request = { method, url: path, headers: { host } };
    const response = { writeHead(status, headers) { this.status = status; this.headers = headers; }, end(body = "") { this.body = String(body); } };
    await handler(request, response);
    return response;
  }

  test("serves only current detail and rejects wrong host, method, unknown item and query", async () => {
    const valid = await request("/api/details/pulls/88");
    assert.equal(valid.status, 200);
    assert.equal(JSON.parse(valid.body).pull.number, 88);
    for (const secret of ["raw PR body canary", "top-level secret", "reported body canary", "review secret"]) assert.equal(valid.body.includes(secret), false);
    assert.equal((await request("/api/details/pulls/88", { host: `evil.example:${port}` })).status, 421);
    const method = await request("/api/details/pulls/88", { method: "POST" });
    assert.equal(method.status, 405);
    assert.equal(method.headers.Allow, "GET");
    assert.equal((await request("/api/details/pulls/89")).status, 404);
    const query = await request("/api/details/pulls/88?token=TOPSECRET");
    assert.equal(query.status, 400);
    assert.equal(query.body.includes("TOPSECRET"), false);
  });
});
