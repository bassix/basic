// Tests for the ai-log reader (ailog-parse, ailog-dedup, ailog-limits): fixtures are created in the temp directory, never in the repository.
import { after, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readAiLog } from "../adapters/ailog.mjs";
import { SourceState } from "../source-state.mjs";

const CANARY = "CANARY-BODY-7f3a";
const roots = [];
let root;
let dir;

function freshRoot() {
  const made = mkdtempSync(join(tmpdir(), "mcr-ailog-"));
  roots.push(made);
  mkdirSync(join(made, "ai-log"));
  return made;
}

function entry(name, header, yaml, body = `Text ${CANARY}`) {
  const block = yaml === null ? "" : `\n\`\`\`yaml\n${yaml}\n\`\`\`\n`;
  writeFileSync(join(dir, name), `# ${header}\n${block}\n${body}\n`);
}

const base = "session: s-1\nturn: 1\nissue: 12\nevent: prompt";

beforeEach(() => {
  root = freshRoot();
  dir = join(root, "ai-log");
});
after(() => {
  for (const made of roots) rmSync(made, { recursive: true, force: true });
});

describe("Header line", () => {
  test("CEST and CET yield an offset, model after sender or recipient, (unknown) and missing zone", async () => {
    entry("20261024-220156-a-b.md", "2026-10-24 22:01:56 CEST · codex → claude-code (gpt-6.1-sol)", base);
    entry("20260105-100000-a-b.md", "2026-01-05 10:00:00 CET · claude-code (opus) → adam", "session: s-2\nturn: 1\nevent: answer");
    entry("20261024-100000-a-b.md", "2026-10-24 10:00:00 CEST · adam → claude-code (unknown)", "session: s-3\nturn: 1\nevent: prompt");
    entry("20261024-110000-a-b.md", "20261024-110000 Europe/Berlin · adam → codex", "session: s-4\nturn: 1\nevent: prompt");
    entry("20261024-120000-a-b.md", "2026-10-24 12:00 UTC · adam → codex", "session: s-5\nturn: 1\nevent: prompt");
    const { events, quality } = await readAiLog({ root });
    const bySession = Object.fromEntries(events.map((e) => [e.session, e]));
    assert.equal(bySession["s-1"].time, "2026-10-24T22:01:56+02:00");
    assert.equal(bySession["s-1"].model, "gpt-6.1-sol");
    assert.equal(bySession["s-1"].sender, "codex");
    assert.equal(bySession["s-2"].time, "2026-01-05T10:00:00+01:00");
    assert.equal(bySession["s-2"].model, "opus");
    assert.equal(bySession["s-2"].sender, "claude-code");
    assert.equal(bySession["s-3"].model, null);
    assert.equal(bySession["s-4"].time, null);
    assert.equal(bySession["s-4"].time_known, false);
    assert.equal(bySession["s-5"].time, null);
    assert.equal(quality.unknown_time, 2);
    // known times ascending, unknown ones last
    assert.deepEqual(events.map((e) => e.session), ["s-2", "s-3", "s-1", "s-4", "s-5"]);
  });

  test("fields are typed: integers, tokens numeric only, issue null", async () => {
    entry(
      "20261024-220156-a-b.md",
      "2026-10-24 22:01:56 CEST · codex → claude-code",
      'session: s-1\nturn: 2\nissue: null\nevent: review\nseq: 3\nrole: review-pr\nthread: t-1\npr: 8\nverdict: "APPROVE"\ntokens:\n  input: 10\n  output: 5\n  cached_input: 7\n  extra: "x"',
    );
    const { events } = await readAiLog({ root });
    assert.equal(events[0].issue, null);
    assert.equal(events[0].turn, 2);
    assert.equal(events[0].pr, 8);
    assert.equal(events[0].verdict, "APPROVE");
    assert.deepEqual(events[0].tokens, { input: 10, output: 5, cached_input: 7 });
  });
});

