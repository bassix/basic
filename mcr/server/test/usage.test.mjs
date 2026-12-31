// Tests for the usage rules (usage): missing token fields are unknown, Codex/Ollama stay separate from Claude.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { activeMinutes, agentOf, aggregateUsage, attributeIssues, countedTokens, issueOfPull } from "../metrics/usage.mjs";

function ev(sender, fields = {}) {
  return { sender, recipient: "x", event: "answer", session: "s-1", issue: 12, role: null, thread: null, tokens: null, ...fields };
}

describe("agentOf", () => {
  test("maps senders to agents", () => {
    assert.equal(agentOf("claude-code"), "claude");
    assert.equal(agentOf("claude-code", "qwen3-coder-next:q4_K_M"), "ollama", "a local model in the Claude Code harness");
    assert.equal(agentOf("codex", "qwen3-coder-next:q4_K_M"), "ollama");
    assert.equal(agentOf("claude-code", "gpt-oss:20b"), "ollama", "a local gpt-oss model");
    assert.equal(agentOf("codex", "gpt-5.5-codex"), "codex");
    assert.equal(agentOf("claude-code", "claude-opus-5-5"), "claude");
    assert.equal(agentOf("claude-code", "anthropic.claude-sonnet-4-5:0"), "claude");
    assert.equal(agentOf("workbench", "qwen3-coder-next:q4_K_M"), "other");
    assert.equal(agentOf("subagent-3"), "claude");
    assert.equal(agentOf("subagent-x-01a16f86"), "claude");
    assert.equal(agentOf("codex"), "codex");
    assert.equal(agentOf("ollama"), "ollama");
    assert.equal(agentOf("adam"), "human");
    assert.equal(agentOf("root"), "other");
    assert.equal(agentOf(null), "other");
  });
});

describe("countedTokens", () => {
  test("input + output + cache_creation; cache_read never counts", () => {
    assert.equal(countedTokens({ input: 24, output: 6128, cache_read: 751560, cache_creation: 53784 }), 24 + 6128 + 53784);
  });
  test("Codex: input contains cached_input, only the uncached part counts (real field combination, issue #46)", () => {
    assert.equal(countedTokens({ input: 3365742, output: 10429, cached_input: 3176832, reasoning_output: 5879 }), 3365742 - 3176832 + 10429);
    assert.equal(countedTokens({ input: 10, cached_input: 99, reasoning_output: 5 }), 0, "inconsistent values never go negative");
  });
  test("total only, otherwise unknown", () => {
    assert.equal(countedTokens({ total: 500 }), 500);
    assert.equal(countedTokens({ total: 500, output: 7 }), 7);
    assert.equal(countedTokens({ cache_read: 5 }), null);
    assert.equal(countedTokens(null), null);
    assert.equal(countedTokens({}), null);
  });
});

