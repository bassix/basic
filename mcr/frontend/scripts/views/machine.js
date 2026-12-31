// Machine: state of every source, usage per work package and agent (K-60, K-62), log quality (K-56), what is not
// measured, and the statistics script as a cross-check. Host resources stay unknown.
import { dataList, el, setText } from "../lib/dom.js";
import { formatNumber, formatTime } from "../lib/format.js";
import { createDiagnosticLists } from "./diagnostic-lists.js";
import { stateTag } from "../lib/states.js";
import { SOURCE_LABELS, sourceAge, sourceDetail, sourceStateLabel } from "./freshness.js";
import { formatTokenSourceDiagnostics } from "../lib/history-coverage.js";

const UNMEASURED = { "K-90": "Host resources", "K-91": "Ollama model state", "K-55": "Agent attempts", "K-65": "Cost in euros" };

export function usageHistoryText(report) {
  const caveat = "Totals reflect recorded dated metadata; missing usage is not estimated.";
  if (!report) return `Usage rows cover the recent collector window only; no historical archive report is available. ${caveat}`;
  const date = (value) => (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : "unknown");
  const count = (value) => (Number.isSafeInteger(value) && value >= 0 ? formatNumber(value) : "unknown");
  const status = report.error ? "Archive import error" : report.complete === true ? "Archive import complete" : "Archive import incomplete";
  const note = typeof report.note === "string" && report.note ? report.note : "No archive report note.";
  const basis = report.complete === true ? "Usage rows cover the durable metadata archive." : "Usage rows cover the recent collector window while the archive is incomplete.";
  const diag = formatTokenSourceDiagnostics(report.token_source_diagnostics);
  return `${basis} Archive coverage: ${date(report.first_day)}–${date(report.last_day)} · ${count(report.events)} recorded events · ${count(report.skipped_files)} files skipped. ${status}. ${note}${diag ? ` Token source diagnostics: ${diag}.` : ""} ${caveat}`;
}

const sourceParts = new WeakMap();
function renderSources(state, now) {
  const root = document.getElementById("source-table");
  if (!root) return;
  const tokenSources = state.snapshot?.objects?.token_sources ?? null;
  const extraSources = tokenSources?.agy
    ? [{
        id: "agy",
        status: tokenSources.agy.connected ? "connected" : "not_connected",
        status_label: tokenSources.agy.status ?? tokenSources.agy.state,
        last_success_at: null,
        notes: (tokenSources.diagnostics ?? [])
          .filter((d) => d.source === "agy")
          .map((d) => `${d.reason} (${formatNumber(d.count)}, file ${d.file_hash})`),
        token_source: true,
      }]
    : [];
  const sources = [...(state.freshness?.sources ?? []), ...extraSources];
  const keys = new Set(sources.map(source => source.id));
  for (const card of [...root.children]) if (!keys.has(card.dataset.source)) card.remove();
  const unavailable = sources.filter(source => source.status === "unavailable" || source.status === "not_connected").length;
  const incomplete = sources.filter(source => !["fresh", "connected", "unavailable", "not_connected"].includes(source.status)).length;
  setText("machine-summary", sources.length ? sources.length + " sources · " + unavailable + " unavailable · " + incomplete + " partial or old" : "No source observations collected");
  for (const source of sources) {
    let card = [...root.children].find(card => card.dataset.source === source.id);
    if (!card) {
      const status = el("span"), age = el("span", { className: "muted" }), detail = el("dl", { className: "data-list" });
      card = el("details", { className: "diagnostic-card", attrs: { "data-source": source.id } }, [el("summary", {}, [el("strong", { text: SOURCE_LABELS[source.id] ?? source.id }), status, age]), detail]);
      sourceParts.set(card, { status, age, detail, signature: null });
      root.append(card);
    }
    const parts = sourceParts.get(card);
    const signature = JSON.stringify([source.status, source.status_label ?? null, source.catching_up ?? null, source.last_success_at, sourceDetail(source)]);
    parts.age.textContent = source.token_source ? (source.status_label ?? "") : sourceAge(source, now);
    if (parts.signature !== signature) {
      parts.signature = signature;
      parts.status.replaceChildren(source.token_source ? stateTag(source.status, { label: source.status_label }) : stateTag(source.status, { label: sourceStateLabel(source) }));
      dataList(parts.detail, source.token_source
        ? [["Connection", source.status_label ?? source.status], ["Diagnostics", sourceDetail(source) || "None recorded"]]
        : [["Last success", source.last_success_at ? formatTime(source.last_success_at) : "Never succeeded"], ["Error or note", sourceDetail(source) || "None recorded"]]);
    }
  }
}