describe("File kinds and limits (ailog-limits)", () => {
  test("legacy log without YAML is not an event, malformed YAML is counted", async () => {
    entry("20261024-100000-a-b.md", "2026-10-24 10:00:00 CEST · adam → codex", null);
    entry("20261024-100100-a-b.md", "2026-10-24 10:01:00 CEST · adam → codex", "session: s-1\n- List\nevent: prompt");
    entry("20261024-100200-a-b.md", "2026-10-24 10:02:00 CEST · adam → codex", 'session: "open\nevent: prompt');
    writeFileSync(join(dir, "20261024-100300-a-b.md"), "no header\n\n```yaml\nsession: s\nevent: prompt\n```\n");
    entry("20261024-100400-a-b.md", "2026-10-24 10:04:00 CEST · adam → codex", base);
    const { events, quality } = await readAiLog({ root });
    assert.equal(events.length, 1);
    assert.equal(quality.files, 5);
    assert.equal(quality.legacy, 1);
    assert.equal(quality.malformed, 3);
  });

  test("YAML outside the window is truncated, large file with a matching header is read", async () => {
    entry("20261024-100000-a-b.md", "2026-10-24 10:00:00 CEST · adam → codex", `${base}\nnotiz: ${"x".repeat(600)}`);
    entry("20261024-100100-a-b.md", "2026-10-24 10:01:00 CEST · adam → codex", "session: s-2\nevent: prompt", "y".repeat(5000));
    const { events, quality } = await readAiLog({ root, maxHeadBytes: 512 });
    assert.equal(quality.truncated, 1);
    assert.equal(quality.malformed, 0);
    assert.deepEqual(events.map((e) => e.session), ["s-2"]);
  });

  test("unclosed block in a fully read file is malformed", async () => {
    writeFileSync(join(dir, "20261024-100000-a-b.md"), "# 2026-10-24 10:00:00 CEST · adam → codex\n\n```yaml\nsession: s\n");
    const { events, quality } = await readAiLog({ root });
    assert.equal(events.length, 0);
    assert.equal(quality.malformed, 1);
    assert.equal(quality.truncated, 0);
  });

  test("maxFiles processes only the newest files and reports the rest", async () => {
    for (const n of [1, 2, 3, 4, 5]) entry(`2026102${n}-100000-a-b.md`, `2026-10-2${n} 10:00:00 CEST · adam → codex`, `session: s-${n}\nevent: prompt`);
    const { events, quality } = await readAiLog({ root, maxFiles: 2 });
    assert.deepEqual(events.map((e) => e.session), ["s-4", "s-5"]);
    assert.equal(quality.files, 2);
    assert.equal(quality.truncated_files, 3);
  });

  test("multiple bounded read batches preserve event order, malformed counts and deduplication", async () => {
    for (let index = 0; index < 35; index++) {
      const second = String(index).padStart(2, "0");
      entry(`event-${second}.md`, `2026-10-24 10:00:${second} CEST · adam → codex`, `session: s-${index}\nevent: prompt`);
    }
    entry("event-02-copy.md", "2026-10-24 10:00:02 CEST · adam → codex", "session: s-2\nevent: prompt");
    entry("event-malformed.md", "2026-10-24 10:00:59 CEST · adam → codex", "session: broken\n- not supported");

    const first = await readAiLog({ root });
    const second = await readAiLog({ root });
    assert.equal(first.events.length, 35);
    assert.equal(first.quality.files, 37);
    assert.equal(first.quality.malformed, 1);
    assert.equal(first.quality.duplicates, 1);
    assert.deepEqual(first.events.map((event) => event.session), Array.from({ length: 35 }, (_, index) => `s-${index}`));
    assert.deepEqual(second.events.map((event) => event.id), first.events.map((event) => event.id));
    assert.equal(second.quality.duplicates, first.quality.duplicates);
  });

  test("symlinks, subdirectories and non-md files are ignored", async () => {
    entry("20261024-100000-a-b.md", "2026-10-24 10:00:00 CEST · adam → codex", base);
    writeFileSync(join(root, "extern.md"), "# x · a → b\n\n```yaml\nsession: x\nevent: prompt\n```\n");
    symlinkSync(join(root, "extern.md"), join(dir, "20261024-100100-link.md"));
    mkdirSync(join(dir, "sub.md"));
    writeFileSync(join(dir, "note.txt"), "x");
    const { events, quality } = await readAiLog({ root });
    assert.equal(events.length, 1);
    assert.equal(quality.files, 1);
  });

  test("errors reading the directory do not name an absolute path", async () => {
    await assert.rejects(readAiLog({ root: join(root, "missing") }), (error) => {
      assert.match(error.message, /^ai-log unreadable: ENOENT$/);
      assert.ok(!error.message.includes(root));
      return true;
    });
    await assert.rejects(readAiLog({ root, dir: "../x" }), /unreadable/);
    await assert.rejects(readAiLog({ root: "relative" }), /unreadable/);
  });
});

