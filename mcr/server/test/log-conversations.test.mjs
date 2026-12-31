import { test } from "node:test";
import assert from "node:assert/strict";
import { parseAiLogHead } from "../adapters/ailog.mjs";
import { logPage } from "../routes/log.mjs";

function entry(file, sender, recipient, event, session, extra = "") {
  const head = `# 2026-12-10 14:31:00 CET · ${sender} → ${recipient} (unknown)\n\n\`\`\`yaml\nsession: ${session}\nturn: 1\nissue: 2075\nevent: ${event}\n${extra}\n\`\`\`\n`;
  return parseAiLogHead(head, true, `ai-log/${file}.md`).event;
}
const page = (events) => logPage(events, new URLSearchParams("scope=conversations&issue=2075")).events;

test("recorded delegation and answers yield one linked tree, including a GPU child session", () => {
  const root = entry("p", "adam", "codex", "prompt", "root");
  const sub = entry("sub", "codex", "subagent-editor", "subagent-prompt", "root", "child_thread: worker");
  const worker = entry("work", "adam", "codex", "prompt", "worker");
  const gpu = entry("gpu", "local-queue", "ollama", "prompt", "gpu", "parent_session: worker");
  const reply = entry("answer", "ollama", "local-queue", "answer", "gpu", "answers: gpu.md");
  assert.deepEqual(page([root, sub, worker, gpu, reply]).map((e) => [e.file, e.conversation.parent_id]),
    [["p.md", null], ["sub.md", root.id], ["work.md", sub.id], ["gpu.md", worker.id], ["answer.md", gpu.id]]);
});

test("ambiguous turns, missing targets and cycles remain standalone; identical issue does not establish a parent", () => {
  const a = entry("a", "adam", "codex", "prompt", "x", "parent_session: y");
  const b = entry("b", "adam", "codex", "prompt", "y", "parent_session: x");
  const dup = entry("dup", "adam", "codex", "prompt", "s", "seq: 1");
  const dup2 = entry("dup2", "adam", "codex", "prompt", "s", "seq: 2");
  const sub = entry("sub", "codex", "subagent-editor", "subagent-prompt", "s");
  const reply = entry("ans", "codex", "adam", "answer", "s", "answers: missing.md");
  const result = page([a, b, dup, dup2, sub, reply]);
  assert.equal(result.length, 6);
  assert.ok(result.every((e) => e.conversation.parent_id === null));
  assert.equal(result.find((e) => e.id === sub.id).conversation.relation, "Parent unavailable");
});

test("local agent conversation filter retains its incoming request and reply once each", () => {
  const request = { ...entry("req", "local-queue", "ollama", "prompt", "s"), agent: "other" };
  const reply = { ...entry("resp", "ollama", "local-queue", "answer", "s", "answers: req.md"), agent: "ollama" };
  const other = { ...entry("other", "adam", "codex", "prompt", "z"), agent: "human" };
  const events = logPage([request, reply, other], new URLSearchParams("scope=conversations&agent=ollama")).events;
  assert.deepEqual(events.map((e) => e.id), [request.id, reply.id]);
  assert.equal(events[1].conversation.parent_id, request.id);
});

test("cross-page relatives link to their filtered result pages without duplicating events", () => {
  const request = entry("origin", "human", "codex", "prompt", "source");
  const results = Array.from({ length: 60 }, (_, i) =>
    entry(`reply-${i}`, "codex", "human", "answer", "source", `answers: origin.md\nseq: ${i+1}`));
  const events = [request, ...results];
  const first = logPage(events, new URLSearchParams("scope=conversations")).events;
  const second = logPage(events, new URLSearchParams("scope=conversations&page=2")).events;
  assert.equal(first.length, 20);
  assert.equal(second.length, 20);
  assert.deepEqual(first[0].conversation.next_child, { id: second[0].id, page: 2 });
  assert.equal(second[0].conversation.parent_id, request.id);
  assert.equal(second[0].conversation.parent_page, 1);
  const small = logPage(events, new URLSearchParams("scope=conversations&size=7&page=2"));
  assert.equal(small.events.length, 7);
  assert.equal(small.pages, 9);
  assert.equal(small.events[0].conversation.parent_page, 1);
  assert.equal(logPage(events, new URLSearchParams("size=500")).size, 20);
});

test("an explicit dispatch request names the exact prompt in a multi-prompt session", () => {
  const origin = entry("source", "human", "codex", "prompt", "same");
  const another = entry("another", "human", "codex", "prompt", "same", "seq: 2");
  const dispatch = entry("dispatch", "local-queue", "gpu-runner", "prompt", "dispatch", "parent_request: source.md");
  assert.equal(page([origin, another, dispatch]).find(e => e.id === dispatch.id).conversation.parent_id, origin.id);
  const filtered = logPage([origin, another, dispatch], new URLSearchParams("scope=conversations&agent=other")).events;
  const crossFilter = filtered.find(e => e.id === dispatch.id).conversation;
  assert.equal(crossFilter.relation, "Parent outside filter");
  assert.equal(crossFilter.parent_id, origin.id);
  assert.equal(crossFilter.parent_page, 1);
  assert.ok(crossFilter.outside_filter);
});


test("narrowing an issue filter never turns an ambiguous parent session into a verified link", () => {
  const first = entry("first", "human", "planner", "prompt", "shared");
  const second = { ...entry("second", "human", "planner", "prompt", "shared", "seq: 2"), issue: 99 };
  const gpu = entry("gpu", "local-queue", "ollama", "prompt", "gpu", "parent_session: shared");
  const result = page([first, second, gpu]);
  assert.equal(result.find(e => e.id === gpu.id).conversation.parent_id, null);
  assert.equal(result.find(e => e.id === gpu.id).conversation.relation, "Parent unavailable");
});
