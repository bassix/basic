// Metrics (mcr/DATA-CATALOG.md). Each metric: value or null with unknown_reason, basis, evidence.
import { abortedReviews, acceptanceState, blockers, ciRate, currentSprint, decisionState, durations, pullOfIssue, pullView, releaseApprovals, sprintProgress } from "./project.mjs";
import { deliveredPoints, issueEstimate } from "./velocity.mjs";
import { guideline } from "./guideline.mjs";
import { dailySeries, dayOf, SERIES_DAYS } from "./series.mjs";
import { aggregateUsage, attributeIssues } from "./usage.mjs";

const metric = (value, basis, evidence = [], unknownReason = null, incomplete = null) => ({
  value: value ?? null,
  unknown_reason: value === null || value === undefined ? unknownReason : null,
  basis,
  evidence,
  // incomplete names why a value covers only part of the data (e.g. the first 50 objects of a list).
  incomplete: value === null || value === undefined ? null : incomplete,
});

// giteaView prepares the Gitea data once for metrics and views: PRs with effective review, issues with their PR
// (closing, otherwise referencing; one rule for every view).
export function giteaView(gitea) {
  if (!gitea) return null;
  // Polling diagnostics stay in persisted source data for expiry/restarts, never in immutable revisions.
  const content = { ...gitea };
  delete content.requests;
  delete content.day_history;
  const pulls = gitea.pulls.map((pull) => {
    const evidence = { ...pull };
    delete evidence.reviews_observed_at;
    delete evidence.status_observed_at;
    return pullView(evidence);
  });
  const issues = gitea.issues.map((issue) => {
    const { pull, link } = pullOfIssue(pulls, issue.number);
    return { ...issue, estimate: issueEstimate(issue), pull: pull ? { number: pull.number, state: pull.state, link } : null };
  });
  return { ...content, pulls, issues };
}

