import { clippedText } from "./record-text.mjs";
export { clippedText } from "./record-text.mjs";
// Narrow, current-snapshot projections. Historical source_records are deliberately not membership.
import { iterateSignals } from "../frontend/scripts/views/signals.js";
import { planningRecords } from "../frontend/scripts/lib/planning-records.js";
import { diagnosticRecords } from "../frontend/scripts/lib/diagnostic-records.js";

const STATES = new Set(["open", "closed", "merged"]);
const ACTORS = new Set(["human", "claude", "codex", "agy", "ollama", "gitea"]);
const positive = (value) => Number.isSafeInteger(value) && value > 0;

function time(value) {
  const ms = typeof value === "string" && value.length <= 40 ? Date.parse(value) : NaN;
  return Number.isFinite(ms) ? { at: new Date(ms).toISOString(), at_ms: ms } : { at: null, at_ms: null };
}

function identity(value) {
  return typeof value === "string" && value.length > 0 && Buffer.byteLength(JSON.stringify(value)) <= 202 && !/[\p{Cc}\p{Cs}]/u.test(value) ? value : null;
}

function target(value) {
  if (!value || typeof value !== "object") return null;
  if (["pr", "issue", "retro"].includes(value.kind) && positive(value.number)) return { kind: value.kind, number: value.number, ...(positive(value.comment) ? { comment: value.comment } : {}) };
  if (["log", "run"].includes(value.kind) && identity(String(value.id ?? ""))) return { kind: value.kind, id: String(value.id) };
  if (value.kind === "release" && identity(value.tag)) return { kind: value.kind, tag: value.tag };
  return null;
}

// Indexed columns already carry these values; avoid storing a second copy in every JSON payload.
export function storedListPayload({ payload, filters }) {
  const { id, number, state, title, at, category, actor, source, ...detail } = payload;
  return JSON.stringify({ ...detail, ...(filters ? { filters } : {}) });
}

export function restoredListPayload(kind, row) {
  const { filters, ...detail } = JSON.parse(row.payload);
  if (Array.isArray(detail.labels)) detail.labels = detail.labels.slice(0, 4).map(label => clippedText(label, 32));
  if (typeof detail.milestone === "string") detail.milestone = clippedText(detail.milestone, 100);
  const base = { id: row.id, title: clippedText(row.title), at: row.at };
  return kind === "signals"
    ? { ...base, ...detail, category: row.category, actor: row.actor, source: row.source }
    : { ...base, ...detail, number: row.number, state: row.status };
}

function workRecord(kind, item) {
  if (!positive(item?.number) || !STATES.has(item.state) || (kind === "issues" && item.state === "merged")) return null;
  const title = clippedText(item.title);
  const payload = {
    id: `${kind}:${item.number}`, number: item.number, title, state: item.state,
    author: clippedText(item.author, 100) || null,
    ...time(item.updated_at ?? item.created_at),
    target: { kind: kind === "issues" ? "issue" : "pr", number: item.number },
    truncated: title !== item.title,
  };
  if (kind === "issues") {
    payload.kind = clippedText(item.kind, 30) || null;
    payload.milestone = clippedText(item.milestone?.title, 100) || null;
    // Full metadata stays searchable in SQLite; the response projects a bounded preview.
    payload.labels = (item.labels ?? []).filter(label => typeof label === "string").slice(0, 4).map(label => clippedText(label, 32));
    payload.pull = positive(item.pull?.number) ? { number: item.pull.number, state: STATES.has(item.pull.state) ? item.pull.state : null } : null;
  } else {
    payload.head_sha = /^[0-9a-f]{40}$/i.test(item.head_sha ?? "") ? item.head_sha : null;
    payload.review = item.review?.outdated ? null : clippedText(item.review?.state, 30) || null;
    payload.review_reason = clippedText(item.review?.reason ?? (item.review?.outdated ? item.reviews_reason ?? "Review evidence awaiting refresh" : null), 160) || null;
    payload.check = item.status_outdated ? null : clippedText(item.status?.state, 30) || null;
    payload.check_reason = clippedText(item.status_reason, 160) || null;
    payload.reported_check = clippedText(item.reported_check?.state, 30) || null;
  }
  return { kind, id: payload.id, number: payload.number, status: payload.state, title: item.title ?? "", ...time(payload.at), category: "", actor: "", source: "gitea", payload,
    ...(kind === "issues" ? { filters: { milestone: item.milestone?.title ?? null, labels: (item.labels ?? []).filter(label => typeof label === "string") } } : {}) };
}

