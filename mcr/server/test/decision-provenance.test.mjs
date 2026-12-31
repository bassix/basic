import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { createGiteaAdapter } from "../adapters/gitea.mjs";
import { normalizeComment } from "../metrics/gitea.mjs";
import { blockers, decisionState, releaseApprovals } from "../metrics/project.mjs";

const approvers = new Set(["po"]);
const at = "2026-11-06T10:00:00Z";
const rawComment = (id, login, body) => ({ id, body, user: { login }, created_at: at, private_field: "must not be retained" });
const decisionIssue = (extra = {}) => ({
  number: 640, title: "Decision", state: "open", labels: ["type:decision"], created_at: "2026-11-06T09:00:00Z",
  comment_count: 1, comments_current: true, comments: [], ...extra,
});

describe("decision provenance", () => {
  test("an unrelated approver reply leaves an open decision actionable and cannot prove a closed one", () => {
    const reply = normalizeComment(rawComment(122, "po", "Please discuss the decision before implementation."), approvers);
    assert.equal(reply.decision, false);
    const open = decisionState(decisionIssue({ comments: [reply] }), [], true);
    assert.equal(open.state, "unclear");
    assert.equal(blockers([], [], [open]).length, 1);
    const closed = decisionState(decisionIssue({ state: "closed", comments: [reply] }), [], true);
    assert.equal(closed.state, "closed");
    assert.deepEqual(blockers([], [], [closed]), []);
  });
  test("only an identified approver decision records explicit provenance and comment bodies stay out", () => {
    const comment = normalizeComment(rawComment(123, "po", "Decision: use the selected option."), approvers);
    const state = decisionState(decisionIssue({ comments: [comment] }), [], true);
    assert.equal(state.state, "decided");
    assert.deepEqual(state.provenance, { kind: "approver", actor: "po", comment: 123 });
    assert.equal(comment.decision, true);
    assert.equal(comment.approver, true);
    assert.equal(JSON.stringify(comment).includes("selected option"), false);
    assert.equal(JSON.stringify(comment).includes("private_field"), false);
  });

  test("an unrelated human marker never decides a closed issue and closure is not a waiting blocker", () => {
    const comment = normalizeComment(rawComment(124, "human", "Decision: looks settled."), approvers);
    const state = decisionState(decisionIssue({ state: "closed", comments: [comment] }), [], true);
    assert.equal(comment.decision, true);
    assert.equal(comment.approver, false);
    assert.equal(state.state, "closed");
    assert.equal(state.provenance, null);
    assert.equal(state.reason, "closed; completion reason not recorded");
    assert.deepEqual(blockers([], [], [state]), []);
  });

  test("a configured relay can decide without MCR_APPROVERS, but only with the exact leading marker", () => {
    const relays = new Set(["decision-relay"]);
    const accepted = normalizeComment(rawComment(130, "decision-relay", "Stakeholder decision: accept option B."), new Set(), relays);
    const decided = decisionState(decisionIssue({ comments: [accepted] }), [], false);
    assert.equal(accepted.approver, null);
    assert.equal(accepted.relay, true);
    assert.equal(decided.state, "decided");
    assert.deepEqual(decided.provenance, { kind: "relay", actor: "decision-relay", comment: 130 });

    for (const body of ["Stakeholder decision: option B", "Context: Stakeholder decision: option B", "> Stakeholder decision: option B"]) {
      const marker = normalizeComment(rawComment(131, "decision-relay", body), new Set(), new Set());
      const state = decisionState(decisionIssue({ comments: [marker] }), [], true);
      assert.equal(marker.relay, false, body);
      assert.notEqual(state.state, "decided", body);
    }
    for (const body of [" context Stakeholder decision: option B", "> Stakeholder decision: option B"]) {
      const marker = normalizeComment(rawComment(132, "decision-relay", body), new Set(), relays);
      assert.equal(marker.relay, false, body);
      assert.notEqual(decisionState(decisionIssue({ comments: [marker] }), [], false).state, "decided", body);
    }
  });

  test("closed obsolete, incomplete, missing-identity and open unknown states remain distinct", () => {
    const closedObsolete = decisionState(decisionIssue({ state: "closed", labels: ["type:decision", "obsolete"], comments: [] }), [], true);
    assert.deepEqual([closedObsolete.state, closedObsolete.reason], ["closed", "closed as obsolete (consolidated)"]);
    const closedUnproven = decisionState(decisionIssue({ state: "closed", comments: [] }), [], true);
    assert.deepEqual([closedUnproven.state, closedUnproven.reason], ["closed", "closed; completion reason not recorded"]);
    assert.deepEqual(blockers([], [], [closedObsolete, closedUnproven]), []);

    const relay = normalizeComment(rawComment(140, "decision-relay", "Stakeholder decision: selected."), new Set(), new Set(["decision-relay"]));
    const absent = decisionState(decisionIssue({ comments: null }), [], false);
    const stale = decisionState(decisionIssue({ comments: [relay], comments_current: false, comments_reason: "page missing" }), [], false);
    assert.equal(absent.state, "unknown");
    assert.equal(stale.state, "unknown", "cached relay evidence cannot decide an incomplete comment list");
    assert.equal(stale.provenance, null);

    const missingId = normalizeComment(rawComment(undefined, "po", "Decision: choose."), approvers);
    const unidentified = decisionState(decisionIssue({ comments: [missingId] }), [], true);
    assert.deepEqual([unidentified.state, unidentified.reason, unidentified.provenance], ["unknown", "Decision comment identity missing", null]);
    const closedIncomplete = decisionState(decisionIssue({ state: "closed", comments: [relay], comments_current: false }), [], false);
    assert.equal(closedIncomplete.state, "closed", "closure remains terminal without claiming a decision");
    assert.equal(closedIncomplete.provenance, null);
  });

  test("release SHA approvals keep their existing approver rule", () => {
    const approval = normalizeComment(rawComment(150, "po", "Approved abc1234"), approvers);
    const result = releaseApprovals([{ number: 9, title: "Release", kind: "release", comments: [approval], comments_current: true }], [{ name: "v1.0.0", sha: "abc1234def" }], true);
    assert.deepEqual([result[0].state, result[0].tag], ["approved", "v1.0.0"]);
    const relayOnly = normalizeComment(rawComment(151, "decision-relay", "Stakeholder decision: Approved abc1234"), new Set(), new Set(["decision-relay"]));
    assert.equal(releaseApprovals([{ number: 9, title: "Release", kind: "release", comments: [relayOnly] }], [{ name: "v1.0.0", sha: "abc1234def" }], false)[0].state, "unknown");
  });
});

