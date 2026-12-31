// Project metrics from plan, Gitea and ai-log (plan/50-control-room/53-metrics.md, adapted to version 3 of the way of
// working: explicit sprint/release mapping, legacy `sprint-NN` milestones); pure functions without I/O. A missing or
// partial source yields null with a reason or an explicit "incomplete", never a number that looks complete.
import { effectiveReview } from "./gitea.mjs";

const DAY_MS = 24 * 60 * 60 * 1000;
const MEDIAN_FROM = 5;

export function sprintNumber(title) {
  const match = /^sprint-(\d{1,3})$/i.exec(String(title ?? "").trim());
  return match ? Number(match[1]) : null;
}

// Join explicit release milestones and historical sprint milestones with their issues (K-03, K-05).
// Closure ratios use authoritative milestone counters, or the issue list only when Gitea is complete.
export function sprintProgress(plan, gitea, complete, now = new Date()) {
  if (gitea && "releases" in gitea) return liveProgress(plan, gitea, now);
  const issues = gitea?.issues ?? [];
  const pulls = gitea?.pulls ?? [];
  const mergedCloses = new Set(pulls.filter((p) => p.state === "merged").flatMap((p) => p.closes));
  const milestones = (gitea?.milestones ?? []).map((m) => ({ ...m, number: sprintNumber(m.title) })).filter((m) => m.number !== null);
  const numbers = new Set([...(plan?.sprints ?? []).map((s) => s.number).filter((n) => n !== null), ...milestones.map((m) => m.number)]);
  return [...numbers]
    .sort((a, b) => a - b)
    .map((number) => {
      const planned = plan?.sprints?.find((s) => s.number === number) ?? null;
      // Completed historical sprints keep their original milestone; current and planned sprints use the explicit release mapping.
      const legacy = milestones.filter((m) => m.number === number);
      const matches = planned?.release && !(planned.state === "completed" && legacy.length > 0)
        ? (gitea?.milestones ?? []).filter((m) => m.title === planned.release)
        : legacy;
      const milestone = matches.length === 1 ? matches[0] : null;
      const own = milestone ? issues.filter((i) => i.milestone?.id === milestone.id) : [];
      const closedListed = own.filter((i) => i.state === "closed");
      // Totals come from the milestone counters of Gitea, which do not depend on the first page of the issue list.
      const counted = milestone && Number.isInteger(milestone.open_issues) && Number.isInteger(milestone.closed_issues);
      const total = counted ? milestone.open_issues + milestone.closed_issues : own.length;
      const closedCount = counted ? milestone.closed_issues : closedListed.length;
      const listedComplete = own.length === total;
      const byKind = {};
      for (const issue of own) {
        const slot = (byKind[issue.kind] ??= { open: 0, closed: 0 });
        slot[issue.state] += 1;
      }
      let percent = null;
      let percentReason = null;
      if (!gitea) percentReason = "Gitea unavailable";
      else if (matches.length > 1) percentReason = "Several milestones match the planned sprint";
      else if (!milestone) percentReason = `No milestone ${planned?.release ?? `sprint-${String(number).padStart(2, "0")}`} in Gitea`;
      else if (total === 0) percentReason = "Milestone has no issues yet";
      else if (!counted && !complete) percentReason = "Gitea data incomplete (partial)";
      else percent = Math.round((closedCount / total) * 100);
      return {
        number,
        release: planned?.release ?? null,
        planned_state: planned?.state ?? null,
        goal: planned?.goal ?? null,
        backlog: planned?.documents ?? [],
        milestone: milestone ? { id: milestone.id, title: milestone.title, state: milestone.state, due_on: milestone.due_on, closed_at: milestone.closed_at } : null,
        issues: own.map((i) => i.number),
        open: total - closedCount,
        closed: closedCount,
        closed_with_merged_pr: listedComplete ? closedListed.filter((i) => mergedCloses.has(i.number)).length : null,
        issues_listed_complete: listedComplete,
        by_kind: byKind,
        percent,
        percent_reason: percentReason,
      };
    });
}