describe("Stable IDs and duplicates (ailog-dedup)", () => {
  test("same content under two file names yields one event, re-reading yields the same IDs", async () => {
    entry("20261024-100000-adam-codex.md", "2026-10-24 10:00:00 CEST · adam → codex", base);
    entry("20261024-100000-adam-codex-renamed.md", "2026-10-24 10:00:00 CEST · adam → codex", base);
    const first = await readAiLog({ root });
    const second = await readAiLog({ root });
    assert.equal(first.events.length, 1);
    assert.equal(first.quality.duplicates, 1);
    assert.deepEqual(second.events.map((e) => e.id), first.events.map((e) => e.id));
    assert.deepEqual(second.quality, first.quality);
    assert.equal(second.signature, first.signature);
    assert.match(first.events[0].id, /^[0-9a-f]{24}$/);
  });

  test("the ID does not depend on the file name", async () => {
    entry("20261024-100000-a.md", "2026-10-24 10:00:00 CEST · adam → codex", base);
    const one = await readAiLog({ root });
    const other = freshRoot();
    mkdirSync(join(other, "ai-log"), { recursive: true });
    writeFileSync(join(other, "ai-log", "totally-different.md"), `# 2026-10-24 10:00:00 CEST · adam → codex\n\n\`\`\`yaml\n${base}\n\`\`\`\n`);
    const two = await readAiLog({ root: other });
    assert.equal(one.events[0].id, two.events[0].id);
  });

  test("wrapper review arrays parse and keep deterministic IDs across renaming and rereading", async () => {
    const header = "2026-10-24 10:00:00 CEST · codex → claude-code";
    const yaml = 'session: s-1\nturn: 1\nevent: review\nblocker_ids: []\nfinding_ids: ["F-1@mcr/server/a.mjs", "F-2@mcr/server/b.mjs"]';
    entry("review.md", header, yaml);
    const first = await readAiLog({ root });
    const id = first.events[0].id;
    writeFileSync(join(dir, "renamed.md"), `# ${header}\n\n\`\`\`yaml\n${yaml}\n\`\`\`\n`);
    const second = await readAiLog({ root });
    assert.equal(first.events.length, 1);
    assert.equal(first.quality.malformed, 0);
    assert.equal(second.events[0].id, id);
    assert.equal(second.quality.duplicates, 1);
    assert.equal((await readAiLog({ root })).events[0].id, id);
  });

  test("different JSON string arrays produce different event IDs", async () => {
    const header = "2026-10-24 10:00:00 CEST · codex → claude-code";
    entry("one.md", header, 'session: s-1\nevent: review\nfinding_ids: ["F-1@path"]');
    entry("two.md", header, 'session: s-1\nevent: review\nfinding_ids: ["F-2@path"]');
    const { events, quality } = await readAiLog({ root });
    assert.equal(events.length, 2);
    assert.notEqual(events[0].id, events[1].id);
    assert.equal(quality.malformed, 0);
  });

  test("identical header under a different file name (hook and wrapper) counts once", async () => {
    entry("20261024-100000-codex-claude-code.md", "2026-10-24 10:00:00 CEST · codex → claude-code", "session: s\nturn: 1\nissue: 2\nevent: answer\nseq: 1");
    entry("20261024-100000-codex-claude-code-2.md", "2026-10-24 10:00:00 CEST · codex → claude-code", "session: s\nturn: 1\nissue: 2\nevent: answer\nseq: 1");
    entry("20261024-100002-codex-claude-code.md", "2026-10-24 10:00:02 CEST · codex → claude-code", "session: s\nturn: 1\nissue: 2\nevent: answer\nseq: 2");
    const { events, quality } = await readAiLog({ root });
    assert.equal(events.length, 2);
    assert.equal(quality.duplicates, 1);
    assert.equal(quality.ambiguous, 0);
  });

  test("rejects malformed, nested, non-string and oversized JSON arrays", async () => {
    const invalid = [
      '["unterminated]',
      '["ok",]',
      '["nested", ["value"]]',
      '["object", {"value":"x"}]',
      '["number", 2]',
      `[${Array.from({ length: 129 }, (_, index) => JSON.stringify(`F-${index}`)).join(",")}]`,
      '!include something.yml',
    ];
    for (const [index, scalar] of invalid.entries()) {
      entry(`${index}.md`, `2026-10-24 10:00:0${index} CEST · codex → claude-code`, `session: s-${index}\nevent: review\nfinding_ids: ${scalar}`);
    }
    const { events, quality } = await readAiLog({ root });
    assert.equal(events.length, 0);
    assert.equal(quality.malformed, invalid.length);
  });

  test("same key with a differing header is an ambiguity, not a duplicate", async () => {
    entry("20261024-100000-codex-claude-code.md", "2026-10-24 10:00:00 CEST · codex → claude-code", "session: s\nturn: 1\nevent: answer\nseq: 1");
    entry("20261024-100001-codex-claude-code.md", "2026-10-24 10:00:01 CEST · codex → claude-code", "session: s\nturn: 1\nevent: answer\nseq: 1");
    const { events, quality } = await readAiLog({ root });
    assert.equal(events.length, 2);
    assert.equal(quality.duplicates, 0);
    assert.equal(quality.ambiguous, 2);
  });

  test("different messages of the same session without turn and seq stay two events", async () => {
    entry("20261024-214300-claude-code-codex.md", "2026-10-24 21:43:00 CEST · claude-code → codex (planning session)", "session: webapp-bc\nissue: 2\nevent: prompt");
    entry("20261024-222500-claude-code-codex.md", "2026-10-24 22:25:00 CEST · claude-code → codex (planning session)", "session: webapp-bc\nissue: 2\nevent: prompt");
    const { events, quality } = await readAiLog({ root });
    assert.equal(events.length, 2);
    assert.notEqual(events[0].id, events[1].id);
    assert.equal(quality.duplicates, 0);
  });

  test("supersede reference without a target is counted", async () => {
    entry("20261024-100000-wrapper.md", "2026-10-24 10:00:00 CEST · codex → claude-code", "session: s\nturn: 1\nevent: review\nsupersedes_hook_entry: 20261024-095959-does-not-exist.md");
    const { events, quality } = await readAiLog({ root });
    assert.equal(events.length, 1);
    assert.equal(quality.unresolved_supersedes, 1);
  });

  test("without session the ID consists of time, event and role", async () => {
    entry("20261024-100000-a-b.md", "2026-10-24 10:00:00 CEST · adam → codex", "event: prompt");
    entry("20261024-100001-a-b.md", "2026-10-24 10:00:01 CEST · adam → codex", "event: prompt");
    const { events, quality } = await readAiLog({ root });
    assert.equal(events.length, 2);
    assert.equal(quality.duplicates, 0);
  });

  test("supersedes_hook_entry removes the referenced entry (with and without .md, also by ID)", async () => {
    entry("20261024-100000-hook.md", "2026-10-24 10:00:00 CEST · claude-code → adam", "session: s\nturn: 1\nevent: answer\nseq: 1");
    entry("20261024-100100-hook.md", "2026-10-24 10:01:00 CEST · claude-code → adam", "session: s\nturn: 2\nevent: answer");
    entry("20261024-100200-hook.md", "2026-10-24 10:02:00 CEST · claude-code → adam", "session: s\nturn: 3\nevent: answer");
    entry("20261024-100300-wrapper.md", "2026-10-24 10:03:00 CEST · claude-code → adam", "session: s\nturn: 9\nevent: answer\nsupersedes_hook_entry: 20261024-100000-hook.md");
    entry("20261024-100400-wrapper.md", "2026-10-24 10:04:00 CEST · claude-code → adam", "session: s\nturn: 10\nevent: answer\nsupersedes_hook_entry: ai-log/20261024-100100-hook");
    const { events: before } = await readAiLog({ root });
    const target = before.find((e) => e.turn === 3).id;
    entry("20261024-100500-wrapper.md", "2026-10-24 10:05:00 CEST · claude-code → adam", `session: s\nturn: 11\nevent: answer\nsupersedes_hook_entry: ${target}`);
    const { events, quality } = await readAiLog({ root });
    assert.deepEqual(events.map((e) => e.turn), [9, 10, 11]);
    assert.equal(quality.superseded, 3);
  });
});

