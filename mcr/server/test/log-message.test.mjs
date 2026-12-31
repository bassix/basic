// Dialog lifecycle of a log message (issue #62): a late answer replaces the loading line only while that opening is
// still shown; after closing, or when another detail was opened meanwhile, it is dropped.
import { before, describe, test } from "node:test";
import assert from "node:assert/strict";

let createMessageDialog;
before(async () => {
  const element = (tag) => ({ tag, children: [], attributes: {}, dataset: {}, className: "", textContent: "", setAttribute(n, v) { this.attributes[n] = v; }, append(...c) { this.children.push(...c); } });
  globalThis.document = { createElement: element, createTextNode: (text) => ({ textContent: text }) };
  ({ createMessageDialog } = await import("../../frontend/scripts/views/log-message.js"));
});

// fakeDialog behaves like cockpit.js: every opening and every closing is a new generation.
function fakeDialog() {
  const dialog = { generation: 0, open: false, shown: [] };
  dialog.openDetail = (title, nodes) => {
    dialog.generation += 1;
    dialog.open = true;
    dialog.shown.push(title);
    return dialog.generation;
  };
  dialog.updateDetail = (id, title) => {
    if (id !== dialog.generation || !dialog.open) return false;
    dialog.shown.push(`${title} (loaded)`);
    return true;
  };
  dialog.close = () => {
    dialog.generation += 1;
    dialog.open = false;
  };
  return dialog;
}

const deferred = () => {
  let resolve;
  const promise = new Promise((r) => (resolve = r));
  return { promise, resolve };
};
const body = { event: { time: null, sender: "adam", recipient: "claude-code", file: "x.md" }, markdown: "Hello", truncated: false, bytes: 5 };

describe("Message dialog lifecycle (issue #62)", () => {
  test("an answer after closing the dialog does not reopen or fill it", async () => {
    const dialog = fakeDialog();
    const answer = deferred();
    const open = createMessageDialog({ ...dialog, fetchMessage: () => answer.promise });
    const pending = open("a".repeat(24));
    dialog.close();
    answer.resolve(body);
    assert.equal(await pending, false);
    assert.equal(dialog.open, false);
    assert.deepEqual(dialog.shown, ["Log message"]);
  });

  test("an older answer does not replace a detail opened later; the current one is shown", async () => {
    const dialog = fakeDialog();
    const first = deferred();
    const second = deferred();
    const answers = [first.promise, second.promise];
    const open = createMessageDialog({ ...dialog, fetchMessage: () => answers.shift() });
    const older = open("a".repeat(24), { ...body.event, sender: "codex" });
    const newer = open("b".repeat(24));
    second.resolve(body);
    first.resolve(body);
    assert.deepEqual([await older, await newer], [false, true]);
    assert.equal(dialog.shown.at(-1), "Log message (loaded)");
  });
});
