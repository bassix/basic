// "Tokens & costs": the detailed token view moved off the dashboard (small multiples per agent, the ESTIMATED cost row
// and the top issues table). It draws only while visible and redraws from the shared snapshot.
import { el, selectChip } from "../lib/dom.js";
import { renderTokenPage } from "./dashboard.js";

export function createTokensView() {
  let visible = false;
  let latest = null;
  let refreshIssues;
  const filters = {
    period: "all", service: "all", grouping: "week", search: "",
    issueSort: { column: 2, descending: true }, totalsSort: { column: 0, descending: true },
  };
  function draw() {
    if (visible && latest) refreshIssues = renderTokenPage(latest, filters);
  }
  if (typeof ResizeObserver === "function") {
    let width = 0;
    const observer = new ResizeObserver(([entry]) => {
      if (width === entry.contentRect.width) return;
      width = entry.contentRect.width;
      if (width) draw();
    });
    observer.observe(document.getElementById("tk-tokens-chart"));
  }
  document.getElementById("tk-download").addEventListener("click", () => {
    const table = document.getElementById("tk-totals-table").querySelector("table");
    if (!table) return;
    const url = URL.createObjectURL(new Blob([totalsCsv(table.rows)], { type: "text/csv;charset=utf-8" }));
    el("a", { attrs: { href: url, download: `totals-${filters.grouping}.csv` } }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  const search = document.getElementById("tk-search");
  search.addEventListener("input", () => {
    filters.search = search.value.trim().toLowerCase();
    if (visible) refreshIssues?.();
  });
  for (const key of ["period", "service", "grouping"]) {
    const chips = document.getElementById(`tk-${key}`).querySelectorAll("button");
    for (const chip of chips) chip.addEventListener("click", () => {
      filters[key] = chip.dataset[key];
      selectChip(chips, chip);
      draw();
    });
  }
  return {
    show(next) {
      visible = next;
      draw();
    },
    render(state) {
      latest = state;
      draw();
    },
  };
}

// Only fixed headings, calendar labels and formatted numeric cells enter this export.
export function totalsCsv(rows) {
  // The sortable headings already include the agent names.
  return Array.from(rows).filter(row => row.className !== "totals-groups").map(row => Array.from(row.cells, cell =>
    `"${cell.textContent.replaceAll('"', '""')}"`).join(",")).join("\r\n");
}