describe("Output (security)", () => {
  test("result contains neither absolute path nor body text, files are relative", async () => {
    entry("20261024-100000-a-b.md", "2026-10-24 10:00:00 CEST · adam → codex", base);
    entry("20261024-100100-a-b.md", "2026-10-24 10:01:00 CEST · adam → codex", null);
    const result = await readAiLog({ root });
    const json = JSON.stringify(result);
    assert.ok(!json.includes(root));
    assert.ok(!json.includes(CANARY));
    assert.ok(!json.includes("/Users/canary"));
    assert.equal(result.events[0].file, "ai-log/20261024-100000-a-b.md");
  });

  test("HTML in a scalar is preserved literally and does not disturb reading", async () => {
    entry("20261024-100000-a-b.md", "2026-10-24 10:00:00 CEST · adam → codex", `${base}\nrole: <script>alert(1)</script>`);
    const { events, quality } = await readAiLog({ root });
    assert.equal(events[0].role, "<script>alert(1)</script>");
    assert.equal(quality.malformed, 0);
  });

  test("generation identifiers stay internal and never appear on readAiLog events (R-51-17)", async () => {
    entry(
      "20261024-100200-agy-adam.md",
      "2026-10-24 10:02:00 CEST · agy → adam (gemini-2.5-pro)",
      `${base}\nrequest_id: req-canary-internal\ncascade_id: cas-canary-internal\nstep: 4`,
    );
    const result = await readAiLog({ root });
    const json = JSON.stringify(result);
    assert.equal(json.includes("req-canary-internal"), false);
    assert.equal(json.includes("cas-canary-internal"), false);
    assert.equal(Object.hasOwn(result.events[0], "request_id"), false);
    assert.equal(Object.hasOwn(result.events[0], "cascade_id"), false);
    assert.equal(Object.hasOwn(result.events[0], "step"), false);
  });
});