function renderUsage(metrics, historyReport) {
  setText("usage-history", usageHistoryText(historyReport));
  setText("usage-coverage-summary", historyReport?.complete ? historyReport.first_day + "–" + historyReport.last_day + " · " + formatNumber(historyReport.events) + " events · " + formatNumber(historyReport.skipped_files) + " skips" : "Recent collector window; archive incomplete");
  const totals = metrics["K-62"]?.value;
  setText("usage-cache", totals ? "Not counted: Claude cache reads " + formatNumber(totals.claude?.cache_read) + "; Codex cached input " + formatNumber(totals.codex?.cached_input) + (totals.agy?.cache_read != null ? "; agy (Gemini) cached input " + formatNumber(totals.agy.cache_read) : "") + ". Missing issue attribution is not inferred." : "Token totals unavailable");
}

function renderQuality(metrics) {
  const node = document.getElementById("log-quality");
  if (!node) return;
  const q = metrics["K-56"]?.value;
  if (!q) return dataList(node, [["Log", metrics["K-56"]?.unknown_reason ?? "unknown"]]);
  setText("machine-quality-summary", formatNumber(q.malformed) + " malformed · " + formatNumber(q.unreadable ?? 0) + " unreadable · " + formatNumber(q.ambiguous) + " ambiguous · " + formatNumber(q.truncated_files) + " outside the recent window");
  dataList(node, [
    ["Files read", q.files],
    ["Legacy logs without YAML", q.legacy],
    ["Malformed headers", q.malformed],
    ["Unreadable files", q.unreadable ?? 0],
    ["Truncated headers", q.truncated],
    ["Not read (file limit)", q.truncated_files],
    ["Duplicates (same header)", q.duplicates],
    ["Superseded hook entries", q.superseded],
    ["Supersede references without target", q.unresolved_supersedes],
    ["Ambiguous keys", q.ambiguous],
    ["Times without time zone", q.unknown_time],
    ["Removed since the previous state", q.removed_since_last ?? 0],
  ].map(([label, value]) => [label, formatNumber(value)]));
}

export function renderMachine(state, now = Date.now()) {
  const metrics = state.snapshot?.metrics ?? {};
  renderSources(state, now);
  renderUsage(metrics, state.snapshot?.objects?.log_history ?? null);
  renderQuality(metrics);
  const unknown = document.getElementById("unknown-metrics");
  if (unknown) dataList(unknown, Object.entries(UNMEASURED).map(([id, label]) => [label, `unknown: ${metrics[id]?.unknown_reason ?? "no source"}`]));
  const stats = document.getElementById("stats-output");
  if (stats) {
    const data = state.snapshot?.objects?.stats;
    const source = state.freshness?.sources?.find((item) => item.id === "stats");
    stats.textContent = data?.lines ? data.lines.join("\n") : `unavailable: ${source ? sourceDetail(source) || "no result yet" : "no result yet"}`;
  }
}

export const createMachineView = () => createDiagnosticLists({
  lists: [{ kind: "usage", node: "machine-usage", disclosure: "usage-details", initial: { sort: "number" }, stateOptions: ["recorded", "partial"] }],
  onRender: renderMachine,
  onTick: state => renderSources(state, Date.now()),
});
