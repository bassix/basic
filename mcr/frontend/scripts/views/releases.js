import { createPlanningLists } from "./planning-lists.js";
import { dataList, setText } from "../lib/dom.js";

const VISIBLE_PERIODS = 5;

export function sprintPeriods(rows, activeRelease) {
  const current = [], history = [];
  for (const row of rows) {
    const [release, sprint] = row.label.split(" / ");
    if (sprint && release !== activeRelease || current.length >= VISIBLE_PERIODS) history.push(row);
    else current.push(row);
  }
  return { current, history };
}

function renderPeriods(period, rows = [], activeRelease) {
  const list = document.getElementById(`release-${period}-points`);
  const history = document.getElementById(`release-${period}-history`);
  if (!list || !history) return;
  const groups = period === "sprint" ? sprintPeriods(rows, activeRelease)
    : { current: rows.slice(0, VISIBLE_PERIODS), history: rows.slice(VISIBLE_PERIODS) };
  function entry(row) {
    const week = /^(\d{4})-W(\d{2})$/.exec(row.label);
    const label = period === "sprint" && week ? `Sprint ${Number(week[2])} · ${week[1]}` : row.label;
    return [label, `${row.estimated ? row.points + " confirmed points" : "Points unknown"} · ${row.estimated} of ${row.closed} closed issues estimated`];
  }
  const empty = period === "sprint" && activeRelease
    ? [activeRelease, "No verified sprint assignment recorded for this release."]
    : ["Coverage", "No matching records collected"];
  dataList(list, groups.current.length ? groups.current.map(entry) : [empty]);
  const earlier = groups.history.map(entry);
  history.hidden = !earlier.length;
  history.querySelector("summary").textContent = `Earlier ${period === "sprint" ? "sprints" : "weeks"} (${earlier.length})`;
  dataList(history.querySelector("dl"), earlier);
}

export function createReleasesView() {
  const view = createPlanningLists("releases", ["sprints", "releases"]);
  return { ...view, render(state) {
    view.render(state);
    const metric = state.snapshot?.metrics?.["K-09"];
    const value = metric?.value;
    const c = value?.coverage;
    setText("release-point-summary", c ? `Estimate coverage · ${c.estimated} of ${c.closed} closed issues` : "Estimate coverage unavailable");
    setText("release-point-coverage", c
      ? `${c.estimated} of ${c.closed} closed issues have a confirmed delivery estimate. ${c.excluded} explicitly cancelled or duplicate issues are excluded. ${c.missing} have no recorded points, ${c.pending} have unverified comments and ${c.conflicting} have conflicting estimates. ${c.unassigned} have no unambiguous sprint assignment. ${c.unverified} assigned closures lack delivery evidence. ${metric.incomplete ?? ""}`
      : metric?.unknown_reason ?? "Waiting for Gitea issue evidence.");
    renderPeriods("sprint", value?.sprints, state.snapshot?.metrics?.["K-01"]?.value?.release);
    renderPeriods("week", value?.weeks);
  } };
}
