import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { startEntryPreview } from "../server/test/fixtures/entry-preview.mjs";

const require = createRequire(process.env.MCR_PLAYWRIGHT_PACKAGE ?? resolve("frontend/node_modules/@playwright/test/package.json"));
const { chromium } = require("@playwright/test");
const output = resolve(process.env.MCR_DIAGNOSTIC_EVIDENCE_DIR ?? ".cache/mcr-diagnostic-browser");
mkdirSync(output, { recursive: true, mode: 0o700 });
const proof = { synthetic: true, at: new Date().toISOString(), checks: [], captures: [], errors: [] };
const check = (name, condition) => { proof.checks.push({ name, ok: Boolean(condition) }); assert.ok(condition, name); };
let fixture, browser;
try {
  fixture = await startEntryPreview(0, { diagnostics: true });
  browser = await chromium.launch({ headless: true });
  for (const width of [390, 900, 1024, 1440, 3840]) for (const theme of ["light", "dark"]) {
    const context = await browser.newContext({ viewport: { width, height: 1000 }, colorScheme: theme });
    await context.addInitScript(value => localStorage.setItem("mcr.theme", value), theme);
    await context.route("**/*", route => new URL(route.request().url()).origin === fixture.base ? route.continue() : route.abort());
    const page = await context.newPage();
    const requests = [];
    page.on("pageerror", error => proof.errors.push(error.message));
    page.on("request", request => requests.push({ path: new URL(request.url()).pathname, method: request.method() }));
    await page.goto(fixture.base + "/#machine");
    await page.locator("#source-table .diagnostic-card").first().waitFor();
    const source = page.locator("#source-table .diagnostic-card").first();
    await source.locator("summary").focus(); await page.keyboard.press("Enter");
    check(`source-keyboard-${width}-${theme}`, await source.evaluate(node => node.open));
    check(`usage-default-compact-${width}-${theme}`, !(await page.locator("#usage-details").evaluate(node => node.open)));
    await page.locator("#usage-details > summary").click();
    const usage = page.locator("#machine-usage");
    await usage.locator(".query-record").first().waitFor();
    check(`usage-bounded-${width}-${theme}`, await usage.locator(".query-record").count() === 20);
    await usage.getByRole("button", { name: "Next page", exact: true }).click();
    await usage.locator('[aria-valuetext^="Page 2 of "]').waitFor();
    check(`usage-honest-basis-${width}-${theme}`, (await page.locator("#usage-history").textContent()).includes("recent collector window"));
    await capture(page, "machine", width, theme);

    await page.locator('button[data-view="learning"]').click();
    const retros = page.locator("#learning-retros");
    await retros.locator(".query-record").first().waitFor();
    check(`retros-bounded-${width}-${theme}`, await retros.locator(".query-record").count() === 20);
    await retros.getByRole("button", { name: "Next page", exact: true }).click();
    await retros.locator('[aria-valuetext="Page 2 of 3"]').waitFor();
    await retros.locator(".query-record-title").first().click();
    await page.locator("#detail-dialog[open]").waitFor();
    await page.locator("#detail-body").getByText("Preserve complete source evidence.", { exact: true }).waitFor();
    check(`retro-text-only-${width}-${theme}`, await page.locator("#detail-body script").count() === 0 && (await page.locator("#detail-body").innerText()).includes("<script>literal only</script>"));
    await page.keyboard.press("Escape");
    const lessons = page.locator("#learning-lessons");
    await lessons.getByLabel("Search lessons").fill("lesson 34:");
    await lessons.locator(".query-status").filter({ hasText: "1 matching" }).waitFor();
    await lessons.locator(".query-record-details summary").click();
    check(`lesson-full-detail-${width}-${theme}`, (await lessons.innerText()).includes("complete operator journey"));
    await capture(page, "learning", width, theme);

    await page.locator('button[data-view="guardrails"]').click();
    await page.locator("#runner-summary").filter({ hasText: "30 minutes" }).waitFor();
    check(`current-rules-first-${width}-${theme}`, (await page.locator("#runner-summary").innerText()).includes("concurrency 1") && !(await page.locator("#effort-details").evaluate(node => node.open)));
    const decisions = page.locator("#guardrails-decisions");
    await decisions.locator(".query-record").first().waitFor();
    check(`decisions-paged-${width}-${theme}`, await decisions.locator(".query-record").count() === 20);
    await decisions.getByLabel("Search decisions").fill("#1");
    await decisions.locator(".query-status").filter({ hasText: "1 matching" }).waitFor();
    await decisions.locator(".query-record-details summary").first().click();
    await decisions.locator(".query-detail-fields").first().waitFor();
    check(`decision-provenance-${width}-${theme}`, (await decisions.innerText()).includes("comment 901"));
    await page.locator("#effort-details > summary").click();
    await page.locator("#guardrails-effort .query-record").first().waitFor();
    check(`historical-comparison-${width}-${theme}`, (await page.locator("#guardrails-effort").innerText()).includes("not a current PR limit"));
    await capture(page, "guardrails", width, theme);

    await page.locator('button[data-view="tasks"]').click();
    const tasks = page.locator("#tasks-tasks");
    await tasks.locator(".query-record").first().waitFor();
    check(`task-page-bound-${width}-${theme}`, await tasks.locator(".query-record").count() === 20);
    await tasks.getByRole("button", { name: "Next page", exact: true }).click();
    await tasks.locator('[aria-valuetext="Page 2 of 4"]').waitFor();
    await tasks.getByLabel("State of tasks").selectOption("failed");
    await tasks.getByLabel("Agent of tasks").selectOption("claude");
    await tasks.getByLabel("Search tasks").fill("Fixture task 42");
    await tasks.locator(".query-status").filter({ hasText: "1 matching" }).waitFor();
    await capture(page, "tasks", width, theme);
    await tasks.locator(".query-record-title").click();
    await page.locator("#task-current-title").filter({ hasText: "Fixture task 42" }).waitFor();
    await page.getByText("Saved immutable prompt", { exact: true }).click();
    check(`saved-prompt-readable-${width}-${theme}`, (await page.locator("#task-saved-prompt").innerText()).includes("Immutable synthetic prompt 42"));
    await page.getByRole("button", { name: "Revise prompt", exact: true }).click();
    check(`revision-prefills-without-rewriting-${width}-${theme}`, (await page.locator("#task-goal").inputValue()).includes("Immutable synthetic prompt 42") && fixture.taskMetadata().tasks === 75 && fixture.taskMetadata().prompts === 75);
    await capture(page, "workbench", width, theme);
    check(`no-agent-launch-or-reveal-${width}-${theme}`, !requests.some(request => request.method === "POST" && (request.path === "/api/tasks" || request.path.endsWith("/reveal"))));
    for (const name of ["focus", "dashboard", "releases", "evidence", "backlog", "activity", "services", "tokens"]) {
      await page.locator(`button[data-view="${name}"]`).click();
      await page.locator(`#view-${name}`).waitFor({ state: "visible" });
    }
    await context.close();
  }
  check("no-browser-runtime-errors", proof.errors.length === 0);
} catch (error) { proof.errors.push(String(error.message)); process.exitCode = 1; }
finally {
  await browser?.close(); await fixture?.close();
  writeFileSync(resolve(output, "evidence.json"), JSON.stringify(proof, null, 2) + "\n", { mode: 0o600 });
  console.log(JSON.stringify({ success: !process.exitCode, checks: proof.checks.length, failed: proof.checks.filter(item => !item.ok).length, errors: proof.errors, captures: proof.captures }));
}

async function capture(page, view, width, theme) {
  check(`${view}-no-overflow-${width}-${theme}`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  if (!((width === 390 && theme === "light") || (width === 1440 && theme === "dark"))) return;
  // Reset scroll before full-page capture so sticky/fixed elements are drawn at their real origin (#795).
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.locator("#page-title").click();
  await page.evaluate(() => window.scrollTo(0, 0));
  const name = `${view}-${width}-${theme}.png`;
  await page.screenshot({ path: resolve(output, name), fullPage: true }); proof.captures.push(name);
}
