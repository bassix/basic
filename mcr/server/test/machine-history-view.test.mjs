import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { formatInterval } from "../../frontend/scripts/lib/format.js";
import { sourceText } from "../../frontend/scripts/views/freshness.js";
import { renderMachine, usageHistoryText } from "../../frontend/scripts/views/machine.js";

describe("machine usage history coverage", () => {
  test("without an archive, usage is clearly limited to the recent collector window", () => {
    const note = usageHistoryText(null);
    assert.match(note, /recent collector window only/);
    assert.match(note, /no historical archive report is available/);
    assert.match(note, /recorded dated metadata; missing usage is not estimated/);
  });

  test("complete coverage shows actual dates, event counts and the exact archive note", () => {
    const historyNote = "history backfilled from logs on 2026-11-07; 2 files skipped (invalid_time: 2)";
    const note = usageHistoryText({ complete: true, first_day: "2026-10-23", last_day: "2026-11-07", events: 912, skipped_files: 2, note: historyNote });
    assert.match(note, /2026-10-23–2026-11-07/);
    assert.match(note, /912 recorded events/);
    assert.ok(note.includes(historyNote));
    assert.match(note, /Archive import complete/);
    assert.match(note, /Usage rows cover the durable metadata archive/);
    assert.doesNotMatch(note, /recent collector window/);
    assert.match(note, /missing usage is not estimated/);
  });

  test("incomplete imports and errors stay explicit", () => {
    const partial = usageHistoryText({ complete: false, first_day: "2026-10-23", last_day: "2026-11-07", events: 40, skipped_files: 1, note: "History import in progress: 40 of 50 files" });
    assert.match(partial, /Archive import incomplete/);
    assert.match(partial, /History import in progress: 40 of 50 files/);
    const failed = usageHistoryText({ complete: false, events: 40, skipped_files: 0, error: "synthetic failure" });
    assert.match(failed, /Archive import error/);
    assert.doesNotMatch(failed, /synthetic failure/);
  });

  test("sanitized agy source state and diagnostics surface in Machine sources and usage history without leaking content (#2298)", () => {
    const diagnostics = [
      { source: "agy", file_hash: "1122334455667788", reason: "missing_gen_metadata_table", count: 1 },
      { source: "agy", file_hash: "8877665544332211", reason: "unreadable_blob", count: 3 },
    ];
    const note = usageHistoryText({
      complete: true, first_day: "2026-12-15", last_day: "2026-12-15", events: 5, skipped_files: 0, note: "ok",
      token_source_diagnostics: diagnostics,
    });
    assert.match(note, /Token source diagnostics:/);
    assert.match(note, /missing_gen_metadata_table \(1, file 1122334455667788\)/);
    assert.match(note, /unreadable_blob \(3, file 8877665544332211\)/);

    function fakeEl(tag) {
      const n = { tag, children: [], dataset: {}, attributes: {}, className: "", textContent: "" };
      n.setAttribute = (k, v) => {
        n.attributes[k] = String(v);
        if (k.startsWith("data-")) n.dataset[k.slice(5)] = String(v);
      };
      n.append = (...c) => n.children.push(...c);
      n.replaceChildren = (...c) => (n.children = c);
      n.remove = () => {};
      return n;
    }
    const textOf = (node) => (node.textContent ?? "") + (node.children ?? []).map((c) => (typeof c === "object" ? textOf(c) : String(c))).join(" ");
    const elements = new Map(["source-table", "machine-summary", "usage-history", "usage-coverage-summary", "usage-cache"].map((id) => [id, fakeEl("div")]));
    globalThis.document = {
      createElement: fakeEl,
      createTextNode: (text) => ({ textContent: String(text) }),
      getElementById: (id) => elements.get(id) ?? null,
    };
    renderMachine({
      freshness: { sources: [{ id: "ailog", status: "fresh", last_success_at: "2026-12-15T10:00:00Z", notes: [] }] },
      snapshot: {
        metrics: {},
        objects: {
          log_history: { complete: true, first_day: "2026-12-15", last_day: "2026-12-15", events: 5, skipped_files: 0, note: "ok", token_source_diagnostics: diagnostics },
          token_sources: {
            agy: { connected: false, has_imported: true, state: "not connected", status: "not connected now" },
            diagnostics,
          },
        },
      },
    }, Date.parse("2026-12-15T10:00:10Z"));
    const sourceTableText = textOf(elements.get("source-table"));
    assert.match(sourceTableText, /agy \(Gemini\)/);
    assert.match(sourceTableText, /not connected now/);
    assert.match(sourceTableText, /missing_gen_metadata_table \(1, file 1122334455667788\)/);
    assert.match(sourceTableText, /unreadable_blob \(3, file 8877665544332211\)/);
  });

  test("source age shows its interval when interval_s is present and omits it otherwise", () => {
    assert.equal(formatInterval(30), "every 30 s");
    assert.equal(formatInterval(60), "every 1 min");
    assert.equal(formatInterval(90), "every 90 s");
    assert.equal(formatInterval(300), "every 5 min");
    assert.equal(formatInterval(3600), "every 1 h");
    assert.equal(formatInterval(null), null);
    assert.equal(formatInterval(undefined), null);
    assert.equal(formatInterval(0), null);

    const now = Date.parse("2026-12-15T10:00:10Z");
    const lastSuccess = "2026-12-15T10:00:00Z";
    assert.equal(
      sourceText({ id: "stats", status: "fresh", last_success_at: lastSuccess, interval_s: 300 }, now),
      "Statistics · current · 10 s ago · every 5 min",
    );
    assert.equal(
      sourceText({ id: "stats", status: "fresh", last_success_at: lastSuccess }, now),
      "Statistics · current · 10 s ago",
    );

    function fakeEl(tag) {
      const n = { tag, children: [], dataset: {}, attributes: {}, className: "", textContent: "" };
      n.setAttribute = (k, v) => {
        n.attributes[k] = String(v);
        if (k.startsWith("data-")) n.dataset[k.slice(5)] = String(v);
      };
      n.append = (...c) => n.children.push(...c);
      n.replaceChildren = (...c) => (n.children = c);
      n.remove = () => {};
      return n;
    }
    const textOf = (node) => (node.textContent ?? "") + (node.children ?? []).map((c) => (typeof c === "object" ? textOf(c) : String(c))).join(" ");
    const elements = new Map(["source-table", "machine-summary", "usage-history", "usage-coverage-summary", "usage-cache"].map((id) => [id, fakeEl("div")]));
    globalThis.document = {
      createElement: fakeEl,
      createTextNode: (text) => ({ textContent: String(text) }),
      getElementById: (id) => elements.get(id) ?? null,
    };
    renderMachine({
      freshness: {
        sources: [
          { id: "stats", status: "fresh", last_success_at: lastSuccess, interval_s: 300, notes: [] },
          { id: "git", status: "fresh", last_success_at: lastSuccess, notes: [] },
        ],
      },
      snapshot: { metrics: {}, objects: {} },
    }, now);
    const cards = elements.get("source-table").children;
    assert.match(textOf(cards[0]), /10 s ago · every 5 min/);
    assert.match(textOf(cards[1]), /10 s ago/);
    assert.doesNotMatch(textOf(cards[1]), /every /);
  });

  test("catching-up source shows plain progress text in header and Machine without changing status tone", () => {
    const now = Date.parse("2026-12-15T10:00:10Z");
    const lastSuccess = "2026-12-15T10:00:00Z";
    const catching = { id: "gitea", status: "fresh", last_success_at: lastSuccess, interval_s: 30, notes: [], catching_up: { reviews: [304, 1357] } };
    assert.equal(sourceText(catching, now), "Gitea · catching up 304 of 1357 reviews · 10 s ago · every 30 s");

    function fakeEl(tag) {
      const n = { tag, children: [], dataset: {}, attributes: {}, className: "", textContent: "" };
      n.setAttribute = (k, v) => {
        n.attributes[k] = String(v);
        if (k.startsWith("data-")) n.dataset[k.slice(5)] = String(v);
      };
      n.append = (...c) => n.children.push(...c);
      n.replaceChildren = (...c) => (n.children = c);
      n.remove = () => {};
      return n;
    }
    const textOf = (node) => (node.textContent ?? "") + (node.children ?? []).map((c) => (typeof c === "object" ? textOf(c) : String(c))).join(" ");
    const elements = new Map(["source-table", "machine-summary", "usage-history", "usage-coverage-summary", "usage-cache"].map((id) => [id, fakeEl("div")]));
    globalThis.document = {
      createElement: fakeEl,
      createTextNode: (text) => ({ textContent: String(text) }),
      getElementById: (id) => elements.get(id) ?? null,
    };
    renderMachine({ freshness: { sources: [catching] }, snapshot: { metrics: {}, objects: {} } }, now);
    const card = elements.get("source-table").children[0];
    assert.match(textOf(card), /catching up 304 of 1357 reviews/);
    const statusTag = card.children[0].children[1].children[0];
    assert.equal(statusTag.className, "tag tone-success");
  });
});
