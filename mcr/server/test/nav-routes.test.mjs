import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { DEFAULT_ROUTE, resolveRoute } from "../../frontend/scripts/lib/route.js";

const frontend = new URL("../../frontend/", import.meta.url);
const html = readFileSync(new URL("index.html", frontend), "utf8");
const app = readFileSync(new URL("scripts/app.js", frontend), "utf8");
const routeTable = app.slice(app.indexOf("const routes = {"), app.indexOf("};", app.indexOf("const routes = {")));
const routes = [...routeTable.matchAll(/^  ([a-z]+): \["(cockpit|workbench)", "([^"]+)"/gm)].map((m) => ({ name: m[1], area: m[2], title: m[3] }));
const groups = [...html.matchAll(/<p class="nav-label" id="nav-group-\d">([^<]+)<\/p>([^]*?)<\/div>/g)].map((m) => ({
  label: m[1].trim(),
  items: [...m[2].matchAll(/data-view="([a-z]+)">[^]*?<\/span>\s*([^<]+?)\s*<\/button>/g)].map((i) => [i[1], i[2].replaceAll("&amp;", "&")]),
}));

test("the navigation tells one story: five groups in a fixed order with the agreed labels", () => {
  assert.deepEqual(groups.map((g) => [g.label.split(" · ")[0], g.items]), [
    ["OVERVIEW", [["dashboard", "Dashboard"]]],
    ["PLAN", [["releases", "Releases & roadmap"], ["backlog", "Backlog"]]],
    ["DELIVERY", [["focus", "Focus"], ["activity", "Activity"], ["evidence", "Evidence"]]],
    ["RESOURCES", [["tokens", "Tokens & costs"], ["machine", "Machine"], ["services", "Environments & services"]]],
    ["WORKBENCH", [["guardrails", "Guardrails"], ["workbench", "Agent Workbench"], ["tasks", "Tasks & revisions"], ["learning", "Learning loops"]]],
  ]);
});

test("every navigation entry has a route and a content block; no route is unreachable or duplicated", () => {
  const navigation = groups.flatMap((g) => g.items.map(([name]) => name));
  assert.deepEqual([...navigation].sort(), routes.map((r) => r.name).sort());
  assert.equal(new Set(navigation).size, navigation.length);
  for (const { name } of routes) assert.ok(existsSync(new URL(`blocks/${name}.html`, frontend)), `blocks/${name}.html`);
});

test("the default route is the dashboard and the retired route names are gone", () => {
  assert.equal(DEFAULT_ROUTE, "dashboard");
  for (const retired of ["overview", "phases", "project", "boundaries", "history"]) {
    assert.ok(!routes.some((r) => r.name === retired), retired);
    assert.doesNotMatch(html, new RegExp(`data-view="${retired}"`));
    assert.ok(!existsSync(new URL(`blocks/${retired}.html`, frontend)), `blocks/${retired}.html`);
  }
});

test("routes keep their area; the new Tokens & costs page sits in the cockpit area with its own view section", () => {
  assert.deepEqual(routes.filter((r) => r.area === "workbench").map((r) => r.name).sort(), ["guardrails", "learning", "tasks", "workbench"]);
  assert.match(readFileSync(new URL("blocks/tokens.html", frontend), "utf8"), /id="view-tokens"/);
  assert.match(readFileSync(new URL("blocks/focus.html", frontend), "utf8"), /id="view-focus"/);
  assert.match(readFileSync(new URL("blocks/dashboard.html", frontend), "utf8"), /data-go="tokens"/);
  assert.match(routes.find((r) => r.name === "focus").title, /Focus/);
});

test("an unknown, empty or retired hash falls back to the dashboard; known routes resolve to themselves", () => {
  const table = Object.fromEntries(routes.map((r) => [r.name, r]));
  for (const { name } of routes) assert.equal(resolveRoute(name, table), name);
  for (const hash of ["", "nope", "overview", "phases", "project", "history", "boundaries", "__proto__", "constructor", "toString"]) assert.equal(resolveRoute(hash, table), "dashboard", hash);
  assert.match(app, /resolveRoute\(requested, routes\)/, "the router uses the tested resolver");
});
