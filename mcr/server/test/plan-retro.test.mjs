// Tests for the plan and retrospective adapters against fixtures that mirror the real plan/README.md,
// plan/01-lessons.md and docs/retro/*.md (English headings and markers).
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, test } from "node:test";
import { createPlanAdapter, documentRefs, parsePlanReadme, parseReleases } from "../adapters/plan.mjs";
import { createRetroAdapter, openFields } from "../adapters/retro.mjs";

const README = `# Plan "basic" · Starter for Headless Websites

## Sprints

| Sprint | Goal, visible in the browser or via \`curl\` | Backlog |
|---|---|---|
| 1 | **Website visible.** Stack adopted from the templates, \`make check\` green | \`10-foundation/11…12\` (domain content only), \`90-reference/93-design.md\`, \`94-operations.md\` |
| 2 | **A home page that works.** Principles, tokens | \`20-design/21-system.md\` |
| 3 | **Contact.** Form with anti-spam | \`30-features/31-contact.md\`, \`95-security.md\` |
| after that | Media (35), news (36) | \`30-features/35…36\` |

Releases follow Git Flow: \`v0.1.0\` after sprint 2 (visible website), further ones after acceptance in the sprint review. The sprint list is a sequence, not a contract.

## Documents

| Folder | Content | Bindingness |
|---|---|---|
| \`00-way-of-working.md\` | Roles | binding |
`;

const roots = [];
function project(files) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "mcr-plan-retro-")));
  roots.push(root);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}
after(() => roots.forEach((root) => rmSync(root, { recursive: true, force: true })));

describe("Plan: Sprints table", () => {
  test("reads sprint number, goal and backlog, 'after that' has no number", () => {
    const { sprints } = parsePlanReadme(README);
    assert.equal(sprints.length, 4);
    assert.equal(sprints[0].sprint, "1");
    assert.equal(sprints[0].number, 1);
    assert.equal(sprints[0].goal, "Website visible. Stack adopted from the templates, make check green");
    assert.equal(sprints[3].sprint, "after that");
    assert.equal(sprints[3].number, null);
  });

  test("the Documents table is not mistaken for the Sprints table", () => {
    const { sprints } = parsePlanReadme(README);
    assert.ok(sprints.every((sprint) => !sprint.sprint.includes("00-way")));
  });

  test("a missing Releases table is a format error in English", () => {
    assert.throws(() => parsePlanReadme("# Plan\n\n## Documents\n"), (error) => error.code === "FORMAT" && /Table "Releases" in plan\/README\.md missing/.test(error.message));
  });

  test("document references: files, bare files and ranges; explanations are ignored", () => {
    assert.deepEqual(documentRefs("`10-foundation/11…14` (domain content only), `90-reference/97-x.md`, `94-operations.md`, `mcr/`"), [
      { folder: "10-foundation", from: "11", to: "14" },
      { folder: "90-reference", file: "97-x.md" },
      { folder: null, file: "94-operations.md" },
    ]);
  });
});

describe("Plan: releases from the sentence", () => {
  test("derives release, sprint and note", () => {
    assert.deepEqual(parsePlanReadme(README).releases, [{ release: "v0.1.0", after_sprint: 2, note: "visible website" }]);
    assert.deepEqual(parseReleases("`v1.2.3` after sprint 4"), [{ release: "v1.2.3", after_sprint: 4, note: null }]);
  });

  test("without such a sentence the releases are unknown with a reason", () => {
    const result = parsePlanReadme("## Sprints\n\n| Sprint | Goal | Backlog |\n|---|---|---|\n| 1 | x | `10-a/11-b.md` |\n");
    assert.equal(result.releases, null);
    assert.match(result.releases_unknown_reason, /names no release/);
  });
});

describe("Plan adapter", () => {
  test("resolves documents (folder by tens digit, ranges) and reads the AK identifiers", async () => {
    const root = project({
      "plan/README.md": README,
      "plan/10-foundation/11-a.md": "- **AK-11-01** One.\n- **AK-11-02 (Release)** Two.\n",
      "plan/10-foundation/12-b.md": "- **AK-12-01** Three.\n",
      "plan/10-foundation/13-c.md": "- **AK-13-01** Outside the range.\n",
      "plan/90-reference/94-operations.md": "no criteria\n",
      "plan/20-design/21-system.md": "- **AK-21-01** Four.\n",
    });
    const { data, partial, notes } = await createPlanAdapter({ root }).run();
    assert.deepEqual(data.sprints[0].documents, ["10-foundation/11-a.md", "10-foundation/12-b.md", "90-reference/93-design.md", "90-reference/94-operations.md"]);
    assert.deepEqual(data.sprints[3].documents, []);
    assert.deepEqual(data.acceptance["10-foundation/11-a.md"], [{ id: "AK-11-01", release: false }, { id: "AK-11-02", release: true }]);
    assert.deepEqual(data.acceptance["20-design/21-system.md"], [{ id: "AK-21-01", release: false }]);
    assert.equal(data.releases[0].release, "v0.1.0");
    // 90-reference/93-design.md and 30-features/31-contact.md are named but missing: noted, not fatal.
    assert.equal(partial, true);
    assert.ok(notes.some((note) => note === "plan/90-reference/93-design.md missing"));
  });

  test("a missing plan/README.md is reported in English", async () => {
    await assert.rejects(() => createPlanAdapter({ root: project({ "x.txt": "x" }) }).run(), (error) => error.code === "MISSING" && error.message === "plan/README.md missing");
  });
});

describe("Retro adapter", () => {
  test("openFields counts OPEN field values, the template's header text does not count", () => {
    const text = "Every `OPEN` line is replaced.\n\n- Count: OPEN (attempts)\n- What: none\n\n## Cause\n\nOPEN: why?\n\n## Lesson\n\ndone\n";
    assert.equal(openFields(text), 2);
    assert.equal(openFields("- Result: OFFEN\n"), 0);
  });

  test("reads retrospectives and the table 'From this project'", async () => {
    const root = project({
      "docs/retro/_template.md": "- Count: OPEN\n",
      "docs/retro/2.md": "- Count: OPEN\n- Course: done\n",
      "docs/retro/11.md": "- Count: 1\n",
      "plan/01-lessons.md": "# Lessons\n\n## Early warning signs\n\n| a | b |\n|---|---|\n| x | y |\n\n## From this project\n\n| Date | Source | Observation |\n|---|---|---|\n| 2026-10-25 | PR #4 | Text |\n| 2026-10-24 | `docs/retro/11.md` | Text |\n",
    });
    const { data, partial } = await createRetroAdapter({ root }).run();
    assert.deepEqual(data.retros.map((r) => [r.issue, r.open_fields]), [[2, 1], [11, 0]]);
    assert.deepEqual(data.lessons, [{ date: "2026-10-25", source: "PR #4" }, { date: "2026-10-24", source: "`docs/retro/11.md`" }]);
    assert.equal(partial, false);
  });

  test("a missing section is noted in English", async () => {
    const root = project({ "plan/01-lessons.md": "# Lessons\n\n## Other\n" });
    const { data, notes } = await createRetroAdapter({ root }).run();
    assert.equal(data.lessons, null);
    assert.deepEqual(notes, ["Section \"From this project\" in plan/01-lessons.md missing"]);
  });
});