// Live milestones are the containers (releases). Sprints and sprint labels are retired (#499): one entry per milestone,
// the goal comes from the release table in plan/README.md, counts from the Gitea milestone.
// Right after a release the table update PR trails the Gitea release; within this grace period the mismatch is information (#1286).
export const TABLE_UPDATE_GRACE_MS = 6 * 3600000;
function liveProgress(plan, gitea, now) {
  const releases = (gitea.releases ?? []).filter((r) => !r.draft && !r.prerelease);
  const published = new Set(releases.map((r) => r.tag));
  const justPublished = (tag) => {
    const age = now.getTime() - Date.parse(releases.find((r) => r.tag === tag)?.published_at ?? "");
    return age >= 0 && age < TABLE_UPDATE_GRACE_MS;
  };
  const listedComplete = !gitea.truncated?.includes("issues");
  return (gitea.milestones ?? []).map((m) => {
    const historical = sprintNumber(m.title);
    const planned = plan?.sprints?.find((s) => historical ? s.number === historical : s.release === m.title);
    const items = gitea.issues.filter((i) => i.milestone?.id === m.id);
    const counted = Number.isInteger(m.open_issues) && Number.isInteger(m.closed_issues);
    const closed = counted ? m.closed_issues : items.filter((i) => i.state === "closed").length;
    const total = counted ? m.open_issues + closed : items.length;
    const known = counted || listedComplete;
    const pending = planned?.state === "active" && published.has(m.title) && justPublished(m.title);
    const conflict = planned?.state === "active" && !pending && (published.has(m.title) || m.state === "closed") ? `Conflict: plan/README.md still marks ${m.title} active; Gitea ${published.has(m.title) ? "release is published" : "milestone is closed"}` : null;
    const mismatch = !planned && !historical && /^v\d+\.\d+\.\d+$/.test(m.title) && m.state === "open" ? `Milestone ${m.title} is open in Gitea but has no row in the plan/README.md release table` : null;
    return { number: historical ?? m.title, label: m.title, live: true, sprint_label: null,
      plan_number: planned?.number ?? null, sub_sprint: null, sub_sprints: null,
      release: historical ? null : m.title, planned_state: planned?.state ?? null, milestone: m, backlog: planned?.documents ?? [],
      goal: planned?.goal ?? (m.description ? m.description.split("\n")[0].slice(0, 300) : "No goal in plan/README.md"),
      source: planned ? "Gitea milestone; plan/README.md release table supplies the goal" : "Gitea milestone",
      conflict: conflict ?? mismatch, table_update_pending: pending ? `Release table update pending: ${m.title} was published less than 6 hours ago and plan/README.md still marks it active` : null, published: published.has(m.title), publication_known: Array.isArray(gitea.releases) && !gitea.truncated?.includes("releases") && !gitea.parts_failed?.releases,
      issues: items.map((i) => i.number), closed, open: total - closed, issues_listed_complete: listedComplete,
      closed_with_merged_pr: listedComplete && !gitea.truncated?.includes("pulls") ? items.filter((i) => i.state === "closed" && gitea.pulls.some((p) => p.state === "merged" && p.closes.includes(i.number))).length : null,
      percent: known && total > 0 ? Math.round(closed / total * 100) : null, percent_reason: !known ? "Issue pagination incomplete; counts shown are at least" : "No issues yet", by_kind: {} };
  });
}

// Current release: the active row of the release table and its open Gitea milestone (legacy sprint plans keep lowest-open selection).
export function currentSprint(sprints) {
  if (sprints.some((s) => s.live)) {
    const active = sprints.filter((s) => !s.sprint_label && s.planned_state === "active");
    const unavailable = (reason) => ({ value: null, candidates: [], reason });
    if (active.length !== 1) return unavailable("plan/README.md must identify exactly one active release with a matching Gitea milestone");
    const parent = active[0];
    if (!parent.publication_known) return unavailable("Gitea release evidence unavailable or pagination incomplete; the current release cannot be selected");
    if (parent.conflict) return unavailable(parent.conflict);
    if (parent.table_update_pending) return { value: parent.number, release: parent.release, label: parent.label, candidates: [parent.number], reason: null, note: parent.table_update_pending };
    if (parent.milestone.state !== "open") return unavailable("The active release's Gitea milestone is not open");
    return { value: parent.number, release: parent.release, label: parent.label, candidates: [parent.number], reason: null };
  }
  const planned = sprints.filter((s) => s.planned_state === "active");
  if (sprints.some((s) => s.planned_state != null)) {
    if (planned.length !== 1) return { value: null, candidates: planned.map((s) => s.number), reason: "Plan must identify exactly one active sprint" };
    const active = planned[0];
    if (!active.release || !active.milestone || active.milestone.state !== "open") {
      return { value: null, candidates: [active.number], reason: active.percent_reason ?? "The planned active sprint needs an open release milestone" };
    }
    return { value: active.number, release: active.release, candidates: [active.number], reason: null };
  }
  const open = sprints.filter((s) => s.milestone && s.milestone.state === "open");
  if (open.length === 0) return { value: null, candidates: [], reason: "No open milestone sprint-NN in Gitea" };
  const active = open.filter((s) => s.open > 0);
  const pick = (active.length > 0 ? active : open)[0];
  return { value: pick.number, candidates: open.map((s) => s.number), reason: open.length > 1 ? "Several open sprint milestones; the lowest with open issues counts" : null };
}

