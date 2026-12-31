#!/usr/bin/env node
// Synthetic browser regression for the private QA account view. It owns an isolated MCR process and data directory.
import { createRequire } from "node:module";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const packagePath = process.env.MCR_PLAYWRIGHT_PACKAGE;
if (!packagePath) {
  console.error("Set MCR_PLAYWRIGHT_PACKAGE to an installed @playwright/test/package.json.");
  process.exit(2);
}
let chromium;
try {
  const require = createRequire(resolve(packagePath));
  ({ chromium } = require("@playwright/test"));
} catch {
  console.error("MCR browser test could not load the supplied Playwright package.");
  process.exit(2);
}

const checkout = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const entrypoint = join(checkout, "mcr/server/main.mjs");
const fixture = [
  { id: "native-admin", environment: "local-native", label: "Native admin", username: "native-admin@example.test", role: "Administrator", password: "NOT-A-REAL-QA-PASSWORD-native-admin-<safe>&123" },
  { id: "docker-editor", environment: "local-docker", label: "Docker editor", username: "docker-editor@example.test", role: "Editor", password: "NOT-A-REAL-QA-PASSWORD-docker-editor-<safe>&123" },
  { id: "dev-admin", environment: "dev", label: "Development admin", username: "dev-admin@example.test", role: "Administrator", password: "  NOT-A-REAL-QA-PASSWORD-dev-admin-<safe>&123\t\nsecond line\ntrailing  " },
  { id: "dev-editor", environment: "dev", label: "Development editor", username: "dev-editor@example.test", role: "Editor", password: "NOT-A-REAL-QA-PASSWORD-dev-editor-<safe>&123" },
  { id: "stage-admin", environment: "stage", label: "Stage admin", username: "stage-admin@example.test", role: "Administrator", password: "NOT-A-REAL-QA-PASSWORD-stage-admin-<safe>&123" },
  { id: "stage-editor", environment: "stage", label: "Stage editor", username: "stage-editor@example.test", role: "Editor", password: "NOT-A-REAL-QA-PASSWORD-stage-editor-<safe>&123" },
];
const copyCases = [
  { name: "CR", password: "NOT-A-REAL-QA-COPY-CANARY-before\rafter", fallback: false },
  { name: "CRLF", password: "NOT-A-REAL-QA-COPY-CANARY-before\r\nafter", fallback: false },
  { name: "LF", password: "NOT-A-REAL-QA-COPY-CANARY-before\nafter", fallback: true },
  { name: "spaces", password: "  NOT-A-REAL-QA-COPY-CANARY-with-spaces  ", fallback: true },
  { name: "tabs", password: "\tNOT-A-REAL-QA-COPY-CANARY-with-tabs\t", fallback: true },
];
const secrets = [...fixture.map(({ password }) => password), ...copyCases.map(({ password }) => password)];
const sanitize = (value) => secrets.reduce((text, secret) => text.split(secret).join("[synthetic secret]"), String(value)).slice(0, 400);
const report = { checks: [], errors: [], metadata: null, requests: [], externalRequests: [], consoleCanary: false, urlCanary: false };
function check(name, ok, detail = {}) {
  report.checks.push({ name, ok });
  if (!ok) report.errors.push({ name, ...Object.fromEntries(Object.entries(detail).map(([key, value]) => [key, sanitize(value)])) });
}
function within(promise, ms, description) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${description} exceeded ${ms} ms`)), ms);
    timer.unref?.();
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}
async function freePort() {
  const server = createServer();
  await new Promise((resolvePromise, reject) => server.listen(0, "127.0.0.1", resolvePromise).once("error", reject));
  const { port } = server.address();
  await new Promise((resolvePromise, reject) => server.close((error) => error ? reject(error) : resolvePromise()));
  return port;
}
async function stopChild(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  child.kill("SIGTERM");
  const exited = await Promise.race([new Promise((resolvePromise) => child.once("exit", () => resolvePromise(true))), delay(2500).then(() => false)]);
  if (!exited && child.exitCode === null && child.signalCode === null) {
    child.kill("SIGKILL");
    await Promise.race([new Promise((resolvePromise) => child.once("exit", resolvePromise)), delay(1000)]);
  }
}

let tempRoot;
let child;
let browser;
let exitCode = 1;
let watchdogExpired = false;
const wallWatchdog = setTimeout(() => {
  watchdogExpired = true;
  void browser?.close().catch(() => {});
  if (child && child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
}, 120000);
wallWatchdog.unref?.();
try {
  tempRoot = await mkdtemp(join(tmpdir(), "mcr-qa-browser-"));
  const stateDir = join(tempRoot, "state");
  await mkdir(stateDir, { mode: 0o700 });
  await writeFile(join(tempRoot, ".accounts.json"), `${JSON.stringify({ version: 1, accounts: fixture })}\n`, { mode: 0o600 });
  const port = await freePort();
  let base = `http://127.0.0.1:${port}/`;
  await writeFile(join(tempRoot, ".env"), [
    `MCR_PORT=${port}`, "MCR_BIND=127.0.0.1", `MCR_DATA_DIR=${stateDir}`,
    `MCR_DEV_BASE_URL=${base}`, `MCR_STAGE_BASE_URL=${base}`,
    "MCR_PROBE_MODE=native", "MCR_PROBE_HOST=127.0.0.1", "MCR_SOURCE_INTERVAL=3600",
    `CADDY_PORT=${port}`, `NGINX_PORT=${port}`, `MAILER_WEB_PORT=${port}`,
    `ADMINER_PORT=${port}`, `PHPMYADMIN_PORT=${port}`, `NATIVE_PUBLIC_PORT=${port}`,
    `NATIVE_ADMIN_PORT=${port}`, `SYMFONY_PORT=${port}`, `NATIVE_MAILER_WEB_PORT=${port}`,
    `PUBLIC_DEV_PORT=${port}`, `ADMIN_DEV_PORT=${port}`, `SSR_PORT=${port}`,
  ].join("\n") + "\n", { mode: 0o600 });
  const childEnv = { PATH: process.env.PATH ?? "/usr/bin:/bin", TZ: "UTC", MCR_PROJECT_ROOT: tempRoot };
  if (process.env.TMPDIR) childEnv.TMPDIR = process.env.TMPDIR;
  child = spawn(process.execPath, [entrypoint], { cwd: checkout, env: childEnv, stdio: ["ignore", "ignore", "ignore"] });
  child.on("error", () => {});
  const readyUntil = Date.now() + 20000;
  let ready = false;
  while (Date.now() < readyUntil && child.exitCode === null && child.signalCode === null) {
    try {
      const response = await fetch(`${base}api/health`, { signal: AbortSignal.timeout(500) });
      if (response.ok) { ready = true; break; }
    } catch { /* The isolated MCR is still starting. */ }
    await delay(200);
  }
  if (!ready) throw new Error("isolated MCR did not become ready");

  browser = await chromium.launch({ headless: true, args: ["--host-resolver-rules=MAP mcr.qa.test 127.0.0.1"] });
  async function open(width, theme) {
    const context = await browser.newContext({ viewport: { width, height: 1000 }, colorScheme: theme });
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    page.on("pageerror", (error) => report.errors.push({ name: "pageerror", message: sanitize(error.message) }));
    page.on("console", (message) => { if (secrets.some((secret) => message.text().includes(secret))) report.consoleCanary = true; });
    page.on("request", (request) => {
      const url = new URL(request.url());
      let decodedUrl = request.url();
      try { decodedUrl = decodeURIComponent(decodedUrl); } catch { /* Keep the encoded URL for canary checks. */ }
      if (secrets.some((secret) => decodedUrl.includes(secret))) report.urlCanary = true;
      if (["/api/qa-accounts", "/api/snapshot", "/api/services"].includes(url.pathname) || url.pathname.includes("/api/qa-accounts/")) {
        report.requests.push({ method: request.method(), path: url.pathname, bodyBytes: (request.postData() ?? "").length, guard: request.headers()["x-mcr-request"] ?? null });
      }
    });
    await page.addInitScript(() => {
      window.__legacyAttempts = 0;
      const originalCopy = document.execCommand.bind(document);
      document.execCommand = (...args) => { if (args[0] === "copy") window.__legacyAttempts++; return originalCopy(...args); };
      window.__denyClipboard = false; window.__clip = ""; window.__delayReveal = 0; window.__holdReveal = false; window.__releaseReveal = null; window.__delaying = false;
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (value) => { if (window.__denyClipboard) throw new Error("denied"); window.__clip = value; } } });
      const original = window.fetch.bind(window);
      window.fetch = async (...args) => {
        const response = await original(...args);
        if (String(args[0]).endsWith("/reveal") && (window.__delayReveal || window.__holdReveal)) {
          const body = await response.json(); window.__delaying = true;
          if (window.__holdReveal) await new Promise((resolvePromise) => { window.__releaseReveal = resolvePromise; });
          else await new Promise((resolvePromise) => setTimeout(resolvePromise, window.__delayReveal));
          window.__delaying = false; window.__releaseReveal = null;
          return new Response(JSON.stringify(body), { status: response.status, headers: { "Content-Type": "application/json" } });
        }
        return response;
      };
    });
    await page.route("**/*", (route) => {
      if (new URL(route.request().url()).origin === new URL(base).origin) return route.continue();
      report.externalRequests.push(new URL(route.request().url()).origin);
      return route.abort();
    });
    await page.goto(`${base}#services`);
    await page.locator(".qa-account-row").first().waitFor({ state: "attached" });
    await page.locator("#services-directory .environment-table tbody tr").first().waitFor({ state: "attached" });
    if (await page.locator("html").getAttribute("data-theme") !== theme) await page.locator("#theme").click();
    return { context, page };
  }
  const groupOf = (page) => page.locator('.qa-account-group[data-qa-environment="dev"]');
  async function rowOf(page) {
    const group = groupOf(page);
    if (await group.getAttribute("open") === null) await group.locator("summary").click();
    return group.locator(".qa-account-row").first();
  }
  async function containsSecret(page) { return page.evaluate((values) => values.some((value) => document.body.textContent.includes(value)), secrets); }
  async function show(page) {
    const row = await rowOf(page);
    await row.getByRole("button", { name: /^Show password/ }).click();
    await page.waitForFunction((values) => values.some((value) => document.body.textContent.includes(value)), secrets);
    return row;
  }

  for (const width of [390, 1024, 1440, 3840]) for (const theme of ["light", "dark"]) {
    const postsBeforeOpen = report.requests.filter(({ method }) => method === "POST").length;
    const { context, page } = await open(width, theme);
    const metadata = await page.evaluate(async () => (await (await fetch("/api/qa-accounts")).json()).accounts);
    const safeMetadata = Array.isArray(metadata) && metadata.length === fixture.length && metadata.every((account, index) => account.id === fixture[index].id && account.username === fixture[index].username && !Object.hasOwn(account, "password"));
    report.metadata ??= Array.isArray(metadata) ? metadata.map(({ id, username, environment }) => ({ id, username, environment })) : null;
    check(`metadata-only-${width}-${theme}`, safeMetadata && !await containsSecret(page) && await page.locator(".qa-account-row").count() === fixture.length);
    if (!safeMetadata) throw new Error("synthetic metadata preflight did not match the fixture");
    check(`four-account-groups-${width}-${theme}`, (await page.locator(".qa-account-group").evaluateAll((nodes) => nodes.map((node) => node.dataset.qaEnvironment))).join(",") === "local-native,local-docker,dev,stage");
    check(`no-auto-reveal-${width}-${theme}`, report.requests.filter(({ method }) => method === "POST").length === postsBeforeOpen);
    const row = await rowOf(page);
    const metrics = await page.evaluate(() => ({ width: innerWidth, scroll: document.documentElement.scrollWidth }));
    check(`layout-${width}-${theme}`, metrics.scroll <= metrics.width, metrics);
    const heights = await row.locator("button").evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().height));
    const minHeight = width <= 650 ? 44 : 36;
    check(`touch-${width}-${theme}`, heights.every((height) => height >= minHeight), { heights, minHeight });
    const active = await show(page);
    const passwordText = await active.locator(".qa-account-password code").textContent();
    check(`text-safe-${width}-${theme}`, secrets.includes(passwordText) && await active.locator("safe").count() === 0);
    await active.getByRole("button", { name: /^Hide password/ }).click();
    check(`hide-${width}-${theme}`, !await containsSecret(page));
    await show(page); await page.locator('[data-view="focus"]').click();
    check(`route-clear-${width}-${theme}`, !await containsSecret(page));
    await context.close();
  }

  const timeoutCase = await open(1440, "light");
  await timeoutCase.page.clock.install();
  let timeoutRow = await show(timeoutCase.page);
  check("show-password-visible-before-timeout", await containsSecret(timeoutCase.page));
  await timeoutCase.page.clock.fastForward(60001);
  await timeoutCase.page.getByText("Displayed QA password cleared after 60 seconds.", { exact: true }).waitFor();
  check("show-password-auto-hides-after-60-seconds", !await containsSecret(timeoutCase.page) && await timeoutRow.getByRole("button", { name: /^Show password/ }).getAttribute("aria-pressed") === "false");
  timeoutRow = await show(timeoutCase.page);
  check("show-password-can-be-revealed-again-after-timeout", await containsSecret(timeoutCase.page) && await timeoutRow.getByRole("button", { name: /^Hide password/ }).getAttribute("aria-pressed") === "true");
  await timeoutCase.context.close();

  const pollCase = await open(1440, "light");
  let pollRow = await show(pollCase.page);
  const completedResponse = async (path) => {
    const response = await pollCase.page.waitForResponse((item) => new URL(item.url()).pathname === path, { timeout: 26000 });
    // Chromium can leave finished() pending on a bodyless 304 even though the response is complete.
    if (response.status() !== 304) await within(response.finished(), 5000, `${path} response completion`);
    return response;
  };
  const nextSnapshot = completedResponse("/api/snapshot");
  const nextServices = completedResponse("/api/services");
  const [snapshotResponse, servicesResponse] = await Promise.all([nextSnapshot, nextServices]);
  check("automatic-snapshot-poll-completes", snapshotResponse.ok() || snapshotResponse.status() === 304);
  check("automatic-services-refresh-completes", servicesResponse.ok());
  check("automatic-refresh-preserves-visible-password", await containsSecret(pollCase.page));

  await pollCase.page.evaluate(() => { window.__holdReveal = true; });
  await pollRow.getByRole("button", { name: /^Hide password/ }).click();
  pollRow = await rowOf(pollCase.page);
  const waitingSnapshot = completedResponse("/api/snapshot");
  const waitingServices = completedResponse("/api/services");
  await pollRow.getByRole("button", { name: /^Show password/ }).click();
  await pollCase.page.getByText(/Requesting password for/).waitFor();
  await pollCase.page.waitForFunction(() => window.__delaying);
  const [duringSnapshot, duringServices] = await Promise.all([waitingSnapshot, waitingServices]);
  check("poll-during-delayed-reveal-completes", (duringSnapshot.ok() || duringSnapshot.status() === 304) && duringServices.ok());
  check("reveal-remains-pending-through-automatic-poll", await pollCase.page.evaluate(() => window.__delaying));
  await pollCase.page.evaluate(() => { window.__holdReveal = false; window.__releaseReveal?.(); });
  await pollCase.page.waitForFunction((values) => values.some((value) => document.body.textContent.includes(value)), secrets, { timeout: 8000 });
  check("delayed-reveal-completes-across-poll", await containsSecret(pollCase.page) && await pollRow.getByRole("button", { name: /^Hide password/ }).isEnabled());
  check("delayed-reveal-not-stuck-requesting", !await pollCase.page.getByText(/Requesting password for/).count());
  check("canary-absent-from-url-after-reveal", !secrets.some((secret) => decodeURIComponent(pollCase.page.url()).includes(secret)));
  await pollCase.context.close();

  const priorPosts = report.requests.filter(({ method }) => method === "POST").length;
  const { context, page } = await open(1440, "light");
  let row = await rowOf(page);
  const beforePosts = report.requests.filter(({ method }) => method === "POST").length;
  check("no-automatic-reveal-before-click", beforePosts === priorPosts);
  await row.getByRole("button", { name: /^Copy password/ }).click();
  await page.waitForFunction((values) => window.__clip === values[2], secrets);
  check("copy-without-show", !await containsSecret(page));
  const post = report.requests.findLast(({ method }) => method === "POST");
  check("copy-selected-only-bodyless", report.requests.filter(({ method }) => method === "POST").length === beforePosts + 1 && post?.path.endsWith("/dev-admin/reveal") && post.bodyBytes === 0 && post.guard === "1");
  await page.evaluate(() => { window.__denyClipboard = true; });
  await row.getByRole("button", { name: /^Copy password/ }).click();
  await page.getByText(/Could not copy the website password/).waitFor();
  check("clipboard-failure-hidden", !await containsSecret(page));
  check("clipboard-refusal-does-not-run-legacy-copy", await page.evaluate(() => window.__legacyAttempts === 0));
  async function copyFixturePassword(password) {
    const accounts = fixture.map(account => account.id === "dev-admin" ? { ...account, password } : account);
    await writeFile(join(tempRoot, ".accounts.json"), `${JSON.stringify({ version: 1, accounts })}\n`, { mode: 0o600 });
  }
  await page.evaluate(() => { window.__denyClipboard = false; });
  for (const item of copyCases) {
    await copyFixturePassword(item.password);
    await page.evaluate(() => { window.__clip = null; });
    await row.getByRole("button", { name: /^Copy password/ }).click();
    await page.waitForFunction(expected => window.__clip === expected, item.password);
    check(`clipboard-api-exact-${item.name}`, await page.evaluate(expected => window.__clip === expected, item.password));
    check(`clipboard-api-no-dom-${item.name}`, !await containsSecret(page) && await page.locator("textarea.sr-only").count() === 0);
  }
  await copyFixturePassword(fixture[2].password);
  await page.evaluate(() => { window.__denyClipboard = false; });
  await show(page); await groupOf(page).locator("summary").click();
  await page.waitForFunction((values) => !values.some((value) => document.body.textContent.includes(value)), secrets);
  check("collapse-clears", !await containsSecret(page));
  await show(page); await page.locator("#services-refresh").click();
  check("check-now-clears", !await containsSecret(page));
  await page.waitForTimeout(300); await show(page);
  await page.locator("#refresh-data").click();
  check("global-refresh-clears", !await containsSecret(page));
  await page.waitForTimeout(300); await show(page);
  await page.evaluate(() => { Object.defineProperty(document, "hidden", { value: true, configurable: true }); document.dispatchEvent(new Event("visibilitychange")); });
  check("tab-hidden-clears", !await containsSecret(page));
  await page.evaluate(() => { Object.defineProperty(document, "hidden", { value: false, configurable: true }); document.dispatchEvent(new Event("visibilitychange")); });
  await show(page); check("visible-again-can-show", await containsSecret(page));
  await rowOf(page).then((item) => item.getByRole("button", { name: /^Hide password/ }).click());
  await page.evaluate(() => { window.__delayReveal = 600; });
  row = await rowOf(page); await row.getByRole("button", { name: /^Show password/ }).click(); await page.waitForFunction(() => window.__delaying);
  await page.locator('[data-view="focus"]').click(); await page.waitForTimeout(750);
  check("late-response-after-leave-discarded", !await containsSecret(page));
  await page.locator('[data-view="services"]').click(); row = await rowOf(page);
  await row.getByRole("button", { name: /^Show password/ }).click(); await page.waitForFunction(() => window.__delaying);
  await groupOf(page).locator("summary").click(); await page.waitForTimeout(750);
  check("late-response-after-collapse-discarded", !await containsSecret(page));
  await page.evaluate(() => { window.__delayReveal = 0; });
  await page.route("**/api/qa-accounts", (route) => route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "not_configured" }) }));
  await page.locator("#services-refresh").click(); await page.getByText("QA accounts are not configured.", { exact: true }).waitFor();
  check("optional-metadata-failure-clears-account-rows", await page.locator(".qa-account-row").count() === 0 && await page.locator(".qa-account-group").count() === 0 && !await containsSecret(page));
  check("optional-metadata-failure-keeps-service-directory", await page.locator("#services-directory .environment-table tbody tr").count() === 5);
  await page.unroute("**/api/qa-accounts"); await page.locator("#services-refresh").click(); await page.getByText("6 QA accounts available.", { exact: true }).waitFor();
  await page.waitForFunction((count) => document.querySelectorAll(".qa-account-row").length === count, fixture.length);
  check("metadata-recovery-restores-synthetic-rows", await page.locator(".qa-account-row").count() === fixture.length);
  await show(page);
  await page.route("**/api/qa-accounts", (route) => route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: "QA accounts unavailable on this network" }) }));
  await page.locator("#services-refresh").click();
  await page.getByText("QA accounts are unavailable on this network.", { exact: true }).waitFor();
  check("network-denial-clears-secrets-and-controls", !await containsSecret(page) && await page.locator(".qa-account-row").count() === 0);
  await page.unroute("**/api/qa-accounts"); await page.locator("#services-refresh").click();
  await page.waitForFunction((count) => document.querySelectorAll(".qa-account-row").length === count, fixture.length);
  check("loopback-recovery-restores-controls", await page.locator(".qa-account-row").count() === fixture.length);
  await show(page);
  await page.route("**/api/qa-accounts/*/reveal", (route) => route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: "QA accounts unavailable on this network" }) }));
  // Another account's reveal can be denied after a restart while a prior password is still on screen.
  const second = page.locator('[data-qa-environment="dev"] .qa-account-row').nth(1);
  await second.getByRole("button", { name: /^Show password/ }).click();
  await page.getByText("QA accounts are unavailable on this network.", { exact: true }).waitFor();
  check("reveal-network-denial-clears-existing-secrets", !await containsSecret(page) && await page.locator(".qa-account-row").count() === 0);
  await page.unroute("**/api/qa-accounts/*/reveal");
  check("no-secret-in-storage", await page.evaluate((values) => !values.some((value) => JSON.stringify([localStorage, sessionStorage]).includes(value)), secrets));
  await context.close();
  // #680: restart only this synthetic preview with a configured non-loopback Host.
  // A test-only DNS mapping points that name to the preview. This proves browser policy,
  // not a second-machine LAN connection; the PR records actual LAN evidence separately.
  await stopChild(child);
  child = spawn(process.execPath, [entrypoint], { cwd: checkout, env: { ...childEnv, MCR_BIND: "0.0.0.0", MCR_HOSTS: "mcr.qa.test" }, stdio: ["ignore", "ignore", "ignore"] });
  child.on("error", () => {});
  let lanReady = false;
  const lanUntil = Date.now() + 20000;
  while (Date.now() < lanUntil && child.exitCode === null && child.signalCode === null) {
    try {
      if ((await fetch(`${base}api/health`, { signal: AbortSignal.timeout(500) })).ok) { lanReady = true; break; }
    } catch { /* The isolated LAN preview is starting. */ }
    await delay(200);
  }
  if (!lanReady) throw new Error("isolated LAN preview did not become ready");
  base = `http://mcr.qa.test:${port}/`;
  const lanCase = await open(390, "dark");
  check("configured-lan-four-environments", await lanCase.page.locator(".qa-account-group").count() === 4);
  check("configured-lan-http-is-not-secure-context", !await lanCase.page.evaluate(() => isSecureContext));
  await show(lanCase.page);
  check("configured-lan-explicit-show", await containsSecret(lanCase.page));
  const lanRow = await rowOf(lanCase.page);
  await lanRow.getByRole("button", { name: /^Hide password/ }).click();
  await lanCase.page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
    const copy = document.execCommand.bind(document);
    window.__legacyCopy = null;
    document.execCommand = (command) => {
      const field = document.activeElement;
      const result = copy(command);
      window.__legacyCopy = { command, value: field.value, result };
      return result;
    };
  });
  await lanRow.getByRole("button", { name: /^Copy password/ }).click();
  await lanCase.page.getByText(/website password copied\./).waitFor();
  check("configured-lan-http-copy-fallback", await lanCase.page.evaluate((expected) => window.__legacyCopy?.command === "copy" && window.__legacyCopy?.result === true && window.__legacyCopy?.value === expected, secrets[2]));
  check("configured-lan-copy-leaves-no-password-node", !await containsSecret(lanCase.page) && await lanCase.page.locator("textarea.sr-only").count() === 0);
  for (const item of copyCases) {
    await copyFixturePassword(item.password);
    await lanCase.page.evaluate(() => { window.__legacyCopy = null; });
    await lanRow.getByRole("button", { name: /^Copy password/ }).click();
    if (item.fallback) {
      await lanCase.page.getByText(/website password copied\./).waitFor();
      check(`clipboard-http-exact-${item.name}`, await lanCase.page.evaluate(expected => window.__legacyCopy?.result === true && window.__legacyCopy?.value === expected, item.password));
    } else {
      await lanCase.page.getByText(/this browser would change its line endings/).waitFor();
      check(`clipboard-http-refuses-normalization-${item.name}`, await lanCase.page.evaluate(() => window.__legacyCopy === null));
    }
    check(`clipboard-http-cleanup-${item.name}`, !await containsSecret(lanCase.page) && await lanCase.page.locator("textarea.sr-only").count() === 0);
  }
  await copyFixturePassword(fixture[2].password);
  await lanCase.page.route("**/api/qa-accounts", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ accounts: [] }) }));
  await lanCase.page.locator("#services-refresh").click();
  await lanCase.page.getByText("No QA accounts are configured.", { exact: true }).waitFor();
  check("empty-accounts-preserve-four-groups", await lanCase.page.locator(".qa-account-group").count() === 4 && await lanCase.page.locator(".qa-account-row").count() === 0);
  check("lan-no-secret-in-storage", await lanCase.page.evaluate((values) => !values.some((value) => JSON.stringify([localStorage, sessionStorage]).includes(value)), secrets));
  await lanCase.context.close();
  check("no-external-requests", report.externalRequests.length === 0);
  check("no-synthetic-canary-in-console", !report.consoleCanary);
  check("no-synthetic-canary-in-request-url", !report.urlCanary);
  if (report.errors.length) throw new Error("browser assertions failed");
  exitCode = 0;
} catch (error) {
  report.errors.push({ name: "runner-error", message: watchdogExpired ? "browser regression exceeded the 120-second wall deadline" : sanitize(error?.message ?? "unexpected browser test failure") });
} finally {
  clearTimeout(wallWatchdog);
  if (watchdogExpired && !report.errors.some(({ message }) => message?.includes("120-second wall deadline"))) report.errors.push({ name: "runner-timeout", message: "browser regression exceeded the 120-second wall deadline" });
  await browser?.close().catch(() => {});
  await stopChild(child);
  if (tempRoot) await rm(tempRoot, { recursive: true, force: true });
  const failed = report.errors.length;
  console.log(JSON.stringify({ checks: report.checks.length, passed: report.checks.filter(({ ok }) => ok).length, failed, errors: report.errors }));
  if (failed) exitCode = 1;
}
process.exitCode = exitCode;
