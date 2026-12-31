// Output safety and state texts of the control room views (issue #60): untrusted Gitea and log data stays text, links
// go only below the Gitea base address with https, and every source state reads differently. A minimal document
// without innerHTML stands in for the browser, so any HTML sink would fail the test.
import { before, describe, test } from "node:test";
import assert from "node:assert/strict";

class FakeElement {
  constructor(tag) {
    Object.assign(this, { tag, children: [], attributes: {}, className: "", text: "" });
  }
  set textContent(value) {
    this.text = String(value);
    this.children = [];
  }
  get textContent() {
    return this.text + this.children.map((child) => child.textContent ?? "").join("");
  }
  set innerHTML(_) {
    throw new Error("innerHTML is not allowed");
  }
  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }
  append(...nodes) {
    this.children.push(...nodes.map((node) => (typeof node === "string" ? { textContent: node } : node)));
  }
}

let dom;
let gitea;
let states;
let freshness;
before(async () => {
  globalThis.document = { createElement: (tag) => new FakeElement(tag), createTextNode: (text) => ({ textContent: String(text) }) };
  dom = await import("../../frontend/scripts/lib/dom.js");
  gitea = await import("../../frontend/scripts/lib/gitea.js");
  states = await import("../../frontend/scripts/lib/states.js");
  freshness = await import("../../frontend/scripts/views/freshness.js");
});

const SCRIPT = '<img src=x onerror="alert(1)"><script>alert(2)</script>';
const base = { base_url: "https://git.example.test", repository: "bassix/basic" };

describe("Untrusted data stays text (issue #60)", () => {
  test("an issue title with markup is the text of the link, no element is created from it", () => {
    const link = gitea.giteaLink(base, "issues/7", SCRIPT);
    assert.equal(link.tag, "a");
    assert.equal(link.textContent, SCRIPT);
    assert.equal(link.children.length, 0);
    assert.equal(link.attributes.href, "https://git.example.test/bassix/basic/issues/7");
    assert.deepEqual([link.attributes.target, link.attributes.rel], ["_blank", "noreferrer noopener"]);
  });

  test("links only below the Gitea base address with https; anything else becomes plain text", () => {
    for (const unsafe of [{ ...base, base_url: "http://git.example.test" }, { ...base, base_url: "javascript:alert(1)" }, { ...base, base_url: "" }, null]) {
      const node = gitea.giteaLink(unsafe, "issues/7", "title");
      assert.equal(node.tag, "span", JSON.stringify(unsafe));
      assert.equal(node.attributes.href, undefined);
    }
    for (const path of ["//evil.example.test/x", "../../../x", "https://evil.example.test/"]) {
      const node = gitea.giteaLink(base, path, "t");
      assert.equal(node.tag === "span" || new URL(node.attributes.href).origin === "https://git.example.test", true, `${path} stays below the Gitea origin`);
    }
  });

  test("tags and cells carry labels and values as text", () => {
    const tag = states.stateTag("open", { suffix: ` · ${SCRIPT}` });
    assert.equal(tag.textContent, `open · ${SCRIPT}`);
    assert.equal(dom.el("td", { text: SCRIPT }).textContent, SCRIPT);
  });
});

describe("Source states read differently (R-51-12, issue #60)", () => {
  test("fresh, partial, stale and unavailable with the same age give four texts and stale is not a warning", () => {
    const now = Date.parse("2026-10-25T18:00:00Z");
    const at = "2026-10-25T17:59:30Z";
    const texts = ["fresh", "partial", "stale", "unavailable"].map((status) => freshness.sourceText({ id: "gitea", status, last_success_at: at }, now));
    assert.deepEqual(texts, ["Gitea · current · 30 s ago", "Gitea · partial · 30 s ago", "Gitea · stale · 30 s ago", "Gitea · unavailable · 30 s ago"]);
    assert.notEqual(states.stateTag("stale").className, states.stateTag("partial").className);
  });
});
