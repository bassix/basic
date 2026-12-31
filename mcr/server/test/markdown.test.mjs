// Tests for the Markdown renderer of the log reader (issue #46, mcr/frontend/scripts/lib/markdown.js): the parser builds a
// tree without DOM, the renderer only creates elements and text nodes. Message HTML is never interpreted.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { parseInline, parseMarkdown, renderMarkdown, safeHref } from "../../frontend/scripts/lib/markdown.js";

// fakeDocument records created elements; there is no innerHTML, so any use of it would fail the test.
function fakeDocument() {
  const make = (tag) => {
    const node = { tag, children: [], attrs: {}, dataset: {}, className: "", append: (...items) => node.children.push(...items), setAttribute: (name, value) => (node.attrs[name] = value) };
    Object.defineProperty(node, "innerHTML", { set: () => assert.fail("innerHTML must not be used") });
    Object.defineProperty(node, "textContent", { get: () => node.text ?? node.children.map((c) => c.textContent ?? c.value ?? "").join(""), set: (value) => (node.text = value) });
    return node;
  };
  return { createElement: make, createTextNode: (value) => ({ tag: "#text", value, textContent: value }) };
}

const tags = (nodes) => nodes.map((node) => node.tag);

describe("Parser (issue #46)", () => {
  test("headings, paragraphs, code, quotes, rules", () => {
    const blocks = parseMarkdown("# Title\n\nSome *text* and **bold**.\nSame paragraph.\n\n```js\nconst a = 1;\n```\n\n> quoted\n\n---");
    assert.deepEqual(blocks.map((b) => b.type), ["heading", "paragraph", "code", "quote", "hr"]);
    assert.deepEqual([blocks[0].level, blocks[2].lang, blocks[2].text], [1, "js", "const a = 1;"]);
    assert.deepEqual(blocks[1].children.map((c) => c.type), ["text", "em", "text", "strong", "text"]);
    assert.equal(blocks[1].children.at(-1).value, ". Same paragraph.", "lines of one paragraph join with a space");
  });

  test("lists with nesting and task items; tables with alignment", () => {
    const [list] = parseMarkdown("- [x] done\n- [ ] open\n  - nested\n1. not part");
    assert.equal(list.type, "list");
    assert.deepEqual(list.items.map((i) => i.checked), [true, false]);
    assert.equal(list.items[1].children[1].type, "list", "the indented item is nested");
    const [table] = parseMarkdown("| A | B |\n|---|--:|\n| 1 | 2 |\n| 3 |");
    assert.deepEqual([table.type, table.align, table.rows.length, table.rows[1][1]], ["table", [null, "right"], 2, []]);
  });

  test("code spans are literal, escapes work", () => {
    assert.deepEqual(parseInline("`**not bold**`"), [{ type: "code", value: "**not bold**" }]);
    assert.deepEqual(parseInline("\\*plain\\*"), [{ type: "text", value: "*plain*" }]);
  });

  test("only https links are links; javascript: and data: stay text", () => {
    assert.equal(safeHref("https://git.example.test/bassix/basic/issues/46"), "https://git.example.test/bassix/basic/issues/46");
    for (const href of ["javascript:alert(1)", "JaVaScRiPt:alert(1)", "data:text/html,x", "http://example.test", "/relative", "mailto:a@b.c"]) assert.equal(safeHref(href), null, href);
    const [link] = parseInline("[click](javascript:alert(1))");
    assert.deepEqual([link.type, link.href], ["link", null]);
  });

  test("deep nesting is bounded and does not throw", () => {
    assert.doesNotThrow(() => parseMarkdown(`${"> ".repeat(200)}deep`));
    assert.doesNotThrow(() => parseInline(`${"**".repeat(500)}x`));
  });
});

describe("Renderer (issue #46)", () => {
  test("script markup stays text; a non-https link is a span with its target as text", () => {
    const doc = fakeDocument();
    const [p] = renderMarkdown(parseMarkdown('<script>alert(1)</script> <img src=x onerror="alert(2)"> [x](javascript:alert(3))'), doc);
    assert.equal(p.tag, "p");
    assert.match(p.textContent, /<script>alert\(1\)<\/script>/);
    assert.equal(JSON.stringify(p).includes('"tag":"script"'), false);
    assert.equal(JSON.stringify(p).includes('"tag":"img"'), false);
    assert.equal(JSON.stringify(p).includes('"tag":"a"'), false);
  });

  test("https links open in a new tab without referrer; headings start at h3", () => {
    const doc = fakeDocument();
    const [heading, p] = renderMarkdown(parseMarkdown("# Report\n\nSee [the issue](https://git.example.test/i/1)."), doc);
    assert.equal(heading.tag, "h3");
    const link = p.children.find((c) => c.tag === "a");
    assert.deepEqual([link.href, link.target, link.rel], ["https://git.example.test/i/1", "_blank", "noreferrer noopener"]);
  });

  test("tables, task lists and code blocks become their elements", () => {
    const doc = fakeDocument();
    const nodes = renderMarkdown(parseMarkdown("| A |\n|---|\n| 1 |\n\n- [x] done\n\n```\ncode\n```"), doc);
    assert.deepEqual(tags(nodes), ["div", "ul", "pre"]);
    assert.equal(nodes[0].children[0].tag, "table");
    assert.equal(nodes[1].children[0].className, "task");
    assert.equal(nodes[2].children[0].textContent, "code");
  });
});
