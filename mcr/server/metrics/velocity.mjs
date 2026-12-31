// Gitea's time_estimate measures time. Project story points are explicit editorial declarations.
export function declaredPoints(body) {
  const values = new Set();
  for (const raw of String(body ?? "").slice(0, 65536).split("\n")) {
    const line = raw.trim().replace(/\*\*/g, "");
    const found = /^Story points(?: \([^()]{1,60}\))?\s*:\s*(\d{1,3})(?=\s*(?:$|[.(—–]))/i.exec(line)
      ?? /^(\d{1,3}) story points?\b(?=\s*(?:$|[.(—–]))/i.exec(line);
    if (found && Number(found[1]) > 0) values.add(Number(found[1]));
  }
  return [...values];
}

const calendar = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit" });

function weekOf(time) {
  const stamp = Date.parse(time);
  if (!Number.isFinite(stamp)) return null;
  const date = new Date(calendar.format(stamp) + "T00:00:00Z");
  date.setUTCDate(date.getUTCDate() + 4 - (date.getUTCDay() || 7));
  const year = date.getUTCFullYear();
  const week = Math.ceil(((date.getTime() - Date.UTC(year, 0, 1)) / 86400000 + 1) / 7);
  return { label: year + "-W" + String(week).padStart(2, "0"), week };
}

export function sprintLabels(issue) {
  return (issue.labels ?? []).filter(label => /^sprint:(?:[1-9]|[1-4]\d|5[0-3])$/.test(label));
}

export function needsEstimateComments(issue, now = Date.now()) {
  const age = now - Date.parse(issue.updated_at);
  const recent = Number.isFinite(age) && age >= 0 && age <= 14 * 86400000;
  return !issue.story_point_values?.length && issue.comment_count > 0 && issue.comment_count <= 100 && (recent || sprintLabels(issue).length === 1);
}

export function issueEstimate(issue) {
  let values = issue.story_point_values ?? [];
  if (!values.length && issue.comments_current) values = [...new Set((issue.comments ?? []).flatMap(c => c.story_point_values ?? []))];
  if (values.length === 1) return { state: "estimated", points: values[0] };
  if (values.length > 1) return { state: "conflicting", points: null };
  return { state: issue.comment_count > 0 && !issue.comments_current ? "pending" : "missing", points: null };
}

// A current label cannot prove a historical assignment date. Report the association using the current Gitea evidence.
export function deliveredPoints(issues) {
  const weeks = new Map(), sprints = new Map(), latestDelivery = new Map(), seen = new Set();
  const coverage = { closed: 0, estimated: 0, missing: 0, conflicting: 0, pending: 0, unassigned: 0, undated: 0, excluded: 0, unverified: 0 };
  function add(map, key, points) {
    const row = map.get(key) ?? { label: key, closed: 0, estimated: 0, points: 0 };
    row.closed++;
    if (points !== null) { row.estimated++; row.points += points; }
    map.set(key, row);
  }
  for (const issue of issues) {
    if (issue.state !== "closed" || seen.has(issue.number)) continue;
    seen.add(issue.number);
    coverage.closed++;
    if (issue.excluded_from_delivery) { coverage.excluded++; continue; }
    const { state, points } = issueEstimate(issue);
    coverage[state]++;
    const week = weekOf(issue.closed_at);
    if (week) add(weeks, week.label, points);
    else coverage.undated++;
    const labels = sprintLabels(issue);
    const number = labels.length === 1 ? Number(labels[0].slice(7)) : null;
    if (!number || !week) { coverage.unassigned++; continue; }
    // Historical sprint 1/2 numbers were reused within releases; require the milestone to disambiguate.
    const key = number === week.week ? week.label
      : number <= 2 && issue.milestone?.title ? issue.milestone.title + " / " + labels[0] : null;
    if (!key) { coverage.unassigned++; continue; }
    const completed = issue.completed_explicitly || (issue.pull?.state === "merged" && issue.pull.link === "closes");
    if (completed) {
      add(sprints, key, points);
      latestDelivery.set(key, Math.max(latestDelivery.get(key) ?? -Infinity, Date.parse(issue.closed_at)));
    } else coverage.unverified++;
  }
  return { coverage, weeks: [...weeks.values()].sort((a,b) => b.label.localeCompare(a.label)), sprints: [...sprints.values()].sort((a,b) => latestDelivery.get(b.label) - latestDelivery.get(a.label) || a.label.localeCompare(b.label)) };
}
