import { el } from "./dom.js";
import { formatNumber } from "./format.js";

function exclusionNote(report) {
  return Number.isInteger(report.before_project_start)
    ? `${formatNumber(report.before_project_start)} entries before project start not counted` : null;
}

export function historyCoverageSummary(report) {
  if (!report) return "History import status unavailable";
  if (!report.complete) return report.error ? "History import error" : report.note || "History import incomplete";
  const excluded = exclusionNote(report);
  return `History backfilled on ${report.backfilled_at?.slice(0, 10) ?? "date not recorded"} · ${formatNumber(report.skipped_files)} files skipped${report.error ? " · archive refresh error" : ""}${excluded ? ` · ${excluded}` : ""}`;
}

export function formatTokenSourceDiagnostics(diagnostics) {
  if (!Array.isArray(diagnostics) || diagnostics.length === 0) return "";
  return diagnostics
    .map((item) => `${item.source}: ${item.reason} (${formatNumber(item.count)}, file ${item.file_hash})`)
    .join(" · ");
}

// Keep the disclosure mounted/open across refreshes. Full source wording and every reason
// remain one keyboard action away, rather than repeated in headers or metadata rows.
export function renderHistoryCoverage(node, report) {
  if (!node) return;
  node.hidden = !report;
  if (!report) return;
  let details = node.querySelector("details");
  if (!details) {
    details = el("details", { className: "history-coverage" }, [el("summary", { text: "Coverage and skipped files" }), el("p")]);
    node.append(details);
  }
  const reasons = Object.entries(report.skip_reasons ?? {}).map(([reason, count]) => `${reason}: ${formatNumber(count)}`).join(" · ");
  const diag = formatTokenSourceDiagnostics(report.token_source_diagnostics);
  details.querySelector("p").textContent = [report.note ?? "Import note unavailable", report.error, exclusionNote(report),
    `${report.first_day ?? "First day unknown"}–${report.last_day ?? "last day unknown"} · ${formatNumber(report.events)} recorded events`,
    reasons ? `Skip reasons: ${reasons}` : "No skip reasons recorded",
    diag ? `Token source diagnostics: ${diag}` : null].filter(Boolean).join(" · ");
}
