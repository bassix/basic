// Synthetic regression evidence for #824/#821/#816/#820/#811/#804/#795; no actual QA data.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { startEntryPreview } from "../server/test/fixtures/entry-preview.mjs";

const require = createRequire(process.env.MCR_PLAYWRIGHT_PACKAGE ?? resolve("frontend/node_modules/@playwright/test/package.json"));
const { chromium } = require("@playwright/test");
const output = resolve(process.env.MCR_OPERATOR_EVIDENCE_DIR ?? ".cache/mcr-operator-browser");
mkdirSync(output, { recursive: true, mode: 0o700 });
const proof = { synthetic: true, at: new Date().toISOString(), checks: [], captures: [], errors: [] };
const check = (name, ok) => { proof.checks.push({ name, ok: Boolean(ok) }); assert.ok(ok, name); };
const lesson = number => ({ date: "2026-11-08", source: `Synthetic stable lesson ${number}: preserve this exact displayed evidence.` });
let fixture, browser;
try {
  fixture = await startEntryPreview(0, { diagnostics: true, archive: true });
  browser = await chromium.launch({ headless: true });
  for (const width of [390, 1440]) for (const theme of ["light", "dark"]) {
    const context = await browser.newContext({ viewport: { width, height: 1000 }, colorScheme: theme });
    await context.addInitScript(value => localStorage.setItem("mcr.theme", value), theme);
    await context.route("**/*", route => new URL(route.request().url()).origin === fixture.base ? route.continue() : route.abort());
    const page = await context.newPage();
    page.on("pageerror", error => proof.errors.push(error.message));
    await page.goto(fixture.base + "/#workbench");
    await page.locator("#task-goal").waitFor();
    const skip = page.locator(".skip");
    check(`skip-hidden-${width}-${theme}`, (await skip.boundingBox()).y + (await skip.boundingBox()).height <= 0);
    await skip.focus();
    const box = await skip.boundingBox();
    check(`skip-top-left-${width}-${theme}`, box.x >= 0 && box.x < 40 && box.y >= 0 && box.y < 30);
    await page.keyboard.press("Enter");
    check(`skip-target-preserves-route-${width}-${theme}`, await page.evaluate(() => document.activeElement.id === "main" && location.hash === "#workbench"));

    await page.locator('button[data-view="focus"]').click();
    await page.locator("#entry-attention li").first().waitFor();
    const spacing = await page.locator("#entry-attention li").evaluateAll(nodes => nodes.every(node => parseFloat(getComputedStyle(node).columnGap) >= 8));
    check(`notice-link-separation-${width}-${theme}`, spacing);
    await page.evaluate(() => {
      const first = document.querySelector("#entry-attention li span");
      first.textContent = "Long synthetic current-head notice: ".repeat(9);
      window.scrollTo(0, document.documentElement.scrollHeight);
    });
    if (width === 1440) {
      const sidebar = await page.locator(".sidebar").boundingBox();
      check(`sidebar-covers-bottom-${width}-${theme}`, sidebar.y === 0 && sidebar.height === 1000);
    }
    await capture(page, "focus", width, theme);

    await page.locator('button[data-view="machine"]').click();
    await page.locator("#source-table .diagnostic-card").first().waitFor();
    const cards = page.locator("#source-table .diagnostic-card");
    const before = await cards.nth(1).boundingBox();
    await cards.first().locator("summary").focus(); await page.keyboard.press("Enter");
    const after = await cards.nth(1).boundingBox();
    check(`neighbour-card-compact-${width}-${theme}`, Math.abs(before.height - after.height) <= 1 && await cards.first().evaluate(node => node.open));
    check(`source-focus-kept-${width}-${theme}`, await cards.first().locator("summary").evaluate(node => node === document.activeElement));
    await capture(page, "machine", width, theme);

    const initial = Array.from({ length: 45 }, (_, n) => lesson(n + 1));
    await fixture.setLessons(initial);
    await page.locator('button[data-view="learning"]').click();
    const lessons = page.locator("#learning-lessons");
    await lessons.locator(".query-record").first().waitFor();
    await lessons.getByRole("button", { name: "Next →", exact: true }).click();
    await lessons.getByText("Page 2 of 3", { exact: true }).waitFor();
    const row = lessons.locator(".query-record").first();
    const title = await row.locator(".query-record-title").textContent();
    const search = await lessons.getByLabel("Search lessons").elementHandle();
    const originalIds = await lessons.locator(".query-record-title").evaluateAll(nodes => nodes.map(node => node.dataset.key));
    await fixture.setLessons([lesson(99), ...initial.toReversed()]);
    await page.getByRole("button", { name: "Refresh", exact: true }).click();
    await lessons.getByRole("button", { name: "Update list", exact: true }).waitFor();
    await row.locator("summary").click();
    check(`buffered-reorder-matched-detail-${width}-${theme}`, (await row.locator(".query-detail-fields").innerText()).includes(title));
    check(`buffered-control-and-page-${width}-${theme}`, await search.evaluate(node => node === document.querySelector('#learning-lessons input[type="search"]')) && await lessons.getByText("Page 2 of 3", { exact: true }).isVisible());
    check(`buffered-row-identity-${width}-${theme}`, JSON.stringify(await lessons.locator(".query-record-title").evaluateAll(nodes => nodes.map(node => node.dataset.key))) === JSON.stringify(originalIds));
    await lessons.getByRole("button", { name: "Update list", exact: true }).click();
    check(`explicit-update-keeps-page-${width}-${theme}`, await lessons.getByText("Page 2 of 3", { exact: true }).isVisible());
    const currentRow = lessons.locator(".query-record").first();
    const removedTitle = await currentRow.locator(".query-record-title").textContent();
    await fixture.setLessons([lesson(99), ...initial.toReversed()].filter(item => item.source !== removedTitle));
    await page.getByRole("button", { name: "Refresh", exact: true }).click();
    await lessons.getByRole("button", { name: "Update list", exact: true }).waitFor();
    await currentRow.locator("summary").click();
    await currentRow.locator(".query-detail-fields").waitFor();
    const removedText = await currentRow.innerText();
    check(`removed-record-explicit-unavailable-${width}-${theme}`, removedText.includes("no longer in the collected snapshot"));
    await capture(page, "learning", width, theme);

    await page.locator('button[data-view="dashboard"]').click();
    await page.locator("#db-prompts-coverage details").waitFor({ state: "attached" });
    for (const name of ["tokens", "prompts"]) {
      check(`compact-${name}-header-${width}-${theme}`, !(await page.locator(`#db-${name}-source`).textContent()).includes("invalid_time"));
      await page.locator(`#db-${name}-coverage summary`).focus(); await page.keyboard.press("Enter");
      check(`full-${name}-coverage-${width}-${theme}`, (await page.locator(`#db-${name}-coverage p`).innerText()).includes("invalid_time: 1"));
    }
    await capture(page, "dashboard", width, theme);
    await page.locator('button[data-view="activity"]').click();
    await page.locator("#log-scope").selectOption("history");
    await page.locator("#log-list .metadata-only").first().waitFor();
    check(`archive-note-once-${width}-${theme}`, (await page.locator("#log-meta").textContent()).includes("no message bodies") && !(await page.locator("#log-list").textContent()).includes("no message body"));
    check(`archive-no-body-action-${width}-${theme}`, await page.locator("#log-list [data-log-id]").count() === 0);
    await page.locator("#log-coverage summary").focus(); await page.keyboard.press("Enter");
    check(`activity-full-reasons-${width}-${theme}`, (await page.locator("#log-coverage p").innerText()).includes("invalid_time: 1"));
    await capture(page, "activity", width, theme);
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
  await page.locator("#page-title").click();
  await page.evaluate(() => window.scrollTo(0, 0));
  check(`${view}-no-overflow-${width}-${theme}`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  if (!((width === 390 && theme === "light") || (width === 1440 && theme === "dark"))) return;
  const name = `${view}-${width}-${theme}.png`;
  await page.screenshot({ path: resolve(output, name), fullPage: true }); proof.captures.push(name);
}
