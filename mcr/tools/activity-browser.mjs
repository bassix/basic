import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { startEntryPreview } from "../server/test/fixtures/entry-preview.mjs";

const require = createRequire(process.env.MCR_PLAYWRIGHT_PACKAGE ?? resolve("frontend/node_modules/@playwright/test/package.json"));
const { chromium, expect } = require("@playwright/test");
const out = resolve(process.env.MCR_ACTIVITY_EVIDENCE_DIR ?? ".cache/mcr-activity-browser");
await mkdir(out, { recursive: true, mode: 0o700 });
const events = [];
function record(file, sender, recipient, event, fields = {}) {
  const id = (events.length + 1).toString(16).padStart(24, "0");
  events.push({ id, file: `synthetic/${file}.md`, sender, recipient, event, issue: 77, turn: 1,
    time: "2026-01-01T10:00:00Z", time_known: true, ...fields });
  return id;
}
const root = record("plan", "human", "planner", "prompt");
const dispatch = record("dispatch", "local-queue", "gpu-runner", "prompt", { parent_request: "plan.md", session: "queue", role: "gpu-dispatch" });
record("gpu", "gpu-runner", "ollama", "prompt", { parent_session: "queue", role: "gpu-development" });
record("response", "ollama", "gpu-runner", "answer", { answers: "gpu.md", role: "gpu-development" });
record("unlinked", "local-queue", "gpu-runner", "prompt", { role: "gpu-dispatch" });
const large = record("bulk", "human", "reviewer", "prompt", { issue: 78 });
for (let i = 0; i < 53; i++) record(`reply-${i}`, "reviewer", "human", "answer", { issue: 78, answers: "bulk.md" });

const fixture = await startEntryPreview(0, { activityEvents: events });
let browser;
try {
  browser = await chromium.launch({ headless: true });
  for (const width of [390, 900, 1440]) for (const theme of ["light", "dark"]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, colorScheme: theme });
    await context.addInitScript(value => localStorage.setItem("mcr.theme", value), theme);
    await context.route("**/*", route => new URL(route.request().url()).origin === fixture.base ? route.continue() : route.abort());
    const page = await context.newPage();
    await page.goto(fixture.base + "/#activity");
    await page.locator("#log-issue").selectOption("77");
    const list = page.locator("#log-list");
    const branch = id => list.locator(`[data-key="branch-${id}"]`);
    const rootToggle = branch(root);
    const response = list.getByRole("button", { name: /ollama → gpu-runner/ });
    await expect(response).toBeVisible();
    await expect(list.getByText("Starting request not recorded", { exact: false })).toBeVisible();
    await expect(list.locator("ol ol ol").getByRole("button", { name: /ollama → gpu-runner/ })).toBeVisible();
    await rootToggle.focus();
    await page.keyboard.press("Enter");
    await expect(response).toBeHidden();
    // Refresh from the actual source revision, preserving keyboard focus and the closed branch.
    const reloaded = page.waitForResponse(r => r.url().includes("/api/log?"));
    await fixture.publish();
    await page.locator("#refresh-data").click();
    await reloaded;
    await expect(response).toBeHidden();
    await rootToggle.focus();
    await page.keyboard.press("Space");
    await expect(response).toBeVisible();
    await branch(dispatch).focus();
    assert.equal(await list.evaluate(node => node.scrollWidth <= node.clientWidth), true);
    if (width !== 900) await page.screenshot({ path: resolve(out, `activity-${width}-${theme}.png`) });
    await response.click();
    await expect(page.getByRole("dialog")).toContainText("Synthetic preview log");
    await page.keyboard.press("Escape");
    await page.locator("#log-issue").selectOption("78");
    await list.getByRole("button", { name: "More related activity on page 2" }).click();
    await expect(page.locator("#log-paging-fields").getByLabel("Go to page")).toHaveAttribute("aria-valuetext", "Page 2 of 3");
    await list.getByRole("button", { name: "Parent on page 1" }).first().click();
    await expect(list.locator(`[data-log-id="${large}"]`)).toBeFocused();
    const size = page.locator("#log-paging-fields").getByLabel("Items per page");
    await size.selectOption("10");
    await expect(page.locator("#log-paging-fields").getByLabel("Go to page")).toHaveAttribute("aria-valuetext", "Page 1 of 6");
    const pageNumber = page.locator("#log-paging-fields").getByLabel("Go to page");
    await pageNumber.fill("4");
    await pageNumber.press("Enter");
    await expect(page.locator("#log-paging-fields").getByLabel("Go to page")).toHaveAttribute("aria-valuetext", "Page 4 of 6");
    await page.locator("#log-scope").selectOption("recent");
    await expect(list.locator("summary, .log-toggle")).toHaveCount(0);
    await context.close();
    console.log(`PASS Activity ${width}px ${theme}`);
  }
} finally {
  await browser?.close();
  await fixture.close();
}
