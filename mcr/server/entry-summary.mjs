// Compact entry DTO: fixed fields and bounded excerpts, never whole issue/PR/usage collections.
import { clippedText, listQuality } from "./list-records.mjs";

const count = (value) => Number.isSafeInteger(value) && value >= 0 ? value : null;
const text = (value, bytes) => clippedText(value, bytes) || null;
const sha = (value) => /^[a-f0-9]{40}$/i.test(value ?? "") ? value : null;
const CATCHING_UP_KEYS = ["reviews", "comments", "issues", "pulls", "runs", "milestones", "releases", "tags", "status"];
function catchingUpView(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const entries = [];
  for (const key of CATCHING_UP_KEYS) {
    const pair = value[key];
    if (!Array.isArray(pair) || pair.length !== 2) continue;
    const done = count(pair[0]);
    const total = pair[1] === null ? null : count(pair[1]);
    if (done === null || (pair[1] !== null && total === null)) continue;
    entries.push([key, [done, total]]);
  }
  return entries.length ? Object.fromEntries(entries) : null;
}

function sourceView(source) {
  return { id: text(source.id, 30), status: text(source.status, 30),
    last_success_at: text(source.last_success_at, 40), observed_at: text(source.observed_at, 40),
    error: source.error ? { code: text(source.error.code, 30), message: text(source.error.message, 256) } : null,
    unavailable_reason: text(source.unavailable_reason, 256),
    notes: (source.notes ?? []).slice(0, 3).map((note) => clippedText(note)), notes_total: source.notes?.length ?? 0,
    catching_up: catchingUpView(source.catching_up) };
}

export function repositoryView(gitea) {
  try {
    const base = new URL(gitea?.base_url);
    if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash || !/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(gitea.repository)) return null;
    return { base_url: base.origin, repository: gitea.repository };
  } catch { return null; }
}

function blockerView(item) {
  const kind = ["source", "review", "status", "decision"].includes(item.kind) ? item.kind : "notice";
  const ref = kind === "source" ? text(item.ref, 30) : count(item.ref);
  return { id: text(item.id, 160), kind, text: text(item.text), ref };
}

export function entrySummary({ snapshot, freshness }) {
  const metrics = snapshot?.metrics ?? {}, gitea = snapshot?.objects?.gitea;
  const current = metrics["K-01"]?.value;
  const selected = (metrics["K-05"]?.value ?? []).find((sprint) => sprint.number === current?.value);
  const pendingSubSprint = current?.sub_sprints === null;
  const blockers = metrics["K-43"]?.value;
  const local = snapshot?.local;
  const branches = gitea?.branches;
  const sources = ["git", "ailog", "plan", "retro", "stats", "gitea"]
    .map((id) => freshness?.sources?.find((source) => source.id === id)).filter(Boolean).map(sourceView);
  const notices = snapshot?.notices ?? [];
  return {
    revision: snapshot?.revision ?? null,
    published_at: text(snapshot?.published_at, 40),
    freshness: { cycle: count(freshness?.cycle), checked_at: text(freshness?.checked_at, 40), sources },
    summary: {
      project: text(snapshot?.project, 80), repository: repositoryView(gitea),
      sprint: { key: typeof current?.value === "string" ? text(current.value, 100) : count(current?.value),
        number: count(current?.plan_number) ?? count(current?.value), plan_number: count(current?.plan_number), release: text(current?.release, 80),
        label: text(current?.label), sub_sprint: count(current?.sub_sprint), sub_sprints: count(current?.sub_sprints),
        reason: text(current?.reason ?? metrics["K-01"]?.unknown_reason),
        goal: pendingSubSprint ? null : text(selected?.goal), open: pendingSubSprint ? null : count(selected?.open), closed: pendingSubSprint ? null : count(selected?.closed), percent: pendingSubSprint ? null : count(selected?.percent),
        progress_reason: pendingSubSprint ? text(current.reason) : selected?.percent == null ? text(selected?.percent_reason) : null, source: "plan/README.md and Gitea milestone/sprint labels" },
      work: { known_open_pulls: Array.isArray(gitea?.pulls) ? gitea.pulls.filter((pull) => pull.state === "open").length : null,
        quality: listQuality(snapshot, "pulls"), source: "Gitea current collected pull requests" },
      attention: { total: Array.isArray(blockers) ? blockers.length : null,
        items: Array.isArray(blockers) ? blockers.slice(0, 5).map(blockerView) : [],
        reason: Array.isArray(blockers) ? null : text(metrics["K-43"]?.unknown_reason) ?? "Attention evidence unavailable",
        source: "K-43: current source state, PR head evidence and decision comments" },
      local: local ? { head: sha(local.head), branch: text(local.branch, 100), main: sha(local.local_main),
        changed_tracked: count(local.changed_tracked), untracked: count(local.untracked),
        reason: text(local.changes_unknown_reason) } : null,
      branches: Object.fromEntries(["main", "develop"].map((name) => [name, { sha: sha(branches?.[name]?.sha), at: text(branches?.[name]?.at, 40) }])),
      usage: { log_events: count(snapshot?.objects?.log_events_total), prompts: count(metrics["K-51"]?.value),
        sessions: count(metrics["K-52"]?.value), source: "ai-log metadata" },
      retention: { total: notices.length, items: notices.slice(0, 3).map((notice) => ({ id: text(notice.id, 80), text: text(notice.text) })), tone: "info" },
    },
  };
}