describe("Adapter: rotation and long-unchanged state (AK-51-08)", async () => {
  const { createAilogAdapter, QUIET_AFTER_MS } = await import("../adapters/ailog.mjs");
  const { unlinkSync } = await import("node:fs");
  function project() {
    const root = mkdtempSync(join(tmpdir(), "mcr-ailog-adapter-"));
    roots.push(root);
    mkdirSync(join(root, "ai-log"));
    const write = (name, time, yaml) => writeFileSync(join(root, "ai-log", name), `# 2026-10-24 ${time} CEST · adam → claude-code\n\n\`\`\`yaml\n${yaml}\n\`\`\`\n`);
    return { root, write };
  }

  test("removed files lower the counter only with a note, which stays until the next change", async () => {
    const { root, write } = project();
    write("a.md", "10:00:00", "session: s\nturn: 1\nevent: prompt");
    write("b.md", "10:01:00", "session: s\nturn: 2\nevent: prompt");
    let now = new Date("2026-10-24T08:00:00Z");
    const adapter = createAilogAdapter({ root, clock: () => now });
    assert.equal((await adapter.run()).data.events.length, 2);
    unlinkSync(join(root, "ai-log", "a.md"));
    const afterRemoval = await adapter.run();
    assert.equal(afterRemoval.data.events.length, 1);
    assert.ok(afterRemoval.notes.some((note) => note.includes("1 entries removed since the previous state")));
    assert.equal(afterRemoval.data.quality.removed_since_last, 1);
    now = new Date(now.getTime() + 30000);
    assert.ok((await adapter.run()).notes.some((note) => note.includes("removed")), "note stays without a new change");
    write("c.md", "10:02:00", "session: s\nturn: 3\nevent: prompt");
    const afterNew = await adapter.run();
    assert.ok(!afterNew.notes.some((note) => note.includes("removed")));
  });

  test("a long-unchanged state produces exactly one constant note", async () => {
    const { root, write } = project();
    write("a.md", "10:00:00", "session: s\nturn: 1\nevent: prompt");
    let now = new Date("2026-10-24T08:00:00Z");
    const adapter = createAilogAdapter({ root, clock: () => now });
    assert.ok(!(await adapter.run()).notes.some((note) => note.includes("no change")));
    now = new Date(now.getTime() + QUIET_AFTER_MS);
    const quiet = await adapter.run();
    const note = quiet.notes.find((n) => n.includes("no change in the log since 2026-10-24T08:00:00.000Z"));
    assert.ok(note);
    now = new Date(now.getTime() + 60000);
    assert.deepEqual((await adapter.run()).notes, quiet.notes, "same note, no new revision");
  });

  test("file limit alone stays fresh and keeps its note about older files", async () => {
    const { root, write } = project();
    for (const n of [1, 2, 3, 4]) write(`2026102${n}-100000-a-b.md`, "10:00:00", `session: s-${n}\nevent: prompt`);
    const now = new Date("2026-10-24T08:00:00Z");
    const result = await createAilogAdapter({ root, maxFiles: 2, clock: () => now }).run();
    assert.equal(result.partial, false);
    assert.equal(result.data.quality.truncated_files, 2);
    assert.ok(result.notes.includes("File limit: 2 older files not read"));
    const state = new SourceState("ailog", 30, 20000);
    state.recordSuccess(result, now);
    assert.equal(state.status(now), "fresh");
  });

  test("a file whose header exceeds maxHeadBytes is still partial", async () => {
    const { root, write } = project();
    write("20261024-100000-a-b.md", "10:00:00", `session: s-1\nevent: prompt\nnote: ${"x".repeat(600)}`);
    write("20261024-100100-a-b.md", "10:01:00", "session: s-2\nevent: prompt");
    const now = new Date("2026-10-24T08:00:00Z");
    const result = await createAilogAdapter({ root, maxHeadBytes: 512, clock: () => now }).run();
    assert.equal(result.partial, true);
    assert.equal(result.data.quality.truncated, 1);
    assert.ok(result.notes.includes("1 headers larger than the read limit"));
    const state = new SourceState("ailog", 30, 20000);
    state.recordSuccess(result, now);
    assert.equal(state.status(now), "partial");
  });

  test("an unreadable file makes the source partial and a failed listing still rejects", async (t) => {
    const { root, write } = project();
    await assert.rejects(() => createAilogAdapter({ root: join(root, "missing") }).run(), (error) => error.code === "ENOENT");
    write("20261024-100000-a-b.md", "10:00:00", "session: s-1\nevent: prompt");
    const unreadable = join(root, "ai-log", "20261024-100100-a-b.md");
    write("20261024-100100-a-b.md", "10:01:00", "session: s-2\nevent: prompt");
    const now = new Date("2026-10-24T08:00:00Z");
    chmodSync(unreadable, 0o000);
    try {
      const result = await createAilogAdapter({ root, clock: () => now }).run();
      if (result.data.quality.unreadable === 0 && process.getuid?.() === 0) {
        t.skip("current process can read a mode-000 file");
        return;
      }
      assert.equal(result.data.quality.unreadable, 1);
      assert.equal(result.data.quality.malformed, 0);
      assert.equal(result.partial, true);
      assert.ok(result.notes.includes("1 files could not be read"));
      const state = new SourceState("ailog", 30, 20000);
      state.recordSuccess(result, now);
      assert.equal(state.status(now), "partial");
    } finally {
      chmodSync(unreadable, 0o600);
    }
  });

  test("a malformed header is a finding with a note, not partial", async () => {
    const { root, write } = project();
    write("20261024-100000-a-b.md", "10:00:00", "session: s-1\nevent: prompt");
    write("20261024-100100-a-b.md", "10:01:00", "session: s-2\n- bad");
    const now = new Date("2026-10-24T08:00:00Z");
    const result = await createAilogAdapter({ root, clock: () => now }).run();
    assert.equal(result.partial, false);
    assert.equal(result.data.quality.malformed, 1);
    assert.equal(result.data.quality.unreadable, 0);
    assert.ok(result.notes.includes("1 malformed headers"));
    const state = new SourceState("ailog", 30, 20000);
    state.recordSuccess(result, now);
    assert.equal(state.status(now), "fresh");
  });
});

