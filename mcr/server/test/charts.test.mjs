// Tests for the chart geometry and the visible range of the dashboard (issue #46, mcr/frontend/scripts/lib/charts.js,
// views/dashboard.js): pure functions, no DOM.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { columnLayout, niceMax } from "../../frontend/scripts/lib/charts.js";
import { formatCompact, formatNumber } from "../../frontend/scripts/lib/format.js";
import { activeRange, AGENTS, COST_AGENTS, createDashboard, DEFAULT_TOKEN_LABELS, formatAgentTokenSummary, localTokenText, median, renderCharts, renderCost, renderTokenPage, tokenCompleteness, tokenSourceText } from "../../frontend/scripts/views/dashboard.js";
import { createTokensView, totalsCsv } from "../../frontend/scripts/views/tokens.js";
import { buildCost, tokenTotals } from "../cost.mjs";
import { dailySeries } from "../metrics/series.mjs";
import { historyDailySeries } from "../log-history-series.mjs";
import { buildMetrics } from "../metrics/index.mjs";

const days = ["2026-10-23", "2026-10-24", "2026-10-25"];

test("Tokens and costs each have a panel above top issues", () => {
  const html = readFileSync(new URL("../../frontend/blocks/tokens.html", import.meta.url), "utf8");
  assert.deepEqual([...html.matchAll(/<article [^>]*aria-labelledby="([^"]+)"/g)].map(m => m[1]),
    ["tk-tokens-title", "tk-cost-title", "tk-totals-title", "tk-issue-title"]);
  assert.match(html, /id="tk-tokens-chart"[\s\S]*id="tk-cost-chart"[\s\S]*id="tk-issue-table"/);
});

describe("Chart geometry (issue #46)", () => {
  test("axis maximum is 1, 2 or 5 times a power of ten", () => {
    assert.deepEqual([3, 8, 12, 4_200_000, 0].map(niceMax), [5, 10, 20, 5_000_000, 1]);
  });

  test("stacked columns: one bar per day with a 2 px gap, only the top segment rounded, at most 24 px wide", () => {
    const layout = columnLayout({ days, series: [{ className: "a", values: [1, 0, 2] }, { className: "b", values: [1, 0, 0] }], width: 600 });
    const [first, empty, last] = layout.columns;
    assert.equal(layout.max, 2);
    assert.deepEqual(first.marks.map((m) => [m.className, m.rounded]), [["a", false], ["b", true]]);
    assert.ok(first.marks[0].y - (first.marks[1].y + first.marks[1].height) >= 2 - 1e-9, "2 px surface gap between segments");
    assert.equal(empty.marks.length, 0);
    assert.ok(last.marks.every((m) => m.width <= 24));
  });

  test("grouped columns stand side by side; all zero yields no layout", () => {
    const layout = columnLayout({ days, series: [{ className: "a", values: [3, 0, 0] }, { className: "b", values: [1, 0, 0] }], width: 600, grouped: true });
    const [a, b] = layout.columns[0].marks;
    assert.ok(b.x >= a.x + a.width + 2 - 1e-9);
    assert.equal(layout.max, 5);
    assert.equal(columnLayout({ days, series: [{ className: "a", values: [0, 0, 0] }], width: 600 }), null);
  });
});

test("both token views describe measured local subtotals without relabelling missing provenance", () => {
  const log = [{ day: "d1", tokens: { ollama: 26 } }, { day: "d2", tokens: { ollama: null } }];
  const cost = [{ day: "d1", local_sources: { gpu: 15, ollama: 7 } }];
  assert.equal(localTokenText(log, cost), "Local AI: 26 recorded tokens (Local GPU runner: 15, recorded as Ollama: 7, unspecified: 4)");
  assert.equal(localTokenText(log, []), "Local AI: 26 recorded tokens");
  assert.equal(localTokenText(log.slice(1), cost), "Local AI usage unavailable");
});

describe("Visible range of the dashboard (issue #46)", () => {
  const day = (merged, prompts) => ({ gitea: { merged, opened: 0, closed: 0, runs: { success: 0, failure: 0, other: 0 } }, log: { prompts, tokens: { claude: 0, codex: 0, ollama: 0 } } });
  const series = (activity) => ({ days: activity.map((_, i) => `d${i}`), gitea: activity.map((a) => a.gitea), log: activity.map((a) => a.log) });
  test("leading empty days are left out, at least seven days stay", () => {
    const fourteen = series([...Array(10).fill(day(0, 0)), day(1, 0), day(0, 2), day(0, 0), day(3, 0)]);
    assert.equal(activeRange(fourteen), 7, "activity from day 10, but seven days stay");
    const busy = series([day(0, 0), day(0, 1), ...Array(12).fill(day(0, 0))]);
    assert.equal(activeRange(busy), 1);
    assert.equal(activeRange(series(Array(14).fill(day(0, 0)))), 7, "no activity at all: the last seven days");
    const unmetered = series(Array(14).fill(day(0, 0)));
    unmetered.log[0] = { ...unmetered.log[0], missing: 2 };
    assert.equal(activeRange(unmetered), 0, "answers without usage data keep their day");
  });
});

describe("Median of the guideline summary (issue #63)", () => {
  test("an even count averages the middle pair", () => {
    assert.deepEqual([median([1, 3]), median([1, 2, 9]), median([])], [2, 2, null]);
  });
});

