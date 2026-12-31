import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { parseAiLogHead } from "../adapters/ailog.mjs";
import { readHistoryMetadata } from "../log-history-metadata.mjs";

const structured = (yaml = "session: s-1\nturn: 4\nissue: 781\nevent: prompt\ntokens:\n  input: 12\n  output: 5\n  private_count: 900", body = "body is not metadata") =>
  `# 2026-10-24 10:00:00 CEST · adam → codex\n\n\`\`\`yaml\n${yaml}\n\`\`\`\n\n${body}`;
const legacy = (header, body = "private body marker") => `# ${header}\n\n${body}`;
const BODY_CANARY_TEXT = "BODY-SECRET-CANARY-781-9f4c";

describe("historical log metadata", () => {
  test("structured records retain their existing normalized ID and token allowlist", () => {
    const text = structured();
    const old = parseAiLogHead(text, true, "ai-log/current.md");
    const result = readHistoryMetadata(text, true, "ai-log/current.md");
    assert.equal(result.kind, "event");
    assert.equal(result.legacy, false);
    assert.equal(result.event.id, old.event.id);
    assert.deepEqual(result.event.tokens, { input: 12, output: 5 });
    assert.equal(result.event.issue, 781);
  });

  test("legacy prompt, answer and agent-to-agent headers normalize from the first line", () => {
    const prompt = readHistoryMetadata(legacy("2026-10-24 10:00:00 CEST · adam → codex"), true, "a.md");
    const answer = readHistoryMetadata(legacy("2026-10-24 10:01:00 CEST · claude-code → adam (opus)"), true, "b.md");
    const message = readHistoryMetadata(legacy("2026-10-24 10:02:00 CEST · codex → claude-code"), true, "c.md");
    assert.deepEqual([prompt.event.event, answer.event.event, message.event.event], ["prompt", "answer", "legacy-message"]);
    assert.equal(answer.event.model, "opus");
    for (const item of [prompt, answer, message]) {
      assert.equal(item.event.session, null);
      assert.equal(item.event.issue, null);
      assert.equal(item.event.tokens, null);
    }
  });

  test("legacy IDs ignore file names and bodies, while exact metadata duplicates share IDs", () => {
    const first = readHistoryMetadata(legacy("2026-10-24 10:00:00 CEST · adam → codex", BODY_CANARY_TEXT), true, "one.md");
    const renamed = readHistoryMetadata(legacy("2026-10-24 10:00:00 CEST · adam → codex", "different beta secret"), true, "renamed.md");
    assert.equal(first.event.id, renamed.event.id);
    assert.equal(JSON.stringify(first).includes(BODY_CANARY_TEXT), false);
    assert.equal(JSON.stringify(first).includes("alpha"), false);
    assert.equal(JSON.stringify(first).includes("beta"), false);

    const structuredWithCanary = readHistoryMetadata(structured(undefined, BODY_CANARY_TEXT), true, "structured.md");
    const structuredWithChangedBody = readHistoryMetadata(structured(undefined, "a different body"), true, "renamed-structured.md");
    assert.equal(structuredWithCanary.event.id, structuredWithChangedBody.event.id);
    assert.equal(JSON.stringify(structuredWithCanary).includes(BODY_CANARY_TEXT), false);
  });

  test("timestamps without an accepted timezone and malformed dates are excluded", () => {
    assert.equal(readHistoryMetadata(legacy(" · adam → codex"), true, "missing-time.md").reason, "invalid_time");
    assert.equal(readHistoryMetadata(legacy("2026-10-24 10:00:00 · adam → codex"), true, "a.md").reason, "invalid_time");
    assert.equal(readHistoryMetadata(legacy("2026-02-31 10:00:00 CEST · adam → codex"), true, "b.md").reason, "invalid_time");
    assert.equal(readHistoryMetadata(legacy("adam → codex"), true, "c.md").reason, "unsupported_legacy");
    assert.equal(readHistoryMetadata(structured().replace("2026-10-24", "2026-02-31"), true, "structured-invalid-date.md").reason, "invalid_time");
  });

  test("negative, unsafe or nonnumeric metadata is rejected instead of normalized away", () => {
    for (const yaml of [
      "turn: -1\nevent: prompt",
      "issue: 9007199254740992\nevent: prompt",
      "tokens:\n  input: -3\nevent: answer",
      "tokens:\n  output: not-a-number\nevent: answer",
    ]) {
      assert.equal(readHistoryMetadata(structured(yaml), true, "invalid-number.md").reason, "unsafe_metadata", yaml);
    }
  });

  test("model metadata has a fixed length bound", () => {
    const longModel = "m".repeat(128);
    const text = structured().replace("adam → codex", `adam → codex (${longModel})`);
    assert.equal(readHistoryMetadata(text, true, "long-model.md").reason, "unsafe_metadata");
  });

  test("malformed and oversized headers have fixed skip reasons", () => {
    assert.equal(readHistoryMetadata("not a header\nbody", true, "a.md").reason, "malformed_header");
    assert.equal(readHistoryMetadata(`# ${"x".repeat(1100)}\nbody`, true, "b.md").reason, "oversized_header");
    assert.equal(readHistoryMetadata("# 2026-10-24 10:00:00 CEST · adam → codex\n\n```yaml\nsession: s", false, "c.md").reason, "oversized_header");
  });
});