// Null rows are explicit invalid-record evidence, counted by the index builder rather than silently accepted.
export function* listRecords(snapshot) {
  const gitea = snapshot?.objects?.gitea;
  for (const kind of ["issues", "pulls"]) for (const item of gitea?.[kind] ?? []) yield { kind, row: workRecord(kind, item) };
  for (const kind of ["sprints", "releases", "milestones", "runs", "usage", "retros", "lessons", "decisions", "effort"]) for (const item of ["sprints", "releases", "milestones", "runs"].includes(kind) ? planningRecords(snapshot, kind) : diagnosticRecords(snapshot, kind)) {
    if (!identity(item.id)) { yield { kind, row: null }; continue; }
    const title = clippedText(item.title), stamp = time(item.at);
    const payload = { id: item.id, title, number: item.number ?? null, state: clippedText(item.state, 30), at: stamp.at,
      description: clippedText(item.description, 160), warning: clippedText(item.warning, 160), progress: clippedText(item.progress, 100),
      version: item.version ?? null, target: target(item.target), truncated: title !== item.title };
    yield { kind, row: { kind, id: item.id, title: item.title, number: item.number ?? null, status: payload.state, ...stamp, category: "", actor: "", source: "gitea", payload } };
  }
  for (const signal of iterateSignals({ snapshot }, { withProvenance: true })) {
    const stamp = time(signal.at), sourceId = identity(signal.id), evidence = target(signal.target);
    const id = sourceId ? `${signal.source}|${sourceId}` : null;
    if (!id || stamp.at === null || !evidence) { yield { kind: "signals", row: null }; continue; }
    const title = clippedText(signal.title), description = clippedText(signal.description);
    const payload = { id, title, description, at: stamp.at, category: signal.category,
      actor: ACTORS.has(signal.actor) ? signal.actor : "other", source: signal.source, target: evidence,
      tone: ["success", "danger"].includes(signal.tone) ? signal.tone : "neutral",
      truncated: title !== signal.title || description !== signal.description };
    yield { kind: "signals", row: { kind: "signals", id, number: evidence.number ?? null, status: "", title: signal.title, ...stamp,
      category: payload.category, actor: payload.actor, source: payload.source, payload } };
  }
}

export function listQuality(snapshot, kind, omitted = 0, duplicates = 0) {
  const sourceIds = ["signals", "usage", "effort"].includes(kind) ? ["gitea", "ailog"] : ["sprints", "releases"].includes(kind) ? ["gitea", "plan"] : ["retros", "lessons"].includes(kind) ? ["retro"] : ["gitea"];
  const sources = sourceIds.map((id) => {
    const source = snapshot?.sources?.find((item) => item.id === id);
    return { id, status: clippedText(source?.status, 30) || "unavailable",
      cause: clippedText(source?.reason ?? source?.error?.message ?? source?.error, 200) || (source ? null : "Source has not been collected") };
  });
  const gitea = snapshot?.objects?.gitea;
  const parts = kind === "signals" ? ["issues", "pulls", "releases", "runs"] : kind === "sprints" ? ["milestones", "issues", "pulls", "releases"] : kind === "releases" ? ["releases", "tags", "milestones"] : ["retros", "lessons"].includes(kind) ? [] : ["usage", "effort"].includes(kind) ? ["issues", "pulls"] : kind === "decisions" ? ["issues"] : [kind];
  const causes = [];
  const metric = { usage: "K-60", effort: "K-64", retros: "K-41", decisions: "K-11" }[kind];
  if (metric && snapshot?.metrics?.[metric]?.value == null) causes.push(snapshot?.metrics?.[metric]?.unknown_reason ?? `${kind} not collected`);
  if (kind === "lessons" && !Array.isArray(snapshot?.objects?.retro?.lessons)) causes.push("Lesson source not collected");
  const giteaSource = snapshot?.sources?.find((item) => item.id === "gitea");
  if (kind === "decisions" && (gitea?.pending?.comments > 0 || giteaSource?.catching_up?.comments)) causes.push("Decision comment evidence incomplete");
  for (const part of parts) {
    if (!Array.isArray(gitea?.[part])) causes.push(`Gitea ${part} unavailable`);
    if (gitea?.parts_failed?.[part]) causes.push(`Gitea ${part} fetch failed`);
    if (gitea?.truncated?.includes(part)) causes.push(`Gitea ${part} pagination incomplete`);
  }
  if (kind === "signals" && (gitea?.pending?.reviews > 0 || giteaSource?.catching_up?.reviews || gitea?.parts_failed && Object.keys(gitea.parts_failed).some((key) => key.startsWith("reviews:")))) causes.push("Gitea review detail incomplete");
  if (kind === "signals" && !Array.isArray(snapshot?.objects?.log_events)) causes.push("Log signals unavailable");
  if (kind === "signals" && snapshot?.objects?.log_events_total > (snapshot.objects.log_events?.length ?? 0)) causes.push("Log signals limited to the current snapshot window");
  for (const source of sources) if (source.status !== "fresh") causes.push(`${source.id}: ${source.cause ?? source.status}`);
  if (omitted) causes.push("Invalid source records omitted");
  if (duplicates) causes.push("Duplicate source identities omitted");
  return { scope: "current snapshot", complete: causes.length === 0, causes, sources, omitted, duplicates };
}