describe("Chart interaction (issue #63)", () => {
  // A small document for SVG and HTML elements; querySelector finds the details element of the table view.
  function node(tag) {
    const n = { tag, children: [], attributes: {}, className: "", textContent: "", hidden: false, open: false, listeners: {}, style: { setProperty() {} }, classList: { toggle() {} } };
    n.setAttribute = (k, v) => (n.attributes[k] = String(v));
    n.append = (...c) => {
      n.children.push(...c);
      // CSV reads the parent cell's textContent, including nested sort buttons.
      if (tag === "th") n.textContent += c.map(child => child.textContent).join("");
    };
    n.replaceChildren = (...c) => (n.children = c);
    n.addEventListener = (type, fn) => (n.listeners[type] = fn);
    n.querySelector = (selector) => find(n, (x) => selector === "details.chart-table" ? x.tag === "details" && x.className.includes("chart-table") : ["details", "p"].includes(selector) && x.tag === selector);
    return n;
  }
  const find = (n, test) => (test(n) ? n : n.children?.map((c) => (typeof c === "object" ? find(c, test) : null)).find(Boolean) ?? null);
  const all = (n, test, out = []) => (test(n) && out.push(n), (n.children ?? []).forEach((c) => typeof c === "object" && all(c, test, out)), out);
  function tokenView(t, gap = false, repository = null) {
    const html = readFileSync(new URL("../../frontend/blocks/tokens.html", import.meta.url), "utf8");
    const elements = new Map([...html.matchAll(/id="([^"]+)"/g)].map(([, id]) => [id, node("div")]));
    const previous = globalThis.document;
    t.after(() => { globalThis.document = previous; });
    globalThis.document = {
      createElement: node, createElementNS: (_, tag) => node(tag),
      createTextNode: text => ({ textContent: text }), getElementById: id => elements.get(id),
    };
    const chips = {};
    for (const key of ["period", "service", "grouping"]) {
      const group = html.split(`id="tk-${key}"`)[1].split("</div>")[0];
      chips[key] = {};
      for (const [, pressed, name, value, label] of group.matchAll(/<button aria-pressed="(true|false)" [^>]+data-(period|service|grouping)="([^"]+)">([^<]+)/g)) {
        const button = node("button");
        button.dataset = { [name]: value };
        button.textContent = label;
        button.setAttribute("aria-pressed", pressed);
        chips[key][value] = button;
      }
      elements.get(`tk-${key}`).querySelectorAll = () => Object.values(chips[key]);
    }
    const calendar = Array.from({ length: 100 }, (_, i) => new Date(Date.UTC(2026, 0, i + 1)).toISOString().slice(0, 10));
    const logRows = [
      { day: calendar[0], issue: 1, agent: "claude", input: 400 },
      { day: calendar.at(-31), issue: 1, agent: "claude", input: 200 },
      { day: calendar.at(-15), issue: 1, agent: "claude", input: 100 },
      { day: calendar.at(-1), issue: 1, agent: "claude", input: 10 },
      { day: calendar.at(-1), issue: 1, agent: "codex", input: 20 },
      { day: calendar.at(-1), issue: 2, agent: "agy", input: 12 },
      { day: calendar.at(-1), issue: 3, agent: "ollama", input: 8 },
      ...Array.from({ length: 21 }, (_, i) => ({ day: calendar[0], issue: i + 10, agent: "agy", input: 1 })),
    ].map(row => ({ ...row, model: "test" }));
    const cost = buildCost({ days: calendar, logRows, sourceRows: [], table: { models: { test: { input: 10000 } } } });
    assert.equal(cost.issues.rows[0].tokens, 30);
    const series = { days: calendar, cost, log: calendar.map(day => ({ day, tokens: { claude: 1, codex: 2, agy: 3, ollama: 4 } })) };
    if (gap) series.log[calendar.length - 2] = { day: calendar.at(-2), gap: true, tokens: {} };
    series.totals = tokenTotals(series.log, cost.log);
    const view = createTokensView();
    view.show(true);
    series.issue_repository = repository;
    const issues = [
      { number: 2, title: "Chart labels", estimate: { points: 10 } },
      { number: 3, title: "Chart colors", estimate: { points: 2 } },
      { number: 30, title: "Archived change" },
    ];
    view.render({ snapshot: { objects: { gitea: { issues } }, metrics: { "K-08": { value: series } } } });
    return {
      chips, elements,
      rows: () => all(find(elements.get("tk-issue-table"), x => x.tag === "tbody"), x => x.tag === "tr")
        .map(row => row.children.map(cell => cell.textContent)),
    };
  }

  test("recent usage and Gitea both respect project start", () => {
    const series = dailySeries([], null, new Date("2026-10-25T10:00Z"), 14, { projectStart: "2026-10-24" });
    assert.deepEqual(series.days, days.slice(1));
    assert.deepEqual(series.gitea_days, series.days);
  });

  test("token and cost charts fit the card and keep distinct ticks at every period", t => {
    const { chips, elements } = tokenView(t);
    const figures = ["tk-tokens-chart", "tk-cost-chart"].map(id => elements.get(id));
    assert.deepEqual(Object.keys(chips.period), ["14", "30", "90", "all"]);
    for (const width of [240, 390, 1000, 1440]) {
      for (const figure of figures) figure.clientWidth = width;
      for (const [period, chip] of Object.entries(chips.period)) {
        chip.listeners.click();
        for (const figure of figures) {
          const plots = all(figure, n => n.className === "chart-plot");
          assert.ok(plots.length);
          for (const plot of plots) {
            assert.equal(plot.style.minWidth, undefined);
            const svg = plot.children[0];
            assert.equal(svg.attributes.width, "100%");
            const units = Number(svg.attributes.viewBox.split(" ")[2]);
            const labels = all(svg, n => n.attributes?.["text-anchor"] === "middle");
            assert.equal(labels.at(-1).textContent, "10.04.");
            const ticks = labels.map(n => Number(n.attributes.x));
            assert.ok(ticks.length && ticks.at(-1) < units);
            assert.ok(ticks.every((x, i) => !i || x - ticks[i - 1] >= 43.99));
            const hits = all(svg, n => n.tag === "rect");
            assert.equal(hits.length, period === "all" ? 100 : Number(period));
            const last = hits.at(-1).attributes;
            const right = Number(last.x) + Number(last.width);
            assert.ok(Math.abs(right - (units - 22)) < 1e-6);
            assert.ok(Math.abs(ticks.at(-1) - (right - Number(last.width) / 2)) < 1e-6);
            const bar = all(svg, n => n.tag === "path").at(-1);
            const x = Number(bar.attributes.d.slice(1).split(",")[0]);
            assert.ok(x >= Number(last.x) && x < right);
          }
        }
      }
    }
  });

  test("issue links, search and numeric sorting combine with both filters and independent totals sorting", t => {
    const plain = tokenView(t);
    assert.equal(plain.rows()[0][0], "#1");
    assert.equal(find(plain.elements.get("tk-issue-table"), x => x.tag === "a"), null);
    const { elements, chips } = tokenView(t, true, { base_url: "https://git.example.test", repository: "team/site" });
    const issues = elements.get("tk-issue-table");
    const totals = elements.get("tk-totals-table");
    const headers = table => find(table, x => x.tag === "thead").children.at(-1).children;
    const sort = (table, index) => headers(table)[index].children[0].listeners.click();
    const numbers = () => all(issues, x => x.tag === "a").map(link => link.textContent);
    const input = elements.get("tk-search");
    function search(value) {
      input.value = value;
      input.listeners.input();
    }
    assert.equal(headers(issues)[2].attributes["aria-sort"], "descending");
    const link = find(issues, x => x.tag === "a");
    assert.equal(link.attributes.href, "https://git.example.test/team/site/issues/1");
    assert.equal(link.attributes.target, "_blank");
    assert.deepEqual(link.attributes.rel.split(" ").sort(), ["noopener", "noreferrer"]);
    search("#30");
    assert.deepEqual(numbers(), ["#30"]);
    search("CHART");
    sort(issues, 1);
    assert.deepEqual(numbers(), ["#3", "#2"]);
    chips.period["14"].listeners.click();
    chips.service.agy.listeners.click();
    assert.deepEqual(numbers(), ["#2"]);
    chips.service.all.listeners.click();
    search("");
    assert.deepEqual(numbers(), ["#3", "#2", "#1"]);
    sort(issues, 1);
    assert.equal(headers(issues)[1].attributes["aria-sort"], "descending");
    assert.deepEqual(numbers(), ["#2", "#3", "#1"]);
    chips.grouping.day.listeners.click();
    for (const direction of ["ascending", "descending"]) {
      sort(totals, 1);
      assert.equal(headers(totals)[1].attributes["aria-sort"], direction);
      assert.equal(find(totals, x => x.tag === "tbody").children.at(-1).children[1].textContent, "–");
    }
    assert.deepEqual(numbers(), ["#2", "#3", "#1"]);
  });

  test("totals default to weeks, follow the period and export the displayed project and footer", t => {
    const { chips, elements } = tokenView(t);
    const table = elements.get("tk-totals-table");
    const rows = tag => find(table, x => x.tag === tag).children;
    const total = () => rows("tfoot")[0].children.at(-2).textContent;
    const [groups, headings] = rows("thead");
    const pairs = groups.children.slice(1);
    assert.deepEqual(pairs.map(cell => cell.textContent), ["Claude Code", "Codex", "agy (Gemini)", "Local AI", "Total"]);
    assert.ok(pairs.every(cell => cell.attributes.colspan === "2" && cell.attributes.scope === "colgroup"));
    const classes = ["totals-series-1", "totals-series-2", "totals-series-4", "totals-series-3", "totals-sum"];
    assert.deepEqual(pairs.map(cell => cell.className), classes);
    for (const row of [headings, ...rows("tbody"), ...rows("tfoot")]) {
      assert.deepEqual(row.children.slice(1).map(cell => cell.className), classes.flatMap(name => [name, name]));
    }
    assert.equal(chips.grouping.week.attributes["aria-pressed"], "true");
    assert.equal(rows("tbody")[0].children[0].textContent, "2026-W15 · 06.04.–12.04.");
    assert.equal(total(), "1.000");
    chips.period["14"].listeners.click();
    assert.equal(total(), "140");
    chips.grouping.day.listeners.click();
    assert.equal(rows("tbody").length, 14);
    assert.equal(rows("tbody")[0].children[0].textContent, "2026-04-10");
    assert.equal(rows("tbody")[0].children.at(-1).textContent, "0,42");
    assert.equal(total(), "140");
    chips.grouping.project.listeners.click();
    assert.equal(rows("tbody").length, 1);
    assert.equal(total(), "1.000");
    assert.equal(chips.period["14"].attributes["aria-pressed"], "true");
    const csv = totalsCsv(all(table, x => x.tag === "tr").map(row => ({ className: row.className, cells: row.children })));
    assert.equal(csv.split("\r\n").length, 3);
    assert.match(csv, /"Claude Code cost \(USD, estimate\)"/);
    assert.match(csv, /"2026-01-01 – 2026-04-10"/);
    assert.match(csv, /\r\n"Total".*"1.000","7,63"$/);
  });

  test("missing observations show dashes and the footer counts unknown agent cells", t => {
    const { chips, elements } = tokenView(t, true);
    chips.period["14"].listeners.click();
    chips.grouping.day.listeners.click();
    const table = elements.get("tk-totals-table");
    const gap = find(table, x => x.tag === "tbody").children[1];
    assert.deepEqual(gap.children.slice(1).map(cell => cell.textContent), Array(10).fill("–"));
    assert.match(elements.get("tk-totals-note").textContent, /^8 unknown daily cells/);
    assert.equal(find(table, x => x.tag === "tfoot").children[0].children.at(-2).textContent, "≥ 130");
  });

  test("project history is selected on load and period chips update both charts and top issues", t => {
    const { chips, elements, rows } = tokenView(t);
    assert.equal(chips.period.all.textContent, "Since project start");
    assert.equal(chips.period.all.attributes["aria-pressed"], "true");
    assert.equal(rows().length, 20);
    for (const [key, count, tokens, cost] of [["all", 100, "730", "$7.30"], ["90", 90, "330", "$3.30"], ["30", 30, "130", "$1.30"], ["14", 14, "30", "$0.30"]]) {
      if (key !== "all") chips.period[key].listeners.click();
      assert.equal(chips.period[key].attributes["aria-pressed"], "true");
      const period = chips.period[key].textContent.toLowerCase();
      for (const id of ["tk-tokens", "tk-cost", "tk-issue"]) assert.ok(elements.get(id + "-title").textContent.includes(period));
      for (const id of ["tk-tokens-chart", "tk-cost-chart"]) {
        const chart = elements.get(id);
        assert.equal(chart.children.length, 4);
        assert.equal(all(chart.children[0], x => x.tag === "rect").length, count);
      }
      assert.equal(rows()[0][2], tokens);
      assert.equal(rows()[0][4], cost);
    }
  });

  test("service chips filter issue numbers, agent totals and charges within the period", t => {
    const { chips, rows } = tokenView(t);
    chips.period["14"].listeners.click();
    for (const [key, issue, tokens, cost] of [["codex", "#1", "20", "$0.20"], ["claude", "#1", "10", "$0.10"], ["agy", "#2", "12", "$0.12"], ["ollama", "#3", "8", "$0"], ["all", "#1", "30", "$0.30"]]) {
      chips.service[key].listeners.click();
      assert.equal(chips.service[key].attributes["aria-pressed"], "true");
      const result = rows();
      assert.equal(result.length, key === "all" ? 3 : 1);
      assert.deepEqual([result[0][0], result[0][2], result[0][4]], [issue, tokens, cost]);
      if (key !== "all") assert.equal(result[0][3], `${chips.service[key].textContent} ${tokens}`);
    }
  });

  test("model markup stays literal in the price unknown list and cost tooltip", (t) => {
    const model = "<img src=x onerror=1>";
    const day = days[0];
    const cost = buildCost({ days: [day], logRows: [], sourceRows: [{ day, agent: "agy", model, input: 10, worktree: "" }] });
    const chart = node("figure");
    const list = node("p");
    const elements = new Map([["tk-cost-chart", chart], ["tk-cost-unknown", list], ["tk-issue-table", node("div")]]);
    const previous = globalThis.document;
    t.after(() => { if (previous) globalThis.document = previous; else delete globalThis.document; });
    globalThis.document = {
      createElement: node, createElementNS: (_, tag) => node(tag),
      createTextNode: text => ({ textContent: text }), getElementById: id => elements.get(id),
    };
    renderCost({ days: [day], cost }, 0);
    assert.equal(list.textContent, `Excluded (price unknown): agy (Gemini) · ${model}`);
    find(chart, x => x.listeners?.pointerenter).listeners.pointerenter();
    const tooltip = find(chart, x => x.className === "chart-tooltip");
    assert.ok(find(tooltip, x => x.tag === "em").textContent.includes(model));
    assert.ok(find(chart, x => x.tag === "title").children[0].textContent.includes(model));
    for (const root of [list, chart]) assert.equal(find(root, x => x.tag === "img" || "innerHTML" in x), null);
  });

  test("legend for two series, a hover title per day, a table view with one row per day that stays open", async () => {
    globalThis.document = { createElement: node, createElementNS: (_, tag) => node(tag), createTextNode: (text) => ({ textContent: text }) };
    const { columnChart } = await import("../../frontend/scripts/lib/charts.js");
    const figure = node("figure");
    const series = [{ label: "Claude", className: "series-1", values: [1, 2, 3] }, { label: "Codex", className: "series-2", values: [0, 1, 0] }];
    columnChart(figure, { title: "Tokens", days, series, width: 600 });
    assert.ok(find(figure, (x) => x.className === "chart-legend"), "legend");
    const titles = all(figure, (x) => x.tag === "title");
    assert.equal(titles.length, 3);
    assert.match(titles[1].children[0].textContent, /24\.10\.: Claude 2 · Codex 1/);
    const table = find(figure, (x) => x.tag === "details");
    assert.equal(all(table, (x) => x.tag === "tr").length, 1 + days.length);
    table.open = true;
    columnChart(figure, { title: "Tokens", days, series, width: 600 });
    assert.equal(find(figure, (x) => x.tag === "details").open, true, "the table view stays open after a redraw");
    const hit = all(figure, (x) => x.tag === "rect")[0];
    assert.equal(typeof hit.listeners.pointerenter, "function", "tooltip on hover");
  });

  test("tokens of a day with answers without usage are lower bounds in hover title and table; only such answers are unknown, not zero", async () => {
    const { columnChart } = await import("../../frontend/scripts/lib/charts.js");
    const log = [{ missing: 0 }, { missing: 1 }, { missing: 0 }];
    const figure = node("figure");
    columnChart(figure, { title: "Tokens", days, series: [{ label: "Codex", className: "series-2", values: [0, 11, 0] }], ...tokenCompleteness(log) });
    const title = all(figure, (x) => x.tag === "title")[1].children[0].textContent;
    assert.equal(title, "24.10.: Codex ≥ 11 (1 answers without usage data)");
    const row = all(find(figure, (x) => x.tag === "details"), (x) => x.tag === "tr")[2];
    assert.deepEqual(row.children.map((c) => c.textContent), ["24.10.", "≥ 11", "1 answers without usage data"]);
    const unknown = node("figure");
    columnChart(unknown, { title: "Tokens", days, series: [{ label: "Codex", className: "series-2", values: [0, 0, 0] }], ...tokenCompleteness(log) });
    assert.match(unknown.children[0].textContent, /No measured tokens in this period; 1 answers without usage data \(unknown, not zero\)/);
  });

  test("null token values stay unknown in table and tooltip while geometry omits their bars", async () => {
    const { columnChart } = await import("../../frontend/scripts/lib/charts.js");
    const log = [{ tokens: { claude: 3, codex: null, ollama: null }, missing: 0 }, { gap: true, tokens: { claude: null, codex: null, ollama: null }, missing: 0 }, { tokens: { claude: 0, codex: null, ollama: null }, missing: 0 }];
    const options = tokenCompleteness(log);
    const figure = node("figure");
    columnChart(figure, { title: "Tokens", days, series: [{ label: "Codex", className: "series-2", values: [3, null, 0] }], ...options });
    const rows = all(find(figure, (x) => x.tag === "details"), (x) => x.tag === "tr");
    assert.equal(rows[2].children[1].textContent, "unknown");
    assert.match(rows[2].children[2].textContent, /No observations for this day/);
    const hit = all(figure, (x) => x.tag === "rect")[1];
    hit.listeners.pointerenter();
    assert.match(all(figure, (x) => x.className === "chart-tooltip")[0].children.map((child) => child.textContent).join(" "), /unknown/);
    assert.equal(all(figure, (x) => x.tag === "path").length, 1, "null and zero values produce no geometry");
    assert.equal(options.format(null, 1), "unknown");
  });

  test("history charts keep the complete range, compact headers and full import disclosures", () => {
    const elements = new Map();
    globalThis.document = {
      createElement: node,
      createElementNS: (_, tag) => node(tag),
      createTextNode: (text) => ({ textContent: text }),
      getElementById: (id) => {
        if (!elements.has(id)) elements.set(id, id.endsWith("-chart") || ["db-merges", "db-tokens-chart", "db-prompts", "db-ci-chart", "db-issues"].includes(id) ? node("figure") : node("span"));
        return elements.get(id);
      },
    };
    const historyNote = "history backfilled from logs on 2026-11-07; 2 files skipped (invalid_time: 2)";
    const fullDays = Array.from({ length: 16 }, (_, index) => new Date(Date.UTC(2026, 9, 23 + index)).toISOString().slice(0, 10));
    const log = fullDays.map((_, index) => index === 15
      ? { prompts: 1, missing: 0, tokens: { claude: 2, codex: null, ollama: null } }
      : { gap: true, prompts: null, missing: 0, tokens: { claude: null, codex: null, ollama: null } });
    const giteaDays = fullDays;
    const series = {
      days: fullDays,
      log,
      gitea_days: giteaDays,
      gitea: giteaDays.map((_, index) => ({ merged: index === 0 ? null : index === 15 ? 1 : 0, gaps: index === 0 ? { pulls: "Gitea pagination incomplete" } : {}, opened: 0, closed: 0, runs: { success: 0, failure: 0, other: 0 } })),
      history: { complete: true, backfilled_at: "2026-11-07T08:00:00Z", skipped_files: 2, skip_reasons: { invalid_time: 2 }, first_day: fullDays[0], last_day: fullDays.at(-1), note: historyNote },
    };
    renderCharts({ freshness: { sources: [] } }, series);
    const promptRows = all(elements.get("db-prompts"), (x) => x.tag === "tr");
    assert.equal(promptRows.length, fullDays.length + 1, "full history dates stay in the chart table");
    assert.match(promptRows[2].children.at(-1).textContent, /prompt count is unknown, not zero/);
    for (const name of ["db-prompts", "db-tokens"]) {
      assert.match(elements.get(`${name}-source`).textContent, /History backfilled on 2026-11-07 · 2 files skipped/);
      assert.doesNotMatch(elements.get(`${name}-source`).textContent, /invalid_time/);
      assert.ok(elements.get(`${name}-coverage`).querySelector("p").textContent.includes(historyNote));
    }
    const disclosure = elements.get("db-prompts-coverage").querySelector("details");
    disclosure.open = true;
    renderCharts({ freshness: { sources: [] } }, series);
    assert.equal(elements.get("db-prompts-coverage").querySelector("details"), disclosure);
    assert.equal(disclosure.open, true, "coverage stays open across refreshes");
    renderCharts({ freshness: { sources: [] } }, { ...series, history: { ...series.history, error: "Synthetic history refresh failed" } });
    assert.match(elements.get("db-prompts-source").textContent, /archive refresh error/);
    assert.match(elements.get("db-prompts-coverage").querySelector("p").textContent, /Synthetic history refresh failed/);
    const mergeRows = all(elements.get("db-merges"), (x) => x.tag === "tr");
    assert.equal(mergeRows.length, giteaDays.length + 1, "Gitea charts cover the entire archive");
    assert.equal(mergeRows[1].children[0].textContent, "23.10.");
    assert.equal(mergeRows[1].children[1].textContent, "no data collected");
    assert.equal(mergeRows[1].children.at(-1).textContent, "Gitea pagination incomplete");
    assert.equal(mergeRows[2].children[1].textContent, "0");
    assert.equal(mergeRows.at(-1).children[0].textContent, "07.11.");
    const recentSeries = { ...series };
    delete recentSeries.history;
    renderCharts({ freshness: { sources: [] }, snapshot: { objects: { log_history: { complete: false, note: "History import in progress: 8 of 10 files" } } } }, recentSeries);
    assert.ok(elements.get("db-prompts-source").textContent.includes("History import in progress: 8 of 10 files"), "import status remains visible before backfill completes");
    const pendingNote = "History import in progress: 0 of 10 files";
    renderCharts({ freshness: { sources: [] }, snapshot: { objects: { log_history: { complete: false, note: pendingNote } } } }, recentSeries);
    assert.equal(all(elements.get("db-prompts"), (x) => x.tag === "tr").length, 8, "without a completed archive the existing active range remains");
    assert.ok(elements.get("db-prompts-source").textContent.includes(`ailog: no successful fetch yet · ${pendingNote}`), "the current source and import status remain visible");
  });

  test("token source uses historical dates for an archive and keeps the current fallback otherwise", () => {
    assert.equal(tokenSourceText(null), "ai-log · uncached input + output + cache creation, 14 days");
    const note = "history backfilled from logs on 2026-11-07; 3 files skipped (invalid_time: 3)";
    assert.equal(tokenSourceText({ complete: true, first_day: "2026-10-23", last_day: "2026-11-07", backfilled_at: "2026-11-07T08:00:00Z", skipped_files: 3, note }), "ai-log · uncached input + output + cache creation, 2026-10-23–2026-11-07 · History backfilled on 2026-11-07 · 3 files skipped");
    assert.equal(tokenSourceText({ complete: false, note: "History import in progress" }), "ai-log · uncached input + output + cache creation, 14 days · History import in progress");
  });
});