// pullView combines a PR with its effective review, check status and linked issues (K-20 to K-33).
// A review based on an outdated cache (the PR changed, the new fetch is pending or failed) is marked `outdated`.
export function pullView(pull) {
  const review = effectiveReview(pull);
  if (review.state === "unknown") review.reason = pull.reviews_reason ?? review.reason;
  if (Array.isArray(pull.reviews) && pull.reviews_current === false) review.outdated = true;
  return { ...pull, review, review_rounds: Array.isArray(pull.reviews) ? pull.reviews.filter((r) => r.state === "APPROVED" || r.state === "REQUEST_CHANGES").length : null };
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

// durations (K-70, K-71, R-53-04): a median only from five observations, otherwise the single values with the count.
export function durations(items, from, to) {
  const values = items
    .filter((item) => item[from] && item[to])
    .map((item) => ({ number: item.number, hours: Math.round(((Date.parse(item[to]) - Date.parse(item[from])) / 36e5) * 10) / 10 }))
    .filter((v) => Number.isFinite(v.hours) && v.hours >= 0);
  if (values.length >= MEDIAN_FROM) return { count: values.length, median_hours: median(values.map((v) => v.hours)), values: null };
  return { count: values.length, median_hours: null, values };
}

// ciRate (K-32): successful / completed runs of the last 7 days; without completed runs "no runs".
// Rate = success / (success + failure) of the finished runs. Runs cancelled before they finished and skipped runs are
// reported next to it, never inside the rate (PO decision, #1289).
export function ciRate(runs, now) {
  if (!runs) return null;
  const recent = runs.filter((r) => r.status === "completed" && r.started_at && now.getTime() - Date.parse(r.started_at) <= 7 * DAY_MS);
  const count = (conclusion) => recent.filter((r) => r.conclusion === conclusion).length;
  const success = count("success"), failure = count("failure"), cancelled = count("cancelled"), skipped = count("skipped");
  const finished = success + failure;
  const extra = { cancelled, skipped, other: recent.length - finished - cancelled - skipped };
  if (finished === 0) return { completed: 0, success: 0, ...extra, rate: null, reason: "No finished runs in 7 days" };
  return { completed: finished, success, ...extra, rate: Math.round((success / finished) * 100), reason: null };
}

// Decisions name their qualifying evidence. Closure is terminal state, never proof of a stakeholder decision.
export function decisionState(issue, pulls, approversConfigured) {
  const implemented = pulls.some((p) => p.state === "merged" && (p.closes.includes(issue.number) || p.refs.includes(issue.number)));
  const base = { number: issue.number, title: issue.title, implementation: implemented ? "implemented" : "unclear", provenance: null };
  const closed = issue.state === "closed";
  const terminal = () => ({ ...base, state: "closed", reason: issue.labels?.includes("obsolete") ? "closed as obsolete (consolidated)" : "closed; completion reason not recorded" });
  if (!Array.isArray(issue.comments)) return closed ? terminal() : { ...base, state: "unknown", reason: "Comments not fetched yet" };
  if (issue.comments_current === false) return closed ? terminal() : { ...base, state: "unknown", reason: issue.comments_reason ?? "Comment pagination incomplete" };
  const evidence = issue.comments.filter((c) => (c.approver && c.decision) || c.relay).sort((a, b) => (b.id ?? 0) - (a.id ?? 0))[0];
  if (evidence) {
    if (!Number.isSafeInteger(evidence.id) || evidence.id < 1 || !evidence.author) return { ...base, state: "unknown", reason: "Decision comment identity missing" };
    return { ...base, state: "decided", reason: null,
      provenance: { kind: evidence.approver && evidence.decision ? "approver" : "relay", actor: evidence.author, comment: evidence.id },
      waiting_hours: evidence.created_at && issue.created_at ? Math.round(((Date.parse(evidence.created_at) - Date.parse(issue.created_at)) / 36e5) * 10) / 10 : null,
      comments_complete: issue.comment_count === null ? null : issue.comments.length >= issue.comment_count };
  }
  if (closed) return terminal();
  if (!approversConfigured) return { ...base, state: "unknown", reason: "MCR_APPROVERS not set; no qualifying relay decision recorded" };
  const byApprover = issue.comments.filter((c) => c.approver);
  const state = byApprover.length > 0 ? "unclear" : "waiting";
  const first = byApprover.map((c) => c.created_at).filter(Boolean).sort()[0] ?? null;
  return {
    ...base,
    state,
    reason: null,
    waiting_hours: first && issue.created_at ? Math.round(((Date.parse(first) - Date.parse(issue.created_at)) / 36e5) * 10) / 10 : null,
    comments_complete: issue.comment_count === null ? null : issue.comments.length >= issue.comment_count,
  };
}

// releaseApprovals (K-13): approval only by an approver naming an SHA that resolves to a release tag.
export function releaseApprovals(issues, tags, approversConfigured) {
  const shas = (tags ?? []).filter((t) => t.sha).map((t) => ({ name: t.name, sha: t.sha }));
  return issues
    .filter((i) => i.kind === "release")
    .map((issue) => {
      if (!approversConfigured) return { number: issue.number, title: issue.title, state: "unknown", reason: "MCR_APPROVERS not set" };
      if (!Array.isArray(issue.comments)) return { number: issue.number, title: issue.title, state: "unknown", reason: "Comments not fetched yet" };
      if (issue.comments_current === false) return { number: issue.number, title: issue.title, state: "unknown", reason: issue.comments_reason };
      const approval = issue.comments.filter((c) => c.approver && c.approval).map((c) => ({ ...c, tag: shas.find((t) => t.sha.toLowerCase().startsWith(c.approval.toLowerCase()))?.name ?? null })).find((c) => c.tag);
      return { number: issue.number, title: issue.title, state: approval ? "approved" : "not_approved", tag: approval?.tag ?? null, at: approval?.created_at ?? null, reason: null };
    });
}

// pullOfIssue: the PR that closes the issue (merged first, then open), otherwise one that references it ("Refs #n"),
// which also carries the work; `link` says which.
export function pullOfIssue(pulls, number) {
  const closing = pulls.filter((p) => p.closes.includes(number));
  const linked = closing.length > 0 ? closing : pulls.filter((p) => p.refs?.includes(number));
  const pull = linked.find((p) => p.state === "merged") ?? linked.find((p) => p.state === "open") ?? linked[0] ?? null;
  return { pull, link: pull ? (closing.length > 0 ? "closes" : "refs") : null };
}

// blockers (K-43): changes requested or red status at the head of an open PR, a waiting decision, and every source
// that is stale or unavailable.
export function blockers(sources, pulls, decisions) {
  const list = [];
  for (const source of sources) {
    if (source.status === "stale" || source.status === "unavailable") list.push({ id: `source:${source.id}`, kind: "source", text: `Source ${source.id} is ${source.status}`, ref: source.id });
  }
  for (const pull of pulls.filter((p) => p.state === "open")) {
    if (pull.review.state === "changes_requested" && !pull.review.outdated) list.push({ id: `review:${pull.number}:${pull.head_sha}`, kind: "review", text: `PR #${pull.number}: changes requested at the head`, ref: pull.number });
    if (pull.status?.state === "red" && !pull.status_outdated) list.push({ id: `status:${pull.number}:${pull.head_sha}`, kind: "status", text: `PR #${pull.number}: checks red at the head`, ref: pull.number });
  }
  for (const decision of decisions.filter((d) => d.state === "waiting" || d.state === "unclear")) list.push({ id: `decision:${decision.number}`, kind: "decision", text: `Decision #${decision.number} ${decision.state === "unclear" ? "needs an explicit decision record" : "is waiting for an approver"}`, ref: decision.number });
  return list;
}

// acceptanceState (K-40): per issue the ticked checklist; "checked" only when a merged or open PR closing it has an
// effective approval at its head.
export function acceptanceState(issues, pulls) {
  return issues
    .filter((i) => i.kind === "feature" || i.kind === "bug")
    .map((issue) => {
      const linked = pulls.filter((p) => p.closes.includes(issue.number));
      const checked = linked.some((p) => p.state !== "closed" && p.review.state === "approved" && !p.review.outdated);
      const reported = linked.some((p) => p.checklist && p.checklist.done > 0);
      let state = "unknown";
      if (checked) state = "checked";
      else if (reported) state = "reported";
      else if (issue.checklist) state = "present";
      return { number: issue.number, state, checklist: issue.checklist, pulls: linked.map((p) => p.number) };
    });
}

// abortedReviews (K-25): review runs of codex in the log (role review-pr with PR and head) for which Gitea has no
// review of that PR at that head; without Gitea or reviews of the PR the run counts as unknown, not as aborted.
export function abortedReviews(events, pulls) {
  const runs = new Map();
  for (const event of events) {
    if (event.sender !== "codex" || event.role !== "review-pr" || !Number.isInteger(event.pr) || !event.head_sha) continue;
    runs.set(event.thread ?? `${event.pr}:${event.head_sha}`, { pr: event.pr, head_sha: event.head_sha });
  }
  let aborted = 0;
  let unknown = 0;
  for (const run of runs.values()) {
    const pull = pulls.find((p) => p.number === run.pr);
    if (!pull || !Array.isArray(pull.reviews)) unknown += 1;
    else if (!pull.reviews.some((r) => r.commit && r.commit.startsWith(run.head_sha.slice(0, 7)))) aborted += 1;
  }
  return { runs: runs.size, aborted, unknown };
}

// summaryOf condenses a snapshot content to the counters the deltas compare (K-07).
// Merges and reviews are null while the PR list is truncated or reviews are pending: a window of 50 PRs or a cache
// that is still filling would otherwise produce deltas that look exact but are not.
export function summaryOf(content) {
  const agents = content.metrics?.["K-62"]?.value ?? null;
  const gitea = content.objects?.gitea ?? null;
  const pullsComplete = gitea && !gitea.truncated?.includes("pulls");
  const reviewsComplete = pullsComplete && gitea.pending?.reviews === 0 && gitea.pulls.every((p) => p.reviews_current);
  const pulls = pullsComplete ? gitea.pulls : null;
  return {
    ...(content.objects?.log_history ? { usage_basis: content.objects.log_history.complete ? "log-archive-v1" : "log-window-v1" } : {}),
    prompts: content.metrics?.["K-51"]?.value ?? null,
    log_events: content.objects?.log_events_total ?? null,
    tokens: agents ? Object.fromEntries(["claude", "codex", "agy", "ollama"].map((agent) => [agent, agents[agent]?.tokens ?? null])) : null,
    merges: pulls ? pulls.filter((p) => p.state === "merged").length : null,
    reviews: reviewsComplete ? gitea.pulls.reduce((sum, p) => sum + p.reviews.length, 0) : null,
  };
}

const diff = (now, before) => (typeof now === "number" && typeof before === "number" ? now - before : null);

// deltas (K-07, R-53-10): difference between the current revision and the last revision at least 24 h older; if the
// history is shorter, the oldest kept revision is the baseline and the period says so.
export function deltas(history, current, now) {
  if (!current || history.length === 0) return null;
  const cutoff = now.getTime() - DAY_MS;
  const older = history.filter((entry) => Date.parse(entry.published_at) <= cutoff);
  const base = older.at(-1) ?? history[0];
  if (base.revision === current.revision) return { since_revision: base.revision, since: base.published_at, full_day: false, values: null };
  const a = current.summary;
  const b = base.summary;
  const compatibleUsage = (a.usage_basis ?? "log-window-v1") === (b.usage_basis ?? "log-window-v1");
  return {
    since_revision: base.revision,
    since: base.published_at,
    full_day: older.length > 0,
    ...(!compatibleUsage ? { usage_baseline_reason: "Historical import changed the usage baseline; imported old activity is not activity today" } : {}),
    values: {
      prompts: compatibleUsage ? diff(a.prompts, b.prompts) : null,
      log_events: compatibleUsage ? diff(a.log_events, b.log_events) : null,
      merges: diff(a.merges, b.merges),
      reviews: diff(a.reviews, b.reviews),
      tokens: compatibleUsage && a.tokens && b.tokens ? Object.fromEntries(Object.keys(a.tokens).map((agent) => [agent, diff(a.tokens[agent], b.tokens[agent])])) : null,
    },
  };
}
