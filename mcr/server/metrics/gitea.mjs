import { declaredPoints } from "./velocity.mjs";
// Normalization of Gitea objects (plan/50-control-room/52-gitea.md R-52-05 to R-52-09, catalog K-04, K-10, K-20 to
// K-33); pure functions without I/O. Only allowlisted fields leave these functions: no issue, PR or comment texts,
// only counters and flags derived from them.

const MAX_TITLE = 300;
const text = (value, max = MAX_TITLE) => (typeof value === "string" ? value.slice(0, max) : "");
const login = (user) => (typeof user?.login === "string" ? user.login.slice(0, 100) : null);
// Gitea reports never-started runs with the zero time (0001-01-01 or the Unix epoch, 1970-01-01); no Gitea event predates 2000 (#1287).
export const time = (value) => (typeof value === "string" && value !== "" && !(Date.parse(value) < 946684800000) ? value : null);

// issueKind: the first rule wins (K-04, adapted to version 3 of the way of working where issues are sprint backlog
// items): release issue, decision, lesson, bug, side package, otherwise feature.
export function issueKind({ title, labels }) {
  if (/^release v\d/i.test(title)) return "release";
  if (labels.includes("type:decision")) return "decision";
  if (labels.includes("type:lesson")) return "lesson";
  if (labels.includes("type:bug")) return "bug";
  if (/^\[side package\]/i.test(title)) return "side";
  return "feature";
}

// checklist counts the Markdown task list of a description (acceptance criteria as a checklist, way of working
// version 3); without any task line it is null, not 0 of 0.
export function checklist(body) {
  if (typeof body !== "string") return null;
  const done = (body.match(/^\s*[-*] \[[xX]\] /gm) ?? []).length;
  const open = (body.match(/^\s*[-*] \[ \] /gm) ?? []).length;
  return done + open > 0 ? { done, total: done + open } : null;
}

// bodyFacts extracts the only facts read from an issue or pull-request description so raw bodies need not be cached.
export function bodyFacts(raw) {
  const body = raw?.body;
  const { closes, refs } = linkedIssues(body);
  return {
    points: declaredPoints(body),
    checklist: checklist(body),
    closes,
    refs,
    reported_check: reportedCheck(body),
  };
}

export function normalizeIssue(raw) {
  const labels = Array.isArray(raw.labels) ? raw.labels.map((label) => text(label?.name, 100)).filter(Boolean) : [];
  const title = text(raw.title);
  const facts = raw.facts ?? bodyFacts(raw);
  const points = facts.points;
  return {
    number: raw.number,
    title,
    state: raw.state === "closed" ? "closed" : "open",
    labels,
    milestone: raw.milestone ? { id: raw.milestone.id, title: text(raw.milestone.title, 100) } : null,
    author: login(raw.user),
    created_at: time(raw.created_at),
    updated_at: time(raw.updated_at),
    closed_at: time(raw.closed_at),
    comment_count: Number.isInteger(raw.comments) ? raw.comments : null,
    ...(points.length ? { story_point_values: points } : {}),
    ...(raw.state_reason === "completed" ? { completed_explicitly: true } : {}),
    ...(["duplicate", "not_planned", "cancelled", "canceled"].includes(raw.state_reason)
      || labels.some(label => /^(?:(?:resolution|status):\s*)?(?:duplicate|not[ -]planned|wontfix|cancelled|canceled)$/i.test(label))
      ? { excluded_from_delivery: true } : {}),
    kind: issueKind({ title, labels }),
    checklist: facts.checklist,
  };
}