describe("Fresh and processed tokens on dashboard (#2297)", () => {
  function node(tag) {
    const n = { tag, children: [], attributes: {}, className: "", textContent: "", hidden: false, open: false, listeners: {}, style: { setProperty() {} }, classList: { toggle() {} }, querySelectorAll: () => [] };
    n.setAttribute = (k, v) => (n.attributes[k] = String(v));
    n.append = (...c) => n.children.push(...c);
    n.replaceChildren = (...c) => (n.children = c);
    n.addEventListener = (type, fn) => (n.listeners[type] = fn);
    n.querySelector = (selector) => find(n, (x) => selector === "details.chart-table" ? x.tag === "details" && x.className.includes("chart-table") : ["details", "p"].includes(selector) && x.tag === selector);
    return n;
  }
  const find = (n, testFn) => (testFn(n) ? n : n.children?.map((c) => (typeof c === "object" ? find(c, testFn) : null)).find(Boolean) ?? null);
  const all = (n, testFn, out = []) => (testFn(n) && out.push(n), (n.children ?? []).forEach((c) => typeof c === "object" && all(c, testFn, out)), out);

  test("formatAgentTokenSummary shows fresh and processed (with cache) only where cached is reported", () => {
    const log = [
      { tokens: { claude: 1000, codex: 33736, agy: 2548, ollama: 500 }, cached: { claude: 5000, codex: 24394, agy: 18284, ollama: null } },
      { tokens: { claude: 0, codex: 10500, agy: 0, ollama: 0 }, cached: { claude: null, codex: 190000, agy: null, ollama: null } },
    ];
    assert.equal(
      formatAgentTokenSummary(log),
      `Claude ${formatCompact(1000)} fresh / ${formatCompact(6000)} processed (with cache) · Codex ${formatCompact(44236)} fresh / ${formatCompact(258630)} processed (with cache) · agy (Gemini) ${formatCompact(2548)} fresh / ${formatCompact(20832)} processed (with cache) · Local AI ${formatCompact(500)} fresh`,
    );
    const fallback = [{ tokens: { claude: 20, codex: 40, agy: 15, ollama: 10 }, cached: { claude: null, codex: null, agy: null, ollama: null } }];
    assert.equal(formatAgentTokenSummary(fallback), "Claude 20 fresh · Codex 40 fresh · agy (Gemini) 15 fresh · Local AI 10 fresh");
  });

  test("dashboard excludes pre-project activity and gaps and shows idle tooltips", () => {
    const elements = new Map(["view-dashboard", "db-tokens", "db-tokens-foot", "db-tokens-chart", "db-prompts"]
      .map(id => [id, node(id === "db-prompts" || id === "db-tokens-chart" ? "figure" : "div")]));
    globalThis.document = {
      createElement: node, createElementNS: (_, tag) => node(tag),
      createTextNode: text => ({ textContent: text }), getElementById: id => elements.get(id) ?? null,
    };
    const first = "2026-06-10", start = "2026-10-24";
    const history = { report: () => ({ first_day: first, complete: true }), dailyRows: () => [] };
    const series = historyDailySeries(history, null, new Date(start + "T12:00Z"),
      new Map([[first, { codex: 100, agy: 200 }]]), true, {
        projectStart: start, agySource: { connected: true },
        scanDays: { archive: start, claude: start, codex: start, agy: start },
      });
    createDashboard().render({ snapshot: { metrics: { "K-08": { value: series } }, objects: {} }, freshness: { sources: [] } });
    assert.equal(elements.get("db-tokens").textContent, "0 fresh");
    const foot = elements.get("db-tokens-foot").textContent;
    assert.match(foot, /Codex 0 fresh/);
    assert.doesNotMatch(foot, /no observations|unknown/);
    for (const id of ["db-tokens-chart", "db-prompts"]) {
      const titles = all(elements.get(id), x => x.tag === "title");
      assert.equal(titles.length, 1);
      assert.match(titles[0].children[0].textContent, /No activity/);
    }
  });

  test("dashboard totals use all calendar days and disclose missing history", () => {
    const ids = ["view-dashboard", "db-merged", "db-merged-foot", "db-ci-label", "db-ci", "db-ci-foot", "db-merged-trend"];
    const elements = new Map(ids.map(id => [id, node("div")]));
    globalThis.document = {
      createElement: node, createElementNS: (_, tag) => node(tag),
      createTextNode: text => ({ textContent: text }), getElementById: id => elements.get(id) ?? null,
    };
    const series = dailySeries([], { pulls: [], issues: [], runs: [] }, new Date("2026-12-20T12:00Z"), 14, { projectStart: "2026-12-01" });
    series.gitea[0].merged = 5;
    series.gitea[0].runs.failure = 1;
    series.gitea.at(-1).runs.success = 3;
    const weekly = { value: { rate: 100 } };
    const render = () => createDashboard().render({ snapshot: { metrics: { "K-08": { value: series }, "K-32": weekly }, objects: {} } });
    render();
    assert.equal(elements.get("db-ci-label").textContent, "CI pass rate (project history)");
    assert.match(elements.get("db-ci-foot").textContent, /7 days: 100 %.*3 of 4/);
    assert.equal(elements.get("db-merged").textContent, "5");
    assert.equal(elements.get("db-ci").textContent, "75 %");
    series.gitea[1] = { merged: null, runs: null, gaps: { pulls: "Pulls pending", runs: "Runs pending" } };
    render();
    assert.equal(elements.get("db-merged").textContent, "unknown");
    assert.match(elements.get("db-merged-foot").textContent, /0 today.*Pulls pending/);
    assert.equal(elements.get("db-ci-label").textContent, "CI pass rate (7 days)");
    assert.equal(elements.get("db-ci").textContent, "100 %");
    assert.equal(elements.get("db-ci-foot").textContent, "Project history: Runs pending");
    weekly.value.rate = 0;
    weekly.incomplete = "Collected runs only";
    render();
    assert.equal(elements.get("db-ci").textContent, "0 %");
    assert.match(elements.get("db-ci-foot").textContent, /Collected runs only.*Runs pending/);
  });

  test("dashboard token tile and 14-day chart render both values, explanation and omit processed when cached is null", () => {
    const elements = new Map();
    const ids = ["view-dashboard", "db-tokens", "db-tokens-foot", "db-kpi-tokens-explain", "db-tokens-chart", "db-tokens-total", "db-tokens-explain", "db-tokens-source", "db-tokens-coverage"];
    for (const id of ids) elements.set(id, node(id === "db-tokens-chart" ? "figure" : "div"));
    globalThis.document = {
      createElement: node,
      createElementNS: (_, tag) => node(tag),
      createTextNode: (text) => ({ textContent: text }),
      getElementById: (id) => elements.get(id) ?? null,
    };
    const series = {
      days: ["2026-12-15", "2026-12-16"],
      log: [
        { day: "2026-12-15", prompts: 1, tokens: { claude: 1000, codex: 33736, agy: 0, ollama: 500 }, cached: { claude: 5000, codex: 24394, agy: null, ollama: null }, missing: 0, gap: false },
        { day: "2026-12-16", prompts: 0, tokens: { claude: 0, codex: 10500, agy: 0, ollama: 0 }, cached: { claude: null, codex: 190000, agy: null, ollama: null }, missing: 0, gap: false },
      ],
      history: { complete: true, first_day: "2026-12-15", last_day: "2026-12-16", backfilled_at: "2026-12-16T08:00:00Z", skipped_files: 0, skip_reasons: {}, note: "ok" },
    };
    createDashboard().render({ snapshot: { metrics: { "K-08": { value: series } }, objects: {} }, freshness: { sources: [] } });

    assert.equal(elements.get("db-tokens").textContent, `${formatCompact(45736)} fresh`);
    assert.ok(elements.get("db-tokens-foot").textContent.includes(`Codex ${formatCompact(44236)} fresh / ${formatCompact(258630)} processed (with cache)`));
    assert.ok(elements.get("db-tokens-foot").textContent.includes(`Local AI ${formatCompact(500)} fresh`));
    assert.equal(elements.get("db-tokens-foot").textContent.includes(`Local AI ${formatCompact(500)} fresh /`), false);
    assert.equal(elements.get("db-kpi-tokens-explain").textContent, DEFAULT_TOKEN_LABELS.explanation);
    assert.equal(elements.get("db-tokens-explain").textContent, DEFAULT_TOKEN_LABELS.explanation);
    assert.ok(elements.get("db-tokens-total").textContent.includes(`Codex ${formatCompact(44236)} fresh / ${formatCompact(258630)} processed (with cache)`));

    const chart = elements.get("db-tokens-chart");
    const day1Title = all(chart, (x) => x.tag === "title")[0].children[0].textContent;
    assert.ok(day1Title.includes(`Codex ${formatCompact(33736)} fresh · ${formatCompact(58130)} processed (with cache)`));
    assert.ok(day1Title.includes(`Local AI ${formatCompact(500)} fresh`));
    assert.equal(day1Title.includes(`Local AI ${formatCompact(500)} fresh ·`), false);
    const tableRows = all(find(chart, (x) => x.tag === "details"), (x) => x.tag === "tr");
    assert.equal(tableRows[1].children[2].textContent, `${formatCompact(33736)} fresh · ${formatCompact(58130)} processed (with cache)`);
    assert.equal(tableRows[1].children[3].textContent, "0 fresh");
    assert.equal(tableRows[1].children[4].textContent, `${formatCompact(500)} fresh`);
    assert.equal(tableRows[2].children[2].textContent, `${formatCompact(10500)} fresh · ${formatCompact(200500)} processed (with cache)`);
  });

  test("14-day chart, table view and tooltip render when fresh tokens are zero and cached tokens are measured", () => {
    const elements = new Map();
    const ids = ["view-dashboard", "db-tokens", "db-tokens-foot", "db-kpi-tokens-explain", "db-tokens-chart", "db-tokens-total", "db-tokens-explain", "db-tokens-source", "db-tokens-coverage"];
    for (const id of ids) elements.set(id, node(id === "db-tokens-chart" ? "figure" : "div"));
    globalThis.document = {
      createElement: node,
      createElementNS: (_, tag) => node(tag),
      createTextNode: (text) => ({ textContent: text }),
      getElementById: (id) => elements.get(id) ?? null,
    };
    const windowDays = Array.from({ length: 14 }, (_, index) => new Date(Date.UTC(2026, 11, 2 + index)).toISOString().slice(0, 10));
    const series = {
      days: windowDays,
      log: windowDays.map((day, index) => ({
        day,
        prompts: 0,
        tokens: { claude: 0, codex: 0, agy: 0, ollama: 0 },
        cached: { claude: null, codex: index === 13 ? 200 : null, agy: null, ollama: null },
        missing: 0,
        gap: false,
      })),
      history: { complete: true, first_day: windowDays[0], last_day: windowDays.at(-1), backfilled_at: "2026-12-15T08:00:00Z", skipped_files: 0, skip_reasons: {}, note: "ok" },
    };
    createDashboard().render({ snapshot: { metrics: { "K-08": { value: series } }, objects: {} }, freshness: { sources: [] } });

    const chart = elements.get("db-tokens-chart");
    assert.equal(find(chart, (x) => x.className === "empty"), null);
    assert.ok(find(chart, (x) => x.tag === "svg"));
    assert.equal(all(chart, (x) => x.tag === "path").length, 0);
    const table = find(chart, (x) => x.tag === "details");
    assert.ok(table);
    const tableRows = all(table, (x) => x.tag === "tr");
    assert.equal(tableRows.length, 15);
    assert.equal(tableRows[14].children[2].textContent, "0 fresh · 200 processed (with cache)");
    const titles = all(chart, (x) => x.tag === "title");
    assert.equal(titles.length, 14);
    assert.ok(titles[13].children[0].textContent.includes("Codex 0 fresh · 200 processed (with cache)"));
    const hit = all(chart, (x) => x.tag === "rect")[13];
    hit.listeners.pointerenter();
    const tooltip = find(chart, (x) => x.className === "chart-tooltip");
    assert.equal(tooltip.hidden, false);
    assert.ok(all(tooltip, () => true).map((c) => c.textContent).join(" ").includes("Codex: 0 fresh · 200 processed (with cache)"));
  });

  test("answers without usage mark both per-agent fresh and processed values as lower bounds in tile and 14-day summary", () => {
    const elements = new Map();
    const ids = ["view-dashboard", "db-tokens", "db-tokens-foot", "db-kpi-tokens-explain", "db-tokens-chart", "db-tokens-total", "db-tokens-explain", "db-tokens-source", "db-tokens-coverage"];
    for (const id of ids) elements.set(id, node(id === "db-tokens-chart" ? "figure" : "div"));
    globalThis.document = {
      createElement: node,
      createElementNS: (_, tag) => node(tag),
      createTextNode: (text) => ({ textContent: text }),
      getElementById: (id) => elements.get(id) ?? null,
    };
    const series = {
      days: ["2026-12-15"],
      log: [
        { day: "2026-12-15", prompts: 1, tokens: { claude: 0, codex: 4, agy: 0, ollama: 0 }, cached: { claude: null, codex: 200, agy: null, ollama: null }, missing: 1, gap: false },
      ],
      history: { complete: true, first_day: "2026-12-15", last_day: "2026-12-15", backfilled_at: "2026-12-15T08:00:00Z", skipped_files: 0, skip_reasons: {}, note: "ok" },
    };
    assert.equal(
      formatAgentTokenSummary(series.log),
      "Claude ≥ 0 fresh · Codex ≥ 4 fresh / ≥ 204 processed (with cache) · agy (Gemini) ≥ 0 fresh · Local AI ≥ 0 fresh",
    );
    createDashboard().render({ snapshot: { metrics: { "K-08": { value: series } }, objects: {} }, freshness: { sources: [] } });

    assert.equal(elements.get("db-tokens").textContent, "≥ 4 fresh");
    assert.ok(elements.get("db-tokens-foot").textContent.includes("Codex ≥ 4 fresh / ≥ 204 processed (with cache)"));
    assert.ok(elements.get("db-tokens-total").textContent.includes("Total, 14 days: ≥ 4 fresh"));
    assert.ok(elements.get("db-tokens-total").textContent.includes("Codex ≥ 4 fresh / ≥ 204 processed (with cache)"));
    const chart = elements.get("db-tokens-chart");
    const dayTitle = all(chart, (x) => x.tag === "title")[0].children[0].textContent;
    assert.ok(dayTitle.includes("Codex ≥ 4 fresh · ≥ 204 processed (with cache)"));
  });

  test("dashboard 14-day chart and Tokens & costs views list Claude, Codex and agy (Gemini) (#2298)", () => {
    assert.deepEqual(COST_AGENTS.map(([id, label, cls]) => [id, label, cls]), [
      ["claude", "Claude Code", "series-1"],
      ["codex", "Codex", "series-2"],
      ["agy", "agy (Gemini)", "series-4"],
      ["ollama", "Local AI", "series-3"],
    ]);
    assert.ok(AGENTS.some(([id, label, cls]) => id === "agy" && label === "agy (Gemini)" && cls === "series-4"));

    const elements = new Map();
    const ids = [
      "view-dashboard", "db-tokens", "db-tokens-foot", "db-kpi-tokens-explain", "db-tokens-chart",
      "db-tokens-total", "db-tokens-explain", "db-tokens-source", "db-tokens-coverage",
      "tk-tokens-chart", "tk-tokens-source", "tk-tokens-coverage", "tk-cost-chart",
      "tk-cost-source", "tk-cost-unknown", "tk-cost-local", "tk-issue-source", "tk-issue-table",
    ];
    for (const id of ids) elements.set(id, node(id.endsWith("-chart") ? "figure" : "div"));
    globalThis.document = {
      createElement: node,
      createElementNS: (_, tag) => node(tag),
      createTextNode: (text) => ({ textContent: text }),
      getElementById: (id) => elements.get(id) ?? null,
    };

    const series = {
      days: ["2026-12-15"],
      log: [
        { day: "2026-12-15", prompts: 1, tokens: { claude: 100, codex: 200, agy: 2548, ollama: 0 }, cached: { claude: null, codex: null, agy: 18284, ollama: null }, missing: 0, gap: false },
      ],
      cost: {
        estimated: true,
        prices: { version: "2026-12-18", currency: "USD", unit: "per million tokens", note: "note" },
        log: [{ day: "2026-12-15", minutes: { ollama: 0 }, local_sources: { gpu: 0, ollama: 0 }, unknown_models: { agy: ["MODEL_UNKNOWN"] }, energy: { busy: 0.5, idle: 23.5, busy_kwh: 0.15, idle_kwh: 1.41, kwh: 1.56, eur: 0.546 }, usd: { claude: 1.5, codex: 0, agy: null, ollama: 0.6006 }, unpriced: { claude: 0, codex: 0, agy: 2548, ollama: 0 } }],
        issues: { since: "2026-12-15", until: "2026-12-15", rows: [], unassigned: { tokens: 2848, usd: 1.5, unpriced: 2548 }, total: 0 },
      },
      history: { complete: true, first_day: "2026-12-15", last_day: "2026-12-15", backfilled_at: "2026-12-15T08:00:00Z", skipped_files: 0, skip_reasons: {}, note: "ok" },
    };
    const state = { snapshot: { metrics: { "K-08": { value: series } }, objects: {} }, freshness: { sources: [] } };

    createDashboard().render(state);
    const dbLegend = all(find(elements.get("db-tokens-chart"), (x) => x.className === "chart-legend"), (x) => x.tag === "li");
    assert.deepEqual(dbLegend.map((li) => li.children.map((c) => c.textContent).join("")), ["Claude", "Codex", "agy (Gemini)", "Local AI"]);
    assert.ok(all(elements.get("db-tokens-chart"), (x) => typeof x.className === "string" && x.className.includes("series-4")).length > 0);
    assert.ok(all(elements.get("db-tokens-chart"), (x) => typeof x.attributes?.class === "string" && x.attributes.class.includes("series-4")).length > 0);

    renderTokenPage(state);
    for (const id of ["tk-tokens-chart", "tk-cost-chart"]) {
      const chart = elements.get(id);
      assert.equal(chart.children.length, 4);
      for (const [index, panel] of chart.children.entries()) {
        assert.equal(panel.className, "chart-multiple");
        assert.ok(panel.children[0].textContent.startsWith(["Claude Code", "Codex", "agy (Gemini)", "Local AI"][index]));
        assert.ok(all(panel, x => x.tag === "svg").length <= 1);
      }
    }
    const panels = elements.get("tk-cost-chart").children;
    const title = find(panels[2], x => x.tag === "title").children[0].textContent;
    assert.ok(title.includes(`${formatNumber(2548)} tokens`));
    assert.match(title, /agy \(Gemini\) price unknown/);
    assert.match(find(panels[3], x => x.tag === "title").children[0].textContent, /Local AI \$0\.60.*busy 0\.50 h.*idle 23\.50 h.*1\.560 kWh.*0\.55 EUR/);
    assert.match(elements.get("tk-cost-unknown").textContent, /price unknown.*agy.*MODEL_UNKNOWN/);
  });

  test("unconnected agy renders 'not connected' instead of zero, and 'not connected now' while keeping imported days (#2298)", () => {
    const elements = new Map();
    const ids = [
      "view-dashboard", "db-tokens", "db-tokens-foot", "db-kpi-tokens-explain", "db-tokens-chart",
      "db-tokens-total", "db-tokens-explain", "db-tokens-source", "db-tokens-coverage",
      "tk-tokens-chart", "tk-tokens-source", "tk-tokens-coverage", "tk-cost-chart",
      "tk-cost-source", "tk-cost-local", "tk-issue-source", "tk-issue-table",
    ];
    for (const id of ids) elements.set(id, node(id.endsWith("-chart") ? "figure" : "div"));
    globalThis.document = {
      createElement: node,
      createElementNS: (_, tag) => node(tag),
      createTextNode: (text) => ({ textContent: text }),
      getElementById: (id) => elements.get(id) ?? null,
    };

    // Case 1: Not connected and no previously imported agy data.
    const absentSeries = {
      days: ["2026-12-15"],
      log: [
        { day: "2026-12-15", prompts: 1, tokens: { claude: 100, codex: 200, agy: null, ollama: 0 }, cached: { claude: null, codex: null, agy: null, ollama: null }, missing: 0, gap: false },
      ],
      sources: { agy: { connected: false, has_imported: false, state: "not connected", status: "not connected" } },
      cost: {
        estimated: true,
        prices: { version: "2026-12-18", currency: "USD", unit: "per million tokens", note: "note" },
        log: [{ day: "2026-12-15", minutes: { ollama: 0 }, local_sources: { gpu: 0, ollama: 0 }, usd: { claude: 1.5, codex: 0, agy: 0, ollama: 0 }, unpriced: { claude: 0, codex: 0, agy: 0, ollama: 0 }, price_unknown: { claude: false, codex: false, agy: false, ollama: false } }],
        issues: { since: "2026-12-15", until: "2026-12-15", rows: [], unassigned: { tokens: 300, usd: 1.5, unpriced: 0 }, total: 0 },
      },
      history: { complete: true, first_day: "2026-12-15", last_day: "2026-12-15", backfilled_at: "2026-12-15T08:00:00Z", skipped_files: 0, skip_reasons: {}, note: "ok" },
    };
    const absentState = { snapshot: { metrics: { "K-08": { value: absentSeries } }, objects: {} }, freshness: { sources: [] } };
    createDashboard().render(absentState);
    assert.ok(elements.get("db-tokens-foot").textContent.includes("agy (Gemini) not connected"));
    assert.ok(elements.get("db-tokens-total").textContent.includes("agy (Gemini) not connected"));
    const dbTableRows = all(find(elements.get("db-tokens-chart"), (x) => x.tag === "details"), (x) => x.tag === "tr");
    assert.equal(dbTableRows[1].children[3].textContent, "not connected");

    renderTokenPage(absentState);
    for (const id of ["tk-tokens-chart", "tk-cost-chart"]) {
      const chart = elements.get(id);
      assert.match(chart.children[2].children[0].textContent, /agy .* · not connected$/);
      assert.equal(find(chart.children[2], x => x.tag === "p").textContent, "agy (Gemini) is not connected.");
    }

    // Case 2: Previously imported day stays visible while source is "not connected now".
    const retainedSeries = {
      days: ["2026-12-15", "2026-12-16"],
      log: [
        { day: "2026-12-15", prompts: 1, tokens: { claude: 100, codex: 200, agy: 2548, ollama: 0 }, cached: { claude: null, codex: null, agy: 18284, ollama: null }, missing: 0, gap: false },
        { day: "2026-12-16", prompts: 1, tokens: { claude: 100, codex: 200, agy: null, ollama: 0 }, cached: { claude: null, codex: null, agy: null, ollama: null }, missing: 0, gap: false },
      ],
      sources: { agy: { connected: false, has_imported: true, state: "not connected", status: "not connected now" } },
      cost: {
        estimated: true,
        prices: { version: "2026-12-18", currency: "USD", unit: "per million tokens", note: "note" },
        log: [
          { day: "2026-12-15", minutes: { ollama: 0 }, local_sources: { gpu: 0, ollama: 0 }, usd: { claude: 1.5, codex: 0, agy: 1.25, ollama: 0 }, unpriced: { claude: 0, codex: 0, agy: 0, ollama: 0 }, price_unknown: { claude: false, codex: false, agy: false, ollama: false } },
          { day: "2026-12-16", minutes: { ollama: 0 }, local_sources: { gpu: 0, ollama: 0 }, usd: { claude: 1.5, codex: 0, agy: 0, ollama: 0 }, unpriced: { claude: 0, codex: 0, agy: 0, ollama: 0 }, price_unknown: { claude: false, codex: false, agy: false, ollama: false } },
        ],
        issues: { since: "2026-12-15", until: "2026-12-16", rows: [], unassigned: { tokens: 3148, usd: 4.25, unpriced: 0 }, total: 0 },
      },
      history: { complete: true, first_day: "2026-12-15", last_day: "2026-12-16", backfilled_at: "2026-12-16T08:00:00Z", skipped_files: 0, skip_reasons: {}, note: "ok" },
    };
    const retainedState = { snapshot: { metrics: { "K-08": { value: retainedSeries } }, objects: {} }, freshness: { sources: [] } };
    createDashboard().render(retainedState);
    assert.ok(elements.get("db-tokens-foot").textContent.includes(`agy (Gemini) ${formatCompact(2548)} fresh / ${formatCompact(20832)} processed (with cache) (not connected now)`));
    assert.ok(elements.get("db-tokens-total").textContent.includes("(not connected now)"));

    renderTokenPage(retainedState);
    for (const id of ["tk-tokens-chart", "tk-cost-chart"]) {
      const chart = elements.get(id);
      assert.match(chart.children[2].children[0].textContent, /agy .* · not connected now$/);
      const rows = all(chart.children[2], x => x.tag === "tr");
      assert.ok(rows[1].children[1].textContent.includes(id === "tk-cost-chart" ? "$1.25" : formatCompact(2548)));
      assert.equal(rows[2].children[1].textContent, "not connected");
    }

    // Case 3: Pre-import recent-series fallback (dailySeries / buildMetrics before history import completes).
    const neverConnected = { connected: false, has_imported: false, state: "not connected", status: "not connected" };
    const fallbackNow = new Date("2026-12-16T12:00:00Z");
    const directFallback = dailySeries([], null, fallbackNow);
    const directSummary = formatAgentTokenSummary(directFallback.log, DEFAULT_TOKEN_LABELS, { agy: neverConnected });
    assert.ok(directSummary.includes("agy (Gemini) not connected"), directSummary);
    assert.equal(directSummary.includes("not connected now"), false, directSummary);

    const fallbackMetrics = buildMetrics(
      { ailog: { events: [] }, gitea: null },
      [],
      fallbackNow,
      {
        report: { complete: false, note: "History import in progress" },
        series: null,
        usage: null,
        tokenSources: { agy: neverConnected, diagnostics: [] },
      },
    );
    createDashboard().render({
      snapshot: {
        metrics: fallbackMetrics,
        objects: { log_history: { complete: false, note: "History import in progress" }, token_sources: { agy: neverConnected, diagnostics: [] } },
      },
      freshness: { sources: [] },
    });
    assert.equal(elements.get("db-tokens").textContent, "0 fresh");
    assert.ok(elements.get("db-tokens-foot").textContent.includes("agy (Gemini) not connected"));
    assert.equal(elements.get("db-tokens-foot").textContent.includes("not connected now"), false);
    assert.ok(elements.get("db-tokens-total").textContent.includes("agy (Gemini) not connected"));
    assert.equal(elements.get("db-tokens-total").textContent.includes("not connected now"), false);
  });

  test("mixed day with priced tokens and cached-only unpriced tokens renders lower bound 'at least …' and diagnostics stay visible (#2298)", () => {
    const elements = new Map();
    const ids = [
      "tk-tokens-chart", "tk-tokens-source", "tk-tokens-coverage", "tk-cost-chart",
      "tk-cost-source", "tk-cost-local", "tk-issue-source", "tk-issue-table",
    ];
    for (const id of ids) elements.set(id, node(id.endsWith("-chart") ? "figure" : "div"));
    globalThis.document = {
      createElement: node,
      createElementNS: (_, tag) => node(tag),
      createTextNode: (text) => ({ textContent: text }),
      getElementById: (id) => elements.get(id) ?? null,
    };
    const series = {
      days: ["2026-12-15"],
      log: [
        { day: "2026-12-15", prompts: 0, tokens: { claude: 0, codex: 0, agy: 100, ollama: 0 }, cached: { claude: null, codex: null, agy: 500, ollama: null }, missing: 0, gap: false },
      ],
      sources: { agy: { connected: true, has_imported: true, state: "connected", status: "connected" } },
      cost: {
        estimated: true,
        prices: { version: "2026-12-18", currency: "USD", unit: "per million tokens", note: "note" },
        log: [{
          day: "2026-12-15",
          minutes: { ollama: 0 },
          local_sources: { gpu: 0, ollama: 0 },
          usd: { claude: 0, codex: 0, agy: 0.00003, ollama: 0 },
          unpriced: { claude: 0, codex: 0, agy: 0, ollama: 0 },
          unpriced_tokens: { claude: 0, codex: 0, agy: 500, ollama: 0 },
          price_unknown: { claude: false, codex: false, agy: true, ollama: false },
        }],
        issues: { since: "2026-12-15", until: "2026-12-15", rows: [], unassigned: { tokens: 100, usd: 0.00003, unpriced: 0, price_unknown: true }, total: 0 },
      },
      history: {
        complete: true, first_day: "2026-12-15", last_day: "2026-12-15", backfilled_at: "2026-12-15T08:00:00Z", skipped_files: 0, skip_reasons: {}, note: "ok",
        token_source_diagnostics: [
          { source: "agy", file_hash: "0123456789abcdef", reason: "missing_gen_metadata_table", count: 1 },
          { source: "agy", file_hash: "fedcba9876543210", reason: "missing_usage", count: 2 },
        ],
      },
    };
    renderTokenPage({ snapshot: { metrics: { "K-08": { value: series } }, objects: {} }, freshness: { sources: [] } });
    const agyPanel = elements.get("tk-cost-chart").children[2];
    const agyTitle = all(agyPanel, (x) => x.tag === "title")[0].children[0].textContent;
    assert.match(agyTitle, /at least < \$0\.01/);
    assert.match(agyTitle, /500 tokens of models with price unknown are not included/);
    const agyRows = all(find(agyPanel, (x) => x.tag === "details"), (x) => x.tag === "tr");
    assert.equal(agyRows[1].children[1].textContent, "at least < $0.01");
    assert.equal(agyRows[1].children[2].textContent, "agy (Gemini): 500 tokens of models with price unknown are not included");

    const coverageText = elements.get("tk-tokens-coverage").querySelector("p").textContent;
    assert.match(coverageText, /missing_gen_metadata_table \(1, file 0123456789abcdef\)/);
    assert.match(coverageText, /missing_usage \(2, file fedcba9876543210\)/);
  });

  test("all seven MCR locale files define identical non-empty dashboard.tokens keys", () => {
    const root = fileURLToPath(new URL("../../frontend/locales/", import.meta.url));
    const expected = ["explanation", "fresh", "processed"];
    for (const lang of ["de", "en", "es", "fr", "it", "nl", "pl"]) {
      const catalogue = JSON.parse(readFileSync(`${root}${lang}.json`, "utf8"));
      const tokens = catalogue.dashboard?.tokens;
      assert.ok(tokens && typeof tokens === "object", `${lang}: dashboard.tokens missing`);
      assert.deepEqual(Object.keys(tokens).sort(), expected, `${lang}: dashboard.tokens keys`);
      for (const key of expected) assert.ok(typeof tokens[key] === "string" && tokens[key].trim().length > 0, `${lang}: ${key}`);
    }
  });
});