describe("aggregateUsage", () => {
  test("Claude entry counts without cache_read, cache values are reported separately", () => {
    const { by_issue, totals } = aggregateUsage([
      ev("claude-code", { tokens: { input: 24, output: 6128, cache_read: 751560, cache_creation: 53784 } }),
      ev("claude-code", { tokens: { total: 1000 } }),
    ]);
    const claude = by_issue["12"].agents.claude;
    assert.equal(claude.tokens, 24 + 6128 + 53784 + 1000);
    assert.equal(claude.entries_with_usage, 2);
    assert.equal(claude.entries_without_usage, 0);
    assert.equal(claude.cache_read, 751560);
    assert.equal(claude.cache_creation, 53784);
    assert.equal(totals.agents.claude.tokens, claude.tokens);
  });

  test("entry without tokens leaves Claude unknown (null) and counts as without usage data", () => {
    const { by_issue } = aggregateUsage([ev("claude-code"), ev("claude-code", { event: "prompt" })]);
    const claude = by_issue["12"].agents.claude;
    assert.equal(claude.tokens, null);
    assert.equal(claude.entries_with_usage, 0);
    assert.equal(claude.entries_without_usage, 1);
  });

  test("Codex and Ollama do not change Claude, humans and others never do", () => {
    const { by_issue } = aggregateUsage([
      ev("claude-code", { tokens: { input: 1, output: 2 } }),
      ev("codex", { tokens: { input: 1050, output: 2000, cached_input: 50, reasoning_output: 9 } }),
      ev("ollama", { tokens: { total: 77 } }),
      ev("adam", { tokens: { input: 5 } }),
      ev("root", { tokens: { input: 6 } }),
    ]);
    const agents = by_issue["12"].agents;
    assert.equal(agents.claude.tokens, 3);
    assert.equal(agents.codex.tokens, 3000);
    assert.equal(agents.codex.cached_input, 50);
    assert.equal(agents.codex.reasoning_output, 9);
    assert.equal(agents.ollama.tokens, 77);
    assert.equal(agents.other.tokens, 6);
    assert.equal(agents.human, undefined);
  });

  test("subagent-* counts as Claude", () => {
    const { by_issue } = aggregateUsage([
      ev("claude-code", { tokens: { input: 1, output: 1 } }),
      ev("subagent-2", { event: "subagent-answer", tokens: { input: 10, output: 20 } }),
    ]);
    assert.equal(by_issue["12"].agents.claude.tokens, 32);
    assert.equal(by_issue["12"].agents.claude.entries_with_usage, 2);
  });

  test("prompts per sender, sessions and review threads per issue", () => {
    const { by_issue, totals } = aggregateUsage([
      ev("adam", { event: "prompt", session: "s-1" }),
      ev("adam", { event: "prompt", session: "s-2" }),
      ev("claude-code", { event: "subagent-prompt", session: "s-2" }),
      ev("claude-code", { event: "answer", session: "s-2" }),
      ev("codex", { event: "review", role: "review-pr", thread: "t-1", session: "s-3" }),
      ev("codex", { event: "review", role: "review-pr", thread: "t-1", session: "s-3" }),
      ev("codex", { event: "review", role: "review-pr", thread: "t-2", session: "s-3" }),
      ev("codex", { event: "answer", role: "review-doc", thread: "t-9", session: "s-3" }),
      ev("claude-code", { event: "prompt", role: "review-pr", thread: "t-5", session: "s-1" }),
      ev("adam", { event: "prompt", session: "s-1", issue: null }),
    ]);
    const issue = by_issue["12"];
    assert.deepEqual(issue.prompts, { adam: 2, "claude-code": 2 });
    assert.deepEqual([issue.client_prompts, issue.delegations], [2, 2], "client prompts and delegations stay apart");
    assert.equal(issue.sessions, 3);
    assert.equal(issue.review_threads, 2);
    assert.deepEqual(by_issue.none.prompts, { adam: 1 });
    assert.equal(by_issue.none.sessions, 1);
    assert.equal(totals.prompts, 5);
    assert.equal(totals.sessions, 3);
  });

  test("empty input yields empty aggregates", () => {
    assert.deepEqual(aggregateUsage([]), { by_issue: {}, totals: { agents: {}, prompts: 0, client_prompts: 0, delegations: 0, sessions: 0 } });
  });
});

describe("Agent time and issue attribution (issue #46)", () => {
  test("gaps up to 15 minutes count, longer gaps are pauses; no time is unknown", () => {
    const at = (min) => new Date(Date.UTC(2026, 9, 25, 8, min)).toISOString();
    assert.equal(activeMinutes([at(0), at(10), at(25), at(50), at(52)]), 10 + 15 + 2);
    assert.equal(activeMinutes([at(0)]), 0);
    assert.equal(activeMinutes([]), null);
    const { by_issue } = aggregateUsage([ev("adam", { event: "prompt", time: at(0) }), ev("claude-code", { time: at(5) })]);
    assert.deepEqual([by_issue["12"].active_minutes, by_issue["12"].first_at, by_issue["12"].last_at], [5, at(0), at(5)]);
  });

  test("the issue of a PR: closes, then refs, then the branch name", () => {
    assert.equal(issueOfPull({ closes: [30, 31], refs: [5], head_ref: "feature/7-x" }), 30);
    assert.equal(issueOfPull({ closes: [], refs: [30], head_ref: "feature/7-x" }), 30, "PR #45 of 2026-10-25 only said Refs #30");
    assert.equal(issueOfPull({ closes: [], refs: [], head_ref: "fix/46-mcr-views" }), 46);
    assert.equal(issueOfPull({ closes: [], refs: [], head_ref: "develop" }), null);
  });

  test("a review run without an issue counts for the issue of its PR; the branch issue wins", () => {
    const pulls = [{ number: 45, closes: [30] }, { number: 9, closes: [] }];
    const [viaPr, viaBranch, none, noClose] = attributeIssues([ev("codex", { issue: null, pr: 45 }), ev("codex", { issue: 12, pr: 45 }), ev("adam", { issue: null }), ev("codex", { issue: null, pr: 9 })], pulls);
    assert.deepEqual([viaPr.issue, viaPr.issue_via], [30, "pr"]);
    assert.deepEqual([viaBranch.issue, viaBranch.issue_via], [12, "branch"]);
    assert.deepEqual([none.issue, none.issue_via], [null, null]);
    assert.deepEqual([noClose.issue, noClose.issue_via], [null, null]);
  });
});
