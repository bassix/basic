// Isolated synthetic operator journey: pending result, blocked PR, recovery and next run.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { startEntryPreview } from "../server/test/fixtures/entry-preview.mjs";
import { createTaskRunner } from "../server/workbench/tasks.mjs";
import { createRedactor } from "../server/redact.mjs";

const require = createRequire(process.env.MCR_PLAYWRIGHT_PACKAGE ?? resolve("frontend/node_modules/@playwright/test/package.json"));
const { chromium } = require("@playwright/test");
const output = resolve(process.env.MCR_FINALIZATION_EVIDENCE_DIR ?? ".cache/mcr-finalization-browser");
mkdirSync(output, { recursive: true, mode: 0o700 });
const report = { synthetic: true, at: new Date().toISOString(), checks: [], captures: [], errors: [] };
const check = (name, condition) => { report.checks.push({ name, ok: Boolean(condition) }); assert.ok(condition, name); };
let fixture, browser, fail = true, failStage = false;
try {
  let starts = 0, id = 0, runner;
  fixture = await startEntryPreview(Number(process.env.MCR_FINALIZATION_TEST_PORT ?? 0), { taskRunner(store) {
    const save = store.tasks.save.bind(store.tasks), stage = store.tasks.stageFinalization.bind(store.tasks);
    store.tasks.stageFinalization = task => { if (failStage) throw Error("Synthetic journal failure"); return stage(task); };
    store.tasks.save = task => {
      if (fail && task.state === "succeeded") throw Error("Synthetic completion save failed");
      return save(task);
    };
    runner = createTaskRunner({ store, root: "/synthetic-project", issueState: async () => "open",
      worktrees: { create: async () => {}, changedFiles: async () => [{ status: "M", path: "README.md" }], lines: async () => ({ product: 1, tests: 2, docs: 0 }), diff: async () => "+Synthetic result" },
      startProcess: () => { starts++; return { done: Promise.resolve({ code: 0, reason: null, output: "Synthetic result retained" }), cancel() {}, output: () => "Synthetic running" }; },
      redact: createRedactor({ root: "/synthetic-project" }), wait: async () => {}, makeId: () => (++id).toString(36).padStart(8, "a"),
      pullRequest: async () => { throw Error("A pull must never be launched by this test"); },
    });
    return runner;
  } });
  browser = await chromium.launch({ headless: true });
  for (const width of [390, 1440]) for (const theme of ["light", "dark"]) {
    fail = true;
    const context = await browser.newContext({ viewport: { width, height: 1000 }, colorScheme: theme });
    await context.addInitScript(value => localStorage.setItem("mcr.theme", value), theme);
    const page = await context.newPage();
    page.on("pageerror", error => report.errors.push(error.message));
    await page.route("**/*", route => new URL(route.request().url()).origin === fixture.base ? route.continue() : route.abort());
    await page.goto(`${fixture.base}/#workbench`);
    await page.locator("#task-goal").waitFor();
    await page.locator("#task-issue").fill("788");
    await page.locator("#task-title").fill("Synthetic completion recovery");
    await page.locator("#task-goal").fill("Preserve this immutable goal");
    await page.locator("#task-start").click();
    await page.locator("#task-current-state").getByText("saving result", { exact: true }).waitFor();
    check(`retained-output-${width}-${theme}`, (await page.locator("#task-output").textContent()).includes("Synthetic result retained"));
    check(`fixed-reason-${width}-${theme}`, (await page.locator("#task-current-meta").textContent()).includes("awaiting storage"));
    check(`no-pull-before-save-${width}-${theme}`, await page.locator("#task-pull-start").isHidden());
    const before = starts;
    const blocked = await page.evaluate(async () => {
      const response = await fetch("/api/tasks", { method: "POST", headers: { "Content-Type": "application/json", "X-MCR-Request": "1" }, body: JSON.stringify({ issue: 788, title: "Blocked new task", prompt: "No second process", agent: "codex" }) });
      return { status: response.status, body: await response.json() };
    });
    check(`next-run-blocked-until-save-${width}-${theme}`, blocked.status === 503 && starts === before && blocked.body.error.includes("awaiting storage"));
    await page.locator('button[data-view="tasks"]').click();
    await page.locator("#tasks-tasks").getByLabel("State of tasks").selectOption("finalizing");
    await page.locator("#tasks-tasks .query-record").first().waitFor();
    check(`pending-filter-${width}-${theme}`, await page.locator("#tasks-tasks .query-record").count() === 1 && (await page.locator("#tasks-tasks").innerText()).includes("saving result"));
    await page.locator('button[data-view="workbench"]').click();
    const capture = `finalizing-${width}-${theme}.png`;
    await page.locator("#task-current").screenshot({ path: resolve(output, capture) }); report.captures.push(capture);
    fail = false;
    await page.locator("#task-start").click();
    await page.locator("#task-current-state").getByText("succeeded", { exact: true }).waitFor();
    check(`next-run-after-recovery-${width}-${theme}`, starts === before + 1 && runner.list().every(task => task.state === "succeeded"));
    await context.close();
  }
  failStage = true;
  const context = await browser.newContext({ viewport: { width: 390, height: 1000 }, colorScheme: "dark" });
  const page = await context.newPage();
  page.on("pageerror", error => report.errors.push(error.message));
  await page.route("**/*", route => new URL(route.request().url()).origin === fixture.base ? route.continue() : route.abort());
  await page.goto(`${fixture.base}/#workbench`);
  await page.locator("#task-issue").fill("788");
  await page.locator("#task-title").fill("Synthetic memory-only result");
  await page.locator("#task-goal").fill("Repair storage before restart");
  await page.locator("#task-start").click();
  await page.locator("#task-current-meta").getByText(/Do not restart yet/).waitFor();
  check("unstaged-repair-before-restart", (await page.locator("#task-current-meta").innerText()).includes("memory only"));
  check("unstaged-output-retained", (await page.locator("#task-output").textContent()).includes("Synthetic result retained"));
  check("unstaged-no-pull", await page.locator("#task-pull-start").isHidden());
  const memoryCapture = "memory-only-390-dark.png";
  await page.locator("#task-current").screenshot({ path: resolve(output, memoryCapture) }); report.captures.push(memoryCapture);
  failStage = false;
  await page.locator("#task-start").click();
  await page.locator("#task-current-state").getByText("succeeded", { exact: true }).waitFor();
  check("unstaged-repaired-before-next-run", runner.list().every(task => task.state === "succeeded"));
  await context.close();
  check("no-browser-errors", report.errors.length === 0);
} catch (error) {
  report.errors.push(error.message); process.exitCode = 1;
} finally {
  fail = false; failStage = false;
  await browser?.close(); await fixture?.close();
  report.success = !process.exitCode;
  writeFileSync(resolve(output, "evidence.json"), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
}