const gitea = { url: "https://git.example.test", owner: "owner", repo: "repo", unavailableReason: null };
const rawIssue = { number: 640, title: "Decision", state: "open", labels: [{ name: "type:decision" }], user: { login: "po" }, body: "private", created_at: "2026-11-06T09:00:00Z", updated_at: "2026-11-06T09:30:00Z", comments: 1 };

function fakeGitea() {
  const calls = [];
  const fetchImpl = async (url) => {
    const path = new URL(url).pathname.replace("/api/v1/repos/owner/repo", "").replace("/api/v1", "");
    calls.push(path);
    if (path === "/issues") return Response.json([rawIssue]);
    if (path === "/pulls" || path === "/milestones" || path === "/releases" || path === "/tags") return Response.json([]);
    if (path === "/actions/runs") return Response.json({ workflow_runs: [], total_count: 0 });
    if (path.startsWith("/branches/")) return Response.json({ name: "main", commit: { id: "a".repeat(40), timestamp: at } });
    if (path === "/version") return Response.json({ version: "1.0" });
    if (path === "/issues/640/comments") return Response.json([rawComment(160, "decision-relay", "Stakeholder decision: option B.")]);
    return Response.json([]);
  };
  return { fetchImpl, calls };
}

describe("adapter comment policy cache", () => {
  test("reuses same-policy flags, refetches bodies on configured-relay changes, and stores no comment text", async () => {
    const firstFake = fakeGitea();
    const first = await createGiteaAdapter({ gitea, decisionRelays: ["decision-relay"], fetchImpl: firstFake.fetchImpl }).run({});
    const firstIssue = first.data.issues[0];
    assert.equal(firstIssue.comments[0].relay, true);
    assert.equal(JSON.stringify(firstIssue.comments).includes("Stakeholder decision"), false);
    assert.equal(JSON.stringify(first.data).includes("private"), false);

    const sameFake = fakeGitea();
    const same = await createGiteaAdapter({ gitea, decisionRelays: ["decision-relay"], fetchImpl: sameFake.fetchImpl }).run({ previous: first.data });
    assert.equal(sameFake.calls.some((path) => path === "/issues/640/comments"), false);
    assert.equal(same.data.issues[0].comments[0].relay, true);

    const changedFake = fakeGitea();
    const changed = await createGiteaAdapter({ gitea, decisionRelays: ["different-relay"], fetchImpl: changedFake.fetchImpl }).run({ previous: first.data });
    assert.equal(changedFake.calls.some((path) => path === "/issues/640/comments"), true);
    assert.equal(changed.data.issues[0].comments[0].relay, false);
  });
});
