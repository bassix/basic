// Header and classification (R-51-12, R-51-13): revision, cycle and the state of every source with its data age, and
// the classification note of every view (mcr/DATA-CATALOG.md, "Classification of the views").
import { el } from "../lib/dom.js";
import { formatAge, formatInterval, formatTime } from "../lib/format.js";
import { stateLabel, stateTag } from "../lib/states.js";

export const SOURCE_LABELS = { git: "Git", ailog: "Log", plan: "Plan", retro: "Retrospectives", stats: "Statistics", gitea: "Gitea", agy: "agy (Gemini)" };

export const CLASSIFICATION = {
  "view-dashboard": ["Live data", "Key figures and daily series from Gitea and ai-log; every chart names its source and the time of its last fetch."],
  "view-backlog": ["Live data", "Issues and milestones from Gitea."],
  "view-focus": ["Live data", "Plan, Gitea and log evidence; incomplete sources stay visible."],
  "view-releases": ["Live data", "Gitea milestones, releases and tags; the release table in plan/README.md and CHANGELOG.md as supporting evidence."],
  "view-activity": ["Live data", "Recent log messages and recorded metadata history from ai-log, with adjustable pages."],
  "view-evidence": ["Live data", "Reviews, check status and Actions runs from Gitea; make check results are reported in the PR description, not verified."],
  "view-machine": ["Live data", "Sources, usage and log quality; host resources are not measured."],
  "view-services": ["Live data", "Configured environment links and bounded reachability probes from /api/services; each check names its time."],
  "page-workbench": ["Live data", "Every task names an open issue and runs one agent in its own worktree; no login by decision of the stakeholder."],
  "page-tasks": ["Live data", "Paged instance-local tasks and saved immutable prompts from MCR SQLite through /api/tasks."],
  "page-learning": ["Live data", "Retrospectives and lessons from the working copy and plan/01-lessons.md."],
  "page-guardrails": ["Live data", "The guideline per work package, decisions and approvals from Gitea and ai-log; the workbench rules and tasks from the runner."],
};

const KIND = { "Live data": "live", Simulation: "simulation", Mixed: "mixed" };

export function renderClassifications(root = document) {
  for (const [id, [label, detail]] of Object.entries(CLASSIFICATION)) {
    const view = root.getElementById(id);
    if (!view || view.querySelector(":scope > .classification")) continue;
    view.prepend(el("p", { className: `classification ${KIND[label] ?? "draft"}`, attrs: { role: "note" } }, [el("strong", { text: label }), el("span", { text: ` · ${detail}` })]));
  }
}

// sourceAge: data age of a source, plus its collection interval when present in the data.
export function sourceAge(source, now = Date.now()) {
  const age = formatAge(source.last_success_at, now);
  const interval = formatInterval(source.interval_s);
  return interval ? `${age} · ${interval}` : age;
}

// catchingUpText formats backlog progress in plain words when a fresh source is still catching up.
export function catchingUpText(catchingUp) {
  if (!catchingUp || typeof catchingUp !== "object") return "";
  const parts = Object.entries(catchingUp)
    .filter(([, counts]) => Array.isArray(counts) && Number.isFinite(counts[0]))
    .map(([kind, [done, total]]) => (Number.isFinite(total) ? `${done} of ${total} ${kind}` : `${done} ${kind}`));
  return parts.length ? `catching up ${parts.join(", ")}` : "";
}

// sourceStateLabel shows catching-up progress only while the source is fresh, so real faults still show as partial.
export function sourceStateLabel(source) {
  if (source.status === "fresh") {
    const progress = catchingUpText(source.catching_up);
    if (progress) return progress;
  }
  return stateLabel(source.status);
}

// sourceText: name, state and data age of a source, so two states never read the same (R-51-12).
export const sourceText = (source, now = Date.now()) => `${SOURCE_LABELS[source.id] ?? source.id} · ${sourceStateLabel(source)} · ${sourceAge(source, now)}`;

// sourceDetail: the reason of an unavailable source, its error or its notes.
export const sourceDetail = (source) => source.unavailable_reason ?? source.error?.message ?? (source.notes?.join("; ") || "");

export function sourceSummary(sources = [], cached = false) {
  if (!Array.isArray(sources)) return "Sources unavailable";
  if (!sources.length) return "Sources not collected";
  const counts = new Map();
  for (const source of sources) {
    const status = ["fresh", "partial", "stale", "unavailable"].includes(source.status) ? source.status : "unknown";
    counts.set(status, (counts.get(status) ?? 0) + 1);
  }
  return `${cached ? "Last known sources" : "Sources"} · ${[...counts].map(([status, total]) => `${total} ${status === "fresh" ? "current" : status}`).join(" · ")}`;
}

export function renderFreshness(state, now = Date.now()) {
  const summary = document.getElementById("fresh-summary");
  const list = document.getElementById("fresh-sources");
  if (!summary || !list) return;
  const sourceLabel = document.getElementById("source-summary");
  if (sourceLabel) sourceLabel.textContent = sourceSummary(state.freshness?.sources, Boolean(state.apiError));
  const revision = state.revision ?? "–";
  if (state.apiError) {
    summary.textContent = `API unreachable (${state.apiError}) · last state: revision ${revision}${state.lastOkAt ? `, fetched ${formatAge(new Date(state.lastOkAt).toISOString(), now)}` : ""}`;
    summary.className = "freshness-summary failure-text";
  } else {
    summary.textContent = `Revision ${revision} · cycle ${state.freshness?.cycle ?? "–"} · checked ${formatTime(state.freshness?.checked_at)}`;
    summary.className = "freshness-summary";
  }
  list.replaceChildren(
    ...(state.freshness?.sources ?? []).map((source) => {
      const detail = sourceDetail(source);
      const tag = stateTag(source.status, { label: sourceText(source, now), title: detail || sourceStateLabel(source) });
      const item = el("li", { className: "source-chip" }, [tag]);
      if (detail) item.append(el("span", { className: "sr-only", text: ` (${detail})` }));
      return item;
    }),
  );
}