describe("Head cache", () => {
  test("a second read with a heads Map returns deep-equal results and skips re-reading unchanged files", async () => {
    entry("20261024-100000-a-b.md", "2026-10-24 10:00:00 CEST · adam → codex", base);
    entry("20261024-100100-a-b.md", "2026-10-24 10:01:00 CEST · adam → codex", null);
    entry("20261024-100200-a-b.md", "2026-10-24 10:02:00 CEST · adam → codex", "session: s-2\n- bad");
    const heads = new Map();

    const first = await readAiLog({ root, heads });
    assert.equal(heads.has("20261024-100000-a-b.md"), true);
    assert.equal(heads.has("20261024-100100-a-b.md"), true);
    assert.equal(heads.has("20261024-100200-a-b.md"), false);

    const second = await readAiLog({ root, heads });
    assert.deepEqual(second.events, first.events);
    assert.deepEqual(second.quality, first.quality);
    assert.equal(second.signature, first.signature);

    const cached = heads.get("20261024-100000-a-b.md");
    const marked = { ...cached.parsed, event: { ...cached.parsed.event, role: "from-heads-cache" } };
    heads.set("20261024-100000-a-b.md", { stamp: cached.stamp, parsed: marked });

    const third = await readAiLog({ root, heads });
    assert.equal(third.events[0].role, "from-heads-cache");
  });

  test("a changed file is read again and updates the heads Map", async () => {
    const name = "20261024-100000-a-b.md";
    entry(name, "2026-10-24 10:00:00 CEST · adam → codex", `${base}\nrole: initial`);
    utimesSync(join(dir, name), new Date(1_700_000_000_000), new Date(1_700_000_000_000));
    const heads = new Map();

    const first = await readAiLog({ root, heads });
    assert.equal(first.events[0].role, "initial");

    const cached = heads.get(name);
    heads.set(name, { stamp: cached.stamp, parsed: { ...cached.parsed, event: { ...cached.parsed.event, role: "stale-cache" } } });

    entry(name, "2026-10-24 10:00:00 CEST · adam → codex", `${base}\nrole: updated`);
    utimesSync(join(dir, name), new Date(1_700_000_005_000), new Date(1_700_000_005_000));

    const second = await readAiLog({ root, heads });
    assert.equal(second.events[0].role, "updated");
    assert.equal(heads.get(name).parsed.event.role, "updated");
    assert.notEqual(heads.get(name).stamp, cached.stamp);
  });

  test("a removed file is evicted from the heads Map", async () => {
    entry("20261024-100000-a-b.md", "2026-10-24 10:00:00 CEST · adam → codex", "session: s-1\nturn: 1\nevent: prompt");
    entry("20261024-100100-a-b.md", "2026-10-24 10:01:00 CEST · adam → codex", "session: s-2\nturn: 1\nevent: prompt");
    utimesSync(dir, new Date(1_700_000_000_000), new Date(1_700_000_000_000));
    const heads = new Map();

    await readAiLog({ root, heads });
    assert.equal(heads.size, 2);

    unlinkSync(join(dir, "20261024-100000-a-b.md"));
    utimesSync(dir, new Date(1_700_000_005_000), new Date(1_700_000_005_000));

    const afterRemoval = await readAiLog({ root, heads });
    assert.equal(afterRemoval.events.length, 1);
    assert.equal(heads.has("20261024-100000-a-b.md"), false);
    assert.equal(heads.has("20261024-100100-a-b.md"), true);
    assert.equal(heads.size, 1);
  });
});