export function buildMetrics(data, sources = [], now = new Date(), archive = null) {
  const ailog = data.ailog;
  const gitea = giteaView(data.gitea);
  // Review runs carry their PR; with Gitea they count for the issue the PR closes (issue #46).
  const events = ailog ? attributeIssues(ailog.events, gitea?.pulls ?? []) : null;
  const usage = archive?.usage ?? (events ? aggregateUsage(events) : null);
  const archived = Boolean(archive?.report.complete);
  const usageBasis = archived ? "Durable metadata archive; all recorded dates" : "Recent bounded log collector window";
  const logCoverage = archive?.report.error ?? (!archived
    ? archive?.report.note ?? (ailog?.quality?.older_files_outside_window ? `${ailog.quality.older_files_outside_window} older log files are outside the collector window` : null)
    : archive.report.skipped_files > 0 ? archive.report.note : null);
  const logEvidence = archived ? ["ailog", "log-history"] : ["ailog"];
  const sourceReason = (id) => { const s = sources.find((item) => item.id === id); return s?.reason ?? s?.error?.message ?? s?.error ?? "not collected yet"; };
  const unknownLog = `Source ai-log unavailable: ${sourceReason("ailog")}`;
  const giteaSource = sources.find((s) => s.id === "gitea");
  // Catching up leaves the source fresh, but figures still cover only collected records.
  const giteaCatchingUp = Boolean(giteaSource?.catching_up && Object.keys(giteaSource.catching_up).length > 0);
  const complete = Boolean(gitea) && giteaSource?.status === "fresh" && !giteaCatchingUp;
  const unknownGitea = (giteaSource?.reason || giteaSource?.error) ? `Gitea unavailable: ${giteaSource.reason ?? giteaSource.error?.message ?? giteaSource.error}` : "Source gitea unavailable";
  const sprints = sprintProgress(data.plan, gitea, complete, now);
  const milestoneError = gitea?.parts_failed?.milestones;
  const milestoneErrorText = typeof milestoneError === "string" ? milestoneError : milestoneError?.message ?? milestoneError?.code;
  const milestoneFailure = milestoneError
    ? `Gitea milestones could not be read: ${milestoneErrorText || "unknown error"}`
    : gitea && "milestones" in gitea && !Array.isArray(gitea.milestones)
      ? "Gitea milestones not collected"
      : null;
  const decisions = gitea ? gitea.issues.filter((i) => i.kind === "decision").map((i) => decisionState(i, gitea.pulls, gitea.approvers_configured)) : null;
  const pullsOpen = gitea ? gitea.pulls.filter((p) => p.state === "open") : null;
  const merged = gitea ? gitea.pulls.filter((p) => p.state === "merged") : null;
  const cut = (key) => (gitea?.truncated?.includes(key) ? `${key} pagination incomplete; collected records only` : null);
  const catchingUpNote = gitea && giteaCatchingUp
    ? `Gitea source catching up (${Object.entries(giteaSource.catching_up).map(([kind, [done, total]]) => total == null ? `${done} ${kind}` : `${done} of ${total} ${kind}`).join(", ")}); collected records only`
    : null;
  // A stale, partial or catching-up source only covers collected records; say so on every Gitea figure so nothing looks complete.
  const staleGitea = gitea && giteaSource && giteaSource.status !== "fresh"
    ? `Gitea source ${giteaSource.status}, data as of ${giteaSource.last_success_at ?? giteaSource.restored_from ?? "an unknown time"}; later events are not counted`
    : catchingUpNote;
  const g = (value, basis, evidence, incomplete = null) => metric(gitea ? value() : null, basis, evidence, unknownGitea, incomplete ?? staleGitea);
  return {
    "K-01": metric(!milestoneFailure && gitea && data.plan ? currentSprint(sprints) : null, "Verified active plan sprint number and open release milestone; sub-sprint and label total pending until issue pagination completes; published-release conflicts remain visible", ["plan", "progress"], milestoneFailure ?? (!gitea ? unknownGitea : `Source plan unavailable: ${sourceReason("plan")}`)),
    "K-04": g(() => Object.fromEntries(["release", "decision", "lesson", "bug", "side", "feature"].map((kind) => [kind, gitea.issues.filter((i) => i.kind === kind).length])), "issue kind by precedence: Release v…, type:decision, type:lesson, type:bug, [Side package], otherwise feature", ["gitea-normalize"], cut("issues")),
    "K-05": metric(milestoneFailure ? null : data.plan || gitea ? sprints : null, "issues of the mapped milestone, closed / all; milestone counters remain exact with a partial issue list", ["progress"], milestoneFailure ?? "Sources plan and gitea unavailable"),
    "K-09": g(() => deliveredPoints(gitea.issues), "Gitea issue declarations and sprint labels; closed issues counted once", ["gitea-normalize"], cut("issues")),
    "K-11": g(() => decisions, "type:decision issues: explicit approver or configured relay decision with comment provenance; unproven closures remain closed, never inferred decided", ["decisions"]),
    "K-13": g(() => releaseApprovals(gitea.issues, gitea.tags, gitea.approvers_configured), "approver comment \"Approved <sha>\" resolving to a tag, neither negated nor conditional", ["decisions"]),
    "K-22": g(() => Object.fromEntries(gitea.pulls.map((p) => [p.number, p.review])), "last APPROVED/REQUEST_CHANGES of a non-author at the head; earlier approval only: invalidated", ["review"]),
    "K-25": metric(gitea && (ailog || archive?.report.complete) ? abortedReviews(archive?.report.complete ? archive.reviewEvents() : ailog.events, gitea.pulls) : null, `${usageBasis}; codex log runs with role review-pr, PR and head without a Gitea review at that head`, ["review", ...logEvidence], !ailog ? unknownLog : unknownGitea, logCoverage ?? cut("pulls") ?? staleGitea),
    "K-42": metric(data.retro?.lessons ?? null, "entries of the table \"From this project\" in plan/01-lessons.md", ["retro"], data.retro ? "Section \"From this project\" in plan/01-lessons.md missing" : `Source retro unavailable: ${sourceReason("retro")}`),
    "K-73": metric(null, "Ready for acceptance to approval", [], "Version 3 of the way of working has no \"Ready for acceptance\" step; acceptance happens in the sprint review"),
    "K-24": g(() => merged.map((p) => ({ number: p.number, merge_sha: p.merge_sha, merged_at: p.merged_at, merged_by: p.merged_by })), "merged: true with merge SHA from Gitea", ["pull-state"], cut("pulls")),
    "K-30": g(() => Object.fromEntries(pullsOpen.map((p) => [p.number, p.status_outdated ? null : p.status?.state ?? null])), "combined commit status at the head of open PRs; required contexts not collected by the read adapter", ["ci-state"]),
    "K-32": metric(gitea?.runs ? ciRate(gitea.runs, now) : null, "successful / finished (success or failure) Actions runs of the last 7 days; cancelled and skipped runs are reported separately", ["ci-state"], gitea ? gitea.parts_failed?.runs?.message ?? "Actions runs not collected" : unknownGitea, cut("runs") ?? staleGitea),
    "K-33": g(() => Object.fromEntries(gitea.pulls.map((p) => [p.number, p.reported_check])), "line with make check in the PR description, reported (not verified)", ["pr-evidence"]),
    "K-40": g(() => acceptanceState(gitea.issues, gitea.pulls), "issue checklist; reported in a closing PR; checked with an effective approval", ["ak-state"]),
    "K-43": metric(blockers(sources, gitea?.pulls ?? [], decisions ?? []), "changes requested or red checks at an open PR head, waiting decisions, stale or unavailable sources", ["waypoints"]),
    "K-64": metric(guideline(usage?.by_issue ?? null, gitea), `${usageBasis}; per work package: product lines of the closing PR (without tests and docs) against the former 300-line guideline (superseded by #576), agent time from the log (gaps under 15 min) against 2 h, review rounds and tokens as information`, ["guideline", ...logEvidence], "Sources ai-log and gitea unavailable", logCoverage ?? cut("issues") ?? cut("pulls") ?? staleGitea),
    "K-08": metric(archive?.series ?? (ailog || gitea ? { ...dailySeries(events, data.gitea, now, SERIES_DAYS, { projectStart: archive?.report.project_start ?? dayOf(data.git?.first_committed_at), agyConnected: Boolean(archive?.tokenSources?.agy?.connected) }), ...(archive?.tokenSources ? { sources: { agy: archive.tokenSources.agy }, diagnostics: archive.tokenSources.diagnostics } : {}) } : null), archive?.series ? "Full recorded calendar range in Europe/Berlin; log charts query durable day-by-agent rollups" : "Europe/Berlin calendar days: 14 days of ai-log prompts and tokens; Gitea merges, issues and completed runs since project start", ["series"], "Sources ai-log and gitea unavailable", archive?.report.error ?? (archive && !archive.report.complete ? archive.report.note : null) ?? cut("pulls") ?? cut("issues") ?? cut("runs") ?? staleGitea),
    "K-70": g(() => durations(gitea.issues.filter((i) => i.state === "closed" && merged.some((p) => p.closes.includes(i.number))), "created_at", "closed_at"), "issue created to closed with a merged closing PR; median from 5 values", ["durations"], cut("issues") ?? cut("pulls")),
    "K-71": g(() => durations(merged, "created_at", "merged_at"), "PR created to merged; median from 5 values", ["durations"], cut("pulls")),
    "K-84": g(() => ({ version: gitea.version, main: gitea.branches.main, develop: gitea.branches.develop }), "Gitea /version and branches main, develop", ["gitea-normalize"]),
    "K-03": metric(data.plan ? { sprints: data.plan.sprints, releases: data.plan.releases, releases_unknown_reason: data.plan.releases_unknown_reason } : null, "plan/README.md, table Sprints and the sentence about releases", ["plan"], `Source plan unavailable: ${sourceReason("plan")}`),
    "K-41": metric(data.retro ? data.retro.retros : null, "docs/retro/<issue>.md, lines OPEN", ["retro"], `Source retro unavailable: ${sourceReason("retro")}`),
    "K-51": metric(usage ? usage.totals.prompts : null, `${usageBasis}; entries with event prompt or subagent-prompt`, logEvidence, unknownLog, logCoverage),
    "K-52": metric(usage ? usage.totals.sessions : null, `${usageBasis}; distinct recorded session identifiers (legacy headers may lack them)`, logEvidence, unknownLog, logCoverage),
    "K-55": metric(null, "No machine-readable source", [], "Agent attempts are not logged (retrospectives are free text only)"),
    "K-56": metric(ailog ? ailog.quality : null, "Recent bounded collector quality: legacy logs, malformed and oversized headers, duplicates; archive skips have their own import report", ["ailog"], unknownLog),
    "K-60": metric(usage ? usage.by_issue : null, `${usageBasis}; per agent: uncached input (Codex: input − cached_input) + output + cache_creation, otherwise total; issue from the branch, else from the PR of a review run`, logEvidence, unknownLog, logCoverage),
    "K-62": metric(usage ? usage.totals.agents : null, `${usageBasis}; cache_read, cache_creation, cached_input, reasoning_output per agent`, logEvidence, unknownLog, logCoverage),
    "K-65": metric(null, "No billing data", [], "Euro costs unknown without reliable billing data"),
    "K-83": metric(data.git ?? null, "git rev-parse, symbolic-ref, status", ["git"], `Source git unavailable: ${sourceReason("git")}`),
    "K-90": metric(null, "No telemetry connected", [], "Host resources are not measured"),
    "K-91": metric(null, "No read access provided", [], "Model state is not read"),
  };
}
