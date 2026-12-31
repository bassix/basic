// Signal stream model (issue #46): log messages, PRs opened and merged, reviews, completed CI runs, issues opened and
// closed and releases in one list, merged and sorted before anything is cut. Pure functions without DOM, so the
// overview renders them (cockpit.js) and the tests check them in Node.
import { formatWhen } from "../lib/format.js";

// Participants of the log in plain words (signal stream, log list, message dialog).
const PARTY = { adam: "Client", "claude-code": "Claude", codex: "Codex", agy: "agy (Gemini)", ollama: "Ollama" };
export const partyOf = (name) => PARTY[name] ?? (typeof name === "string" && name.startsWith("subagent") ? "Sub-agent" : String(name ?? "?"));

function logTitle(entry) {
  const from = partyOf(entry.sender);
  const to = partyOf(entry.recipient);
  if (entry.event === "prompt") return entry.agent === "human" ? `Prompt to ${to}` : `${from} asked ${to}`;
  if (entry.event === "answer") return `${from} answered ${to}`;
  if (entry.event === "subagent-prompt") return `${from} started a sub-agent`;
  if (entry.event === "subagent-answer") return "Sub-agent finished";
  if (entry.event === "review") return `${from} review${entry.pr ? ` of PR #${entry.pr}` : ""}`;
  return `${from} → ${to}: ${entry.event ?? "message"}`;
}

const withAuthor = (title, login) => `${title}${login ? ` · ${login}` : ""}`;
const REVIEW_VERDICT = { APPROVED: "approved", REQUEST_CHANGES: "changes requested", COMMENT: "commented" };
const RUN_TONE = { success: "success", failure: "danger" };

const evidence = (signal, source, id, target) => ({ ...signal, id: id ?? null, source, target });
const identified = (value) => value !== null && value !== undefined && value !== "";

export function* iterateSignals(state, { withProvenance = false } = {}) {
  const objects = state.snapshot?.objects;
  for (const entry of objects?.log_events ?? []) {
    const signal = {
      at: entry.time,
      category: entry.event === "review" || entry.role === "review-pr" ? "review" : "conversation",
      actor: entry.agent ?? "other",
      title: logTitle(entry),
      description: [entry.issue ? `#${entry.issue}` : "no issue", entry.verdict, entry.model].filter(Boolean).join(" · "),
      open: { kind: "log", id: entry.id },
    };
    yield withProvenance
      ? evidence(signal, "ailog", identified(entry.id) ? entry.id : null, { kind: "log", id: identified(entry.id) ? entry.id : null })
      : signal;
  }

  const gitea = objects?.gitea;
  const gate = (at, title, description, number) => ({ at, category: "review", actor: "gitea", title, description, ...(number ? { open: { kind: "pr", number } } : {}) });
  for (const pull of gitea?.pulls ?? []) {
    const target = { kind: "pr", number: identified(pull.number) ? pull.number : null };
    const opened = gate(pull.created_at, `PR #${pull.number} opened`, withAuthor(pull.title, pull.author), pull.number);
    const openedId = identified(pull.number) ? `gitea:pr:${pull.number}:opened` : null;
    yield withProvenance ? evidence(opened, "gitea", openedId, target) : opened;
    if (pull.state === "merged") {
      const merged = gate(pull.merged_at, `PR #${pull.number} merged`, withAuthor(pull.title, pull.merged_by), pull.number);
      const mergeRef = identified(pull.merge_sha) ? pull.merge_sha : pull.merged_at;
      const mergedId = identified(pull.number) && identified(mergeRef) ? `gitea:pr:${pull.number}:merged:${mergeRef}` : null;
      yield withProvenance ? evidence(merged, "gitea", mergedId, target) : merged;
    }
    for (const review of pull.reviews ?? []) {
      if (REVIEW_VERDICT[review.state]) {
        const signal = gate(review.at, `PR #${pull.number} ${REVIEW_VERDICT[review.state]}`, `${review.reviewer ?? "?"} at ${String(review.commit ?? "").slice(0, 8)}`, pull.number);
        const id = identified(review.id) ? `gitea:review:${review.id}` : null;
        yield withProvenance ? evidence(signal, "gitea", id, target) : signal;
      }
    }
  }
  for (const release of gitea?.releases ?? []) if (!release.draft) {
    const signal = gate(release.published_at, `Release ${release.tag}`, release.name || release.tag);
    const id = identified(release.tag) ? `gitea:release:${release.tag}` : null;
    yield withProvenance ? evidence(signal, "gitea", id, { kind: "release", tag: identified(release.tag) ? release.tag : null }) : signal;
  }
  for (const run of gitea?.runs ?? []) {
    if (run.status !== "completed") continue;
    const signal = { at: run.completed_at ?? run.started_at, category: "ci", actor: "gitea", title: `CI ${run.conclusion ?? "finished"}: ${run.workflow?.split("/").pop() ?? "workflow"}`, description: `${run.title} · ${run.branch ?? "?"}`, tone: RUN_TONE[run.conclusion] ?? "neutral" };
    const id = identified(run.id) ? `gitea:run:${run.id}` : null;
    yield withProvenance ? evidence(signal, "gitea", id, { kind: "run", id: identified(run.id) ? run.id : null }) : signal;
  }
  for (const issue of gitea?.issues ?? []) {
    const target = { kind: "issue", number: identified(issue.number) ? issue.number : null };
    const opened = { at: issue.created_at, category: "issue", actor: "gitea", title: `Issue #${issue.number} opened`, description: issue.title };
    const openedId = identified(issue.number) ? `gitea:issue:${issue.number}:opened` : null;
    yield withProvenance ? evidence(opened, "gitea", openedId, target) : opened;
    if (issue.state === "closed") {
      const closed = { at: issue.closed_at, category: "issue", actor: "gitea", title: `Issue #${issue.number} closed`, description: issue.title };
      const closedId = identified(issue.number) ? `gitea:issue:${issue.number}:closed` : null;
      yield withProvenance ? evidence(closed, "gitea", closedId, target) : closed;
    }
  }
}

// toSignals returns the signals of `category` (all, conversation, review, ci, issue) newest first, at most `limit`;
// the category applies before the cut, so an older CI run is found behind many newer log entries. Entries without a
// valid time are left out.
export function toSignals(state, { category = "all", limit = 300, now = Date.now() } = {}) {
  return [...iterateSignals(state)]
    .filter((signal) => signal.at && Number.isFinite(Date.parse(signal.at)))
    .filter((signal) => category === "all" || signal.category === category)
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
    .slice(0, limit)
    .map((signal) => ({ ...signal, when: formatWhen(signal.at, now) }));
}
