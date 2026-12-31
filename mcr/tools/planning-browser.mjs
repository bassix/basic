// Synthetic journeys for the three planning views. No real account file or provider is used.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { startEntryPreview } from "../server/test/fixtures/entry-preview.mjs";

const require = createRequire(process.env.MCR_PLAYWRIGHT_PACKAGE ?? resolve("frontend/node_modules/@playwright/test/package.json"));
const { chromium } = require("@playwright/test");
const output = resolve(process.env.MCR_PLANNING_EVIDENCE_DIR ?? ".cache/mcr-planning-browser");
mkdirSync(output, { recursive: true, mode: 0o700 });
const proof = { synthetic: true, at: new Date().toISOString(), checks: [], captures: [], errors: [] };
const check = (name, value) => { proof.checks.push({ name, ok: Boolean(value) }); assert.ok(value, name); };
let browser, fixture;
try {
  fixture = await startEntryPreview();
  browser = await chromium.launch({ headless: true });
  for (const width of [390, 900, 1024, 1440, 3840]) for (const theme of ["light", "dark"]) {
    const context = await browser.newContext({ viewport: { width, height: 1000 }, colorScheme: theme });
    await context.addInitScript(value => localStorage.setItem("mcr.theme", value), theme);
    await context.route("**/*", route => new URL(route.request().url()).origin === fixture.base ? route.continue() : route.abort());
    const page = await context.newPage();
    const requests = [];
    page.on("request", r => requests.push(new URL(r.url()).pathname));
    page.on("pageerror", error => proof.errors.push(error.message));
    await page.goto(fixture.base + "/#releases");
    for (const [view, kinds] of [["releases", ["sprints", "releases"]], ["evidence", ["pulls", "runs"]], ["backlog", ["issues", "milestones"]]]) {
      await page.locator(`button[data-view="${view}"]`).click();
      for (const kind of kinds) {
        const region = page.locator(`#${view}-${kind}`);
        await region.locator(".query-record").first().waitFor();
        const count = await region.locator(".query-record").count();
        check(`${view}-${kind}-bounded-${width}-${theme}`, count > 0 && count <= 20);
        if (kind !== "pulls") {
          const detail = region.locator(".query-record-details").first();
          await detail.locator("summary").focus();
          await page.keyboard.press("Enter");
          await detail.locator("dd").first().waitFor();
          check(`${kind}-keyboard-details-${width}-${theme}`, await detail.evaluate(node => node.open) && (await detail.innerText()).includes("Details from collected snapshot"));
        }
      }
      check(`${view}-no-overflow-${width}-${theme}`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      if ((width === 390 && theme === "light") || (width === 1440 && theme === "dark")) {
        const name = `${view}-${width}-${theme}.png`;
        await page.screenshot({ path: resolve(output, name), fullPage: true });
        proof.captures.push(name);
      }
      if (view === "releases") {
        const versions = await page.locator("#releases-releases .query-record-title").allTextContents();
        check(`release-order-${width}-${theme}`, JSON.stringify(versions) === JSON.stringify(["v1.1.0", "v1.0.0"]));
      }
      if (view === "evidence") {
        const region = page.locator("#evidence-pulls");
        await region.getByRole("button", { name: "Next page", exact: true }).click();
        await region.locator('[aria-valuetext="Page 2 of 3"]').waitFor();
        check(`pr-page-two-${width}-${theme}`, await region.locator(".query-record").count() === 20);
        await region.locator(".query-record-title").first().click();
        await page.locator("#detail-dialog[open]").waitFor();
        await page.locator("#detail-body").getByText(/Current collected revision/).waitFor();
        check(`pr-separate-evidence-${width}-${theme}`, (await page.locator("#detail-body").innerText()).includes("reported"));
        await page.keyboard.press("Escape");
        check(`pr-focus-return-${width}-${theme}`, await region.locator(".query-record-title").first().evaluate(node => node === document.activeElement));
      }
      if (view === "backlog") {
        const region = page.locator("#backlog-issues");
        await region.getByRole("button", { name: "Next page", exact: true }).click();
        await region.locator('[aria-valuetext="Page 2 of 4"]').waitFor();
        const rows = region.getByLabel("Items per page", { exact: true });
        await rows.selectOption("10");
        const jump = region.getByLabel("Go to page", { exact: true });
        await region.locator(".query-status").filter({ hasText: "10 shown" }).waitFor();
        await jump.fill("3");
        await jump.press("Enter");
        await region.locator('[aria-valuetext^="Page 3 of "]').waitFor();
        await page.locator('button[data-view="releases"]').click();
        await page.locator('button[data-view="backlog"]').click();
        await region.locator('[aria-valuetext^="Page 3 of "]').waitFor();
        requests.length = 0;
        await page.reload();
        await region.locator('[aria-valuetext^="Page 3 of "]').waitFor();
        check(`no-full-backlog-snapshot-${width}-${theme}`, !requests.includes("/api/snapshot"));
        check(`paging-restored-${width}-${theme}`, await rows.inputValue() === "10" && await jump.inputValue() === "3");
        const filter = region.locator(".query-more-filters");
        await filter.locator("summary").click();
        await region.getByLabel("Filter by milestone", { exact: true }).fill("v1.1.0");
        await region.getByLabel("Filter by label", { exact: true }).fill("type:feature");
        await region.getByLabel("Search issues", { exact: true }).fill("#50");
        await region.locator(".query-status").filter({ hasText: "1 matching" }).waitFor();
        check(`combined-issue-filter-${width}-${theme}`, await region.locator(".query-record").count() === 1 && (await region.locator(".query-record-meta").innerText()).includes("#50"));
        const detail = region.locator(".query-record-details");
        await detail.locator("summary").click();
        await detail.locator("dd").first().waitFor();
        const before = await region.locator(".query-record-title").innerText();
        await fixture.publish();
        await page.getByRole("button", { name: "Refresh", exact: true }).click();
        await region.getByLabel("Search issues", { exact: true }).focus();
        await region.getByRole("button", { name: "Update list", exact: true }).waitFor();
        check(`refresh-keeps-reading-state-${width}-${theme}`, await detail.evaluate(node => node.open) && await region.locator(".query-record-title").innerText() === before && await region.getByLabel("Search issues").inputValue() === "#50");
      }
    }
    for (const name of ["dashboard", "focus", "activity", "machine", "services", "tokens", "workbench", "tasks", "learning", "guardrails"]) {
      await page.locator(`button[data-view="${name}"]`).click();
      const target = ["workbench", "tasks", "learning", "guardrails"].includes(name) ? `#page-${name}` : `#view-${name}`;
      await page.locator(target).waitFor({ state: "visible" });
      check(`preserved-route-${name}-${width}-${theme}`, await page.locator(target).isVisible());
    }
    await context.close();
  }
  check("no-browser-runtime-errors", proof.errors.length === 0);
} catch (error) {
  proof.errors.push(String(error.message));
  process.exitCode = 1;
} finally {
  await browser?.close();
  await fixture?.close();
  writeFileSync(resolve(output, "evidence.json"), JSON.stringify(proof, null, 2) + "\n", { mode: 0o600 });
  console.log(JSON.stringify({ success: !process.exitCode, checks: proof.checks.length, failed: proof.checks.filter(item => !item.ok).length, errors: proof.errors, captures: proof.captures }));
}