// linkedIssues: the PR → issue mapping only from the description (R-52-06): `Closes`/`Fixes`/`Resolves #n` close,
// `Refs #n` only references.
export function linkedIssues(body) {
  const source = typeof body === "string" ? body : "";
  const closes = [...source.matchAll(/\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s*:?\s+#(\d+)/gi)].map((m) => Number(m[1]));
  const refs = [...source.matchAll(/\brefs?\s*:?\s+#(\d+)/gi)].map((m) => Number(m[1]));
  return { closes: [...new Set(closes)], refs: [...new Set(refs)].filter((n) => !closes.includes(n)) };
}

// reportedCheck reads what the PR description reports about `make check` (K-33): green, red, skipped or null when the
// description says nothing; the SHA named in the same line is the reference, otherwise unknown.
export function reportedCheck(body) {
  if (typeof body !== "string") return null;
  const lines = body.split("\n").filter((l) => /\bmake check(?:-[a-z-]+)?\b/i.test(l));
  if (!lines.length) return null;
  const outcome = (line) => {
    const value = line.replace(/\b(0|no)\s+(errors?|failures?|failed)\b/gi, "");
    // A requirement about a future check is not an execution report. Match the clause
    // directly after the command so "failed; should rerun" remains an actual failure.
    if (/\bmake check(?:-[a-z-]+)?`?\s*:?\s*(?:(?:must|should|will|would|could|shall|can)\b|not yet\b)/i.test(line)) return "not_stated";
    // An explicitly failed attempt survives a later skipped rerun or a nearby "passed".
    if (/\b(fail(ed|s|ures?)?|errors?|red)\b|❌/i.test(value)) return "red";
    if (/\b(skip(ped)?|not (run|executed))\b/i.test(line)) return "skipped";
    if (/\b(must|should|will|not yet)\b/i.test(line)) return "not_stated";
    if (/\b(red|fail(ed|s|ure)?|error|not (passed|green))\b|❌/i.test(value)) return "red";
    return /\b(green|pass(ed|es)?|ok|success(ful)?)\b|✅/i.test(value) ? "green" : "not_stated";
  };
  const line = lines.find((l) => outcome(l) === "red") ?? lines.find((l) => outcome(l) !== "not_stated") ?? lines[0];
  const state = outcome(line);
  // An SHA needs at least one letter a–f, so a date like 20261025 is not taken for one.
  const sha = /\b((?=[0-9a-f]*[a-f])[0-9a-f]{7,40})\b/i.exec(line)?.[1]?.toLowerCase() ?? null;
  const command = /\bmake check-[a-z-]+\b/i.exec(line)?.[0];
  const commandOf = text => /\bmake check(?:-[a-z-]+)?\b/i.exec(text)?.[0].toLowerCase();
  const mixed = state === "red" && (lines.some(other => other !== line && commandOf(other) === commandOf(line)
    && ["green", "skipped"].includes(outcome(other)))
    || /\b(?:rerun|again|retry)\b.*\b(?:skipped|passed|green|ok)\b/i.test(line));
  return { state, sha, ...(command ? { command } : {}), ...(mixed ? { ambiguous: true } : {}) };
}

export function normalizePull(raw) {
  const merged = raw.merged === true && typeof raw.merge_commit_sha === "string" && raw.merge_commit_sha !== "";
  const facts = raw.facts ?? bodyFacts(raw);
  return {
    number: raw.number,
    title: text(raw.title),
    state: merged ? "merged" : raw.state === "closed" ? "closed" : "open",
    author: login(raw.user),
    head_sha: typeof raw.head?.sha === "string" ? raw.head.sha : null,
    head_ref: text(raw.head?.ref, 200) || null,
    base_ref: text(raw.base?.ref, 200) || null,
    closes: facts.closes,
    refs: facts.refs,
    created_at: time(raw.created_at),
    updated_at: time(raw.updated_at),
    merged_at: merged ? time(raw.merged_at) : null,
    merge_sha: merged ? raw.merge_commit_sha : null,
    merged_by: merged ? login(raw.merged_by) : null,
    closed_at: time(raw.closed_at),
    checklist: facts.checklist,
    reported_check: facts.reported_check,
    lines: Number.isInteger(raw.additions) && Number.isInteger(raw.deletions) ? { added: raw.additions, removed: raw.deletions } : null,
  };
}

// fileKind sorts a changed file for the guideline of 300 lines of product code: tests and docs do not count.
export function fileKind(name) {
  const path = typeof name === "string" ? name : "";
  if (/(^|\/)(tests?|__tests__|e2e|fixtures)\//.test(path) || /\.(test|spec)\.[a-z]+$/.test(path)) return "tests";
  if (/\.md$/i.test(path) || /^(docs|plan)\//.test(path)) return "docs";
  return "product";
}

// normalizeFiles keeps only counters of `/pulls/{n}/files`, never file names (R-52-04). An answer that is not a list
// is null (unknown, never zero lines). `complete` is false when the first page is full, because further files may
// follow, or when an entry lacks its counters.
export function normalizeFiles(raw, page) {
  if (!Array.isArray(raw)) return null;
  const files = raw.filter((f) => f && typeof f === "object");
  const counted = (file) => Number.isInteger(file.additions) && Number.isInteger(file.deletions);
  const size = { product: { added: 0, removed: 0 }, tests: { added: 0, removed: 0 }, docs: { added: 0, removed: 0 }, files: files.length, complete: raw.length < page && files.length === raw.length && files.every(counted) };
  for (const file of files.filter(counted)) {
    const slot = size[fileKind(file.filename)];
    slot.added += file.additions;
    slot.removed += file.deletions;
  }
  return size;
}

export function normalizeReview(raw) {
  return {
    id: raw.id,
    reviewer: login(raw.user),
    state: typeof raw.state === "string" ? raw.state.toUpperCase().slice(0, 30) : "UNKNOWN",
    commit: typeof raw.commit_id === "string" ? raw.commit_id : null,
    at: time(raw.submitted_at),
    dismissed: raw.dismissed === true,
    stale: raw.stale === true,
  };
}

// effectiveReview (K-22, R-52-07): the last decisive review (APPROVED or REQUEST_CHANGES, not dismissed) of someone
// other than the author at the current head decides. Version 3 of the way of working names no fixed reviewer, so
// every reviewer except the author counts; a later rejection cancels an earlier approval at the same head.
export function effectiveReview(pull) {
  if (!Array.isArray(pull.reviews)) return { state: "unknown", reviewer: null, at: null, commit: null, reason: "Reviews not fetched yet" };
  const decisive = pull.reviews
    .filter((r) => (r.state === "APPROVED" || r.state === "REQUEST_CHANGES") && !r.dismissed && r.reviewer && r.reviewer !== pull.author)
    // Gitea review IDs grow with submission, so they order reliably even when a submission time is missing.
    .sort((a, b) => (a.id ?? 0) - (b.id ?? 0));
  const atHead = decisive.filter((r) => r.commit && r.commit === pull.head_sha && !r.stale);
  const last = atHead.at(-1);
  if (last) return { state: last.state === "APPROVED" ? "approved" : "changes_requested", reviewer: last.reviewer, at: last.at, commit: last.commit, reason: null };
  const earlier = decisive.filter((r) => r.state === "APPROVED").at(-1);
  if (earlier) return { state: "invalidated", reviewer: earlier.reviewer, at: earlier.at, commit: earlier.commit, reason: "Approval only at an earlier head" };
  const comment = pull.reviews.filter((r) => r.state === "COMMENT" && r.reviewer !== pull.author).at(-1);
  if (comment) return { state: "commented", reviewer: comment.reviewer, at: comment.at, commit: comment.commit, reason: null };
  return { state: "none", reviewer: null, at: null, commit: null, reason: null };
}

// normalizeStatus (K-30, R-52-08): combined commit status. Zero contexts are "no evidence"; running, mixed or failed
// contexts are never green; since branch protection is not readable with a read token, required contexts stay unknown
// and all-success is at most "present green, required unknown".
export function normalizeStatus(raw) {
  const contexts = (Array.isArray(raw?.statuses) ? raw.statuses : []).map((s) => ({ context: text(s.context, 256), state: typeof s.status === "string" ? s.status : typeof s.state === "string" ? s.state : "unknown" }));
  let state;
  if (contexts.length === 0) state = "no_evidence";
  else if (contexts.some((c) => c.state === "failure" || c.state === "error")) state = "red";
  else if (contexts.some((c) => c.state === "pending")) state = "running";
  else if (contexts.every((c) => c.state === "success" || c.state === "skipped")) state = "present_green_required_unknown";
  else state = "mixed";
  return { state, contexts };
}

export function normalizeRun(raw) {
  const terminal = ["success", "failure", "cancelled", "skipped"].includes(raw.status);
  return {
    id: raw.id,
    title: text(raw.display_title ?? raw.name),
    workflow: text(raw.path, 200) || null,
    event: text(raw.event, 40) || null,
    status: terminal ? "completed" : text(raw.status, 40) || null,
    conclusion: text(raw.conclusion, 40) || (terminal ? raw.status : null),
    head_sha: typeof raw.head_sha === "string" ? raw.head_sha : null,
    branch: text(raw.head_branch, 200) || null,
    started_at: time(raw.started_at) ?? time(raw.run_started_at) ?? time(raw.created_at),
    completed_at: time(raw.completed_at),
  };
}

// normalizeComment keeps only author, time, ID and the flags the metrics need (R-52-04): never the text.
// decision: an approver comment with a decision reference; approval: "Approved <sha>" or "Approval <sha>",
// neither negated nor conditional (R-53-05).
export function normalizeComment(raw, approvers, relays = new Set()) {
  const body = typeof raw.body === "string" ? raw.body.slice(0, 4000) : "";
  const author = login(raw.user);
  const approver = approvers.size > 0 ? approvers.has(author) : null;
  const decision = /^(?:\*{0,2})?(?:decision\s*:|decided\b|we (?:choose|decided)\b|chosen option\b|option [a-z0-9]+ (?:is|wins)\b|stakeholder decision\b)/i.test(body.trimStart()) && !/\b(no|not|undecided|pending|open)\s+(yet\s+)?(a\s+)?decision\b|\bnot\s+(yet\s+)?decided\b|\bundecided\b/i.test(body);
  const relay = relays.has(author) && body.startsWith("Stakeholder decision");
  let approval = null;
  const match = /\b(approved|approval)\b[^\n]*?\b((?=[0-9a-f]*[a-f])[0-9a-f]{7,40})\b/i.exec(body);
  if (match && !/\b(no|not|after|if|as soon as|once|unless)\b/i.test(body.slice(0, match.index + match[0].length))) approval = match[2].toLowerCase();
  const sprints = [...body.matchAll(/\*\*Sprint (\d+)(?: goal)?:\*\*([^]*?)(?=\*\*Sprint |\*\*Estimates|$)/g)].map((m) => ({ number: Number(m[1]), goal: m[0].startsWith(`**Sprint ${m[1]} goal:`) ? m[2].split("\n")[0].trim().slice(0, 300) : null, issues: [...m[2].matchAll(/#(\d+)/g)].map((i) => Number(i[1])) }));
  const points = declaredPoints(body);
  return { id: raw.id, author, created_at: time(raw.created_at), approver, decision, relay, approval, ...(points.length ? { story_point_values: points } : {}), ...(sprints.length ? { sprints } : {}) };
}