describe("Day folders beside the older layout (issue 2704)", () => {
  test("moving entries into their day folders changes neither events, files, quality nor signature", async () => {
    entry("20261023-100000-a-b.md", "2026-10-23 10:00:00 CEST · adam → codex", "session: s-1\nturn: 1\nevent: prompt");
    entry("20261024-100000-a-b.md", "2026-10-24 10:00:00 CEST · codex → adam", "session: s-1\nturn: 1\nevent: answer");
    const flat = await readAiLog({ root });
    mkdirSync(join(dir, "2026", "10", "23"), { recursive: true });
    renameSync(join(dir, "20261023-100000-a-b.md"), join(dir, "2026", "10", "23", "20261023-100000-a-b.md"));
    const mixed = await readAiLog({ root });
    assert.deepEqual(mixed, flat);
    renameSync(dir, join(root, "volume"));
    symlinkSync(join(root, "volume"), dir);
    assert.deepEqual((await readAiLog({ root })).events, mixed.events, "the log folder as a link");
    unlinkSync(dir);
    renameSync(join(root, "volume"), dir);
    assert.deepEqual(mixed.events.map((e) => e.file), ["ai-log/20261023-100000-a-b.md", "ai-log/20261024-100000-a-b.md"]);
    const newest = await readAiLog({ root, maxFiles: 1 });
    assert.equal(newest.quality.truncated_files, 1);
    assert.equal(newest.events[0].file, "ai-log/20261024-100000-a-b.md");
  });
});

describe("Links are no entries (issue 2704)", () => {
  test("a link to an entry outside is not read, at the top or in a day folder", async () => {
    const day = join(dir, "2026", "10", "24");
    mkdirSync(day, { recursive: true });
    const canary = join(root, "canary.md");
    writeFileSync(canary, "# 2026-10-24 10:00:00 CEST · adam → codex\n\n```yaml\nsession: canary\nevent: prompt\n```\n");
    symlinkSync(canary, join(dir, "20261024-100000-a-b.md"));
    symlinkSync(canary, join(day, "20261024-110000-a-b.md"));
    const { events, quality } = await readAiLog({ root });
    assert.deepEqual([events.length, quality.files, quality.truncated_files], [0, 0, 0]);
  });
});
