import { historyCoverageSummary, renderHistoryCoverage } from "../lib/history-coverage.js";
// Dashboard (issue #46): KPI tiles and daily charts from the shared snapshot (K-01, K-05, K-08, K-43, K-64,
// K-71). Every chart names source, rule and the time of the last successful fetch of its source; a missing source
// shows its reason instead of an empty or zero chart. Charts are drawn only while the view is visible, for the width
// of their panel, and again when it changes.
import { giteaLink } from "../lib/gitea.js";
import { columnChart, ring, sparkline } from "../lib/charts.js";
import { dataList, el, setText } from "../lib/dom.js";
import { formatCompact, formatNumber, formatTime, hoursText } from "../lib/format.js";
import { stateLabel } from "../lib/states.js";
import { renderAttention } from "./attention.js";
import { sourceDetail } from "./freshness.js";

const MIN_DAYS = 7;
const GITEA_STALE_MS = 10 * 60 * 1000;
const MIN_RELEASE_ISSUES = 5;
const knownTime = (iso) => typeof iso === "string" && iso !== "" && Number.isFinite(Date.parse(iso));
export const AGENTS = [
  ["claude", "Claude", "series-1"],
  ["codex", "Codex", "series-2"],
  ["agy", "agy (Gemini)", "series-4"],
  ["ollama", "Local AI", "series-3"],
];
export const COST_AGENTS = AGENTS.map(([agent, label, color]) => [agent, agent === "claude" ? "Claude Code" : label, color]);

export const DEFAULT_TOKEN_LABELS = {
  fresh: "fresh",
  processed: "processed (with cache)",
  explanation: "Fresh: uncached input + output + cache write. Processed (with cache): fresh + cached input read.",
};

const tokensOf = (day) => AGENTS.reduce((total, [agent]) => total + (Number.isFinite(day.tokens?.[agent]) ? day.tokens[agent] : 0), 0);
const sum = (list, value) => list.reduce((total, item) => total + value(item), 0);

// formatAgentTokenSummary lists fresh tokens and, where cached input is reported (not null), processed tokens
// (fresh + cached) per agent. Sources without a cached figure show only the fresh value; days with gaps or
// answers without usage data mark both values as lower bounds ("≥"), matching the tile headline and daily tooltip.
// An unconnected agent shows "not connected" when no data was imported, or keeps its imported totals with
// "(not connected now)".
export function formatAgentTokenSummary(days, labels = DEFAULT_TOKEN_LABELS, sourceStates = null) {
  const hasIncomplete = days.some((day) => day.gap || (day.missing ?? 0) > 0);
  return AGENTS.map(([agent, name]) => {
    const sourceState = sourceStates?.[agent] ?? null;
    const notConnected = sourceState && sourceState.connected === false;
    const freshDays = days.filter((day) => Number.isFinite(day.tokens?.[agent]));
    const fresh = sum(freshDays, (day) => day.tokens[agent]);
    const unknownFresh = freshDays.length < days.length;
    const cachedDays = days.filter((day) => Number.isFinite(day.cached?.[agent]));
    if (notConnected && freshDays.length === 0 && cachedDays.length === 0) return `${name} not connected`;
    if (fresh === 0 && unknownFresh && cachedDays.length === 0) return `${name} unknown`;
    const lowerFresh = notConnected ? hasIncomplete : unknownFresh || hasIncomplete;
    const suffix = notConnected ? " (not connected now)" : "";
    const freshText = `${lowerFresh ? "≥ " : ""}${formatCompact(fresh)} ${labels.fresh}`;
    if (cachedDays.length === 0) return `${name} ${freshText}${suffix}`;
    const cached = sum(cachedDays, (day) => day.cached[agent]);
    const partialCache = lowerFresh || days.some((day) => Number.isFinite(day.tokens?.[agent]) && day.tokens[agent] > 0 && !Number.isFinite(day.cached?.[agent]));
    return `${name} ${freshText} / ${partialCache ? "≥ " : ""}${formatCompact(fresh + cached)} ${labels.processed}${suffix}`;
  }).join(" · ");
}

// median of a sorted list; the mean of the middle pair for an even count.
export function median(sorted) {
  if (sorted.length === 0) return null;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

// provenance writes the source line of a KPI tile: source, rule and the time of the last successful fetch.
function provenance(id, text, sources, sourceId) {
  const at = sources[sourceId]?.last_success_at;
  setText(id, `${text} · ${at ? `as of ${formatTime(at)}` : "no successful fetch yet"}`);
}

// activeRange leaves out leading days without any activity (at least MIN_DAYS stay), so a young project does not show
// mostly empty charts. An answer without usage data is activity too. Returns the index of the first day to draw.
export function activeRange(series, minDays = MIN_DAYS) {
  const days = series?.days ?? [];
  const busy = (i) => {
    const g = series.gitea?.[i + (series.gitea_days?.length ?? days.length) - days.length];
    const l = series.log?.[i];
    return Boolean((g && (g.merged || g.opened || g.closed || (g.runs && Object.values(g.runs).some(Boolean)))) || (l && (l.prompts || l.missing || AGENTS.some(([agent]) => l.tokens?.[agent] > 0 || l.cached?.[agent] > 0))));
  };
  const first = days.findIndex((_, i) => busy(i));
  return Math.max(0, Math.min(first < 0 ? days.length : first, days.length - minDays));
}

function isStaleSource(source, now = Date.now()) {
  if (!source) return false;
  if (source.status === "stale" || source.status === "failed") return true;
  if (!knownTime(source.last_success_at)) return false;
  return now - Date.parse(source.last_success_at) > GITEA_STALE_MS;
}

function staleSourceReason(source) {
  return sourceDetail(source) || (typeof source.error === "string" ? source.error : "") || stateLabel(source.status === "failed" ? "failed" : "stale");
}

function isEarlyReleaseMilestone(sprint, current, total) {
  if (!(sprint.release ?? current?.release) || sprint.published) return false;
  if (total >= MIN_RELEASE_ISSUES) return false;
  return sprint.percent !== null || (total === 0 && (!sprint.percent_reason || /no issues yet/i.test(sprint.percent_reason)));
}

function renderSprintTile(metrics, sources = {}) {
  const sprints = metrics["K-05"]?.value ?? [];
  const current = metrics["K-01"]?.value;
  const sprint = current?.value ? sprints.find((s) => s.number === current.value) : null;
  const total = sprint ? sprint.closed + sprint.open : 0;
  const gitea = sources?.gitea;
  const goal = sprint?.goal ?? "not in the plan";

  const reason = current?.reason ?? metrics["K-01"]?.unknown_reason ?? metrics["K-05"]?.unknown_reason;
  let fraction = null;
  let ringLabel = reason ?? "no active release";
  let foot = reason ?? "unknown";

  if (isStaleSource(gitea)) {
    // Stale or failed Gitea data must not look like current release progress or a missing milestone.
    const prefix = `Gitea not read since ${formatTime(gitea.last_success_at)}: ${staleSourceReason(gitea)}`;
    ringLabel = prefix;
    foot = sprint ? `${prefix} · last known: ${sprint.closed} of ${total} issues closed` : prefix;
  } else if (sprint && isEarlyReleaseMilestone(sprint, current, total)) {
    // Before the cut, finished issues carry no release milestone yet; fewer than five issues would fake progress.
    ringLabel = `${sprint.closed} of ${total} issues so far; finished issues are assigned at the cut`;
    foot = `${ringLabel} · goal: ${goal}`;
  } else if (sprint) {
    const valid = sprint.percent !== null;
    fraction = valid ? sprint.percent / 100 : null;
    ringLabel = valid ? `${sprint.percent} % of the release issues closed` : sprint.percent_reason;
    foot = `${sprint.closed} of ${total} issues closed (${valid ? `${sprint.percent} %` : sprint.percent_reason}) · goal: ${goal}`;
  }

  document.getElementById("db-sprint-ring")?.replaceChildren(ring(fraction, ringLabel));
  setText("db-sprint", sprint ? current.label ?? sprint.label ?? sprint.release : "unknown");
  setText("db-sprint-foot", foot);
  document.getElementById("db-sprint-foot")?.setAttribute("title", foot);
}

function renderFlowTiles(metrics, gitea, series, sources, historyReport = null, labels = DEFAULT_TOKEN_LABELS, fallbackSourceStates = null) {
  provenance("db-kpi-sprint-source", "Gitea milestone and plan/README.md release table · closed / all issues, not release acceptance", sources, "gitea");
  provenance("db-kpi-open-source", "Gitea · open PRs, effective review at the head", sources, "gitea");
  provenance("db-kpi-merged-source", "Gitea · merged: true with merge SHA, project history", sources, "gitea");
  provenance("db-kpi-ci-source", "Gitea Actions · successful / finished runs (cancelled and skipped excluded)", sources, "gitea");
  provenance("db-kpi-lead-source", "Gitea · PR created to merged, median from 5", sources, "gitea");
  const history = series?.history ?? historyReport;
  setText("db-tokens-label", history?.complete ? "Tokens (recorded history)" : "Tokens (14 days)");
  setText("db-kpi-tokens-explain", labels.explanation);
  provenance("db-kpi-tokens-source", tokenSourceText(history), sources, "ailog");
  const reason = (id) => metrics[id]?.unknown_reason ?? "unknown";
  const open = (gitea?.pulls ?? []).filter((p) => p.state === "open");
  const decided = (p) => !p.review?.outdated && (p.review?.state === "approved" || p.review?.state === "changes_requested");
  setText("db-open", gitea ? formatNumber(open.length) : "unknown");
  setText("db-open-foot", gitea ? `${gitea.truncated?.includes("pulls") ? "PR pagination incomplete; collected PRs only · " : ""}${formatNumber(open.filter((p) => !decided(p)).length)} without current decisive review · ${formatNumber(open.filter((p) => decided(p) && p.review?.state === "changes_requested").length)} with changes requested` : reason("K-84"));

  const days = series?.gitea;
  const missingRuns = days?.find(day => !day.runs);
  const weekly = metrics["K-32"];
  const rate = weekly?.value?.rate;
  const weeklyRate = rate == null ? weekly?.value?.reason ?? reason("K-32") : formatNumber(rate) + " %";
  if (!days?.length || missingRuns) {
    setText("db-ci-label", "CI pass rate (7 days)");
    setText("db-ci", rate == null ? "unknown" : weeklyRate);
    const gap = missingRuns?.gaps?.runs ?? "Actions history unavailable";
    setText("db-ci-foot", [rate == null ? weeklyRate : null, weekly?.incomplete, "Project history: " + gap].filter(Boolean).join(" · "));
  } else {
    setText("db-ci-label", "CI pass rate (project history)");
    const success = sum(days, day => day.runs.success);
    const finished = success + sum(days, day => day.runs.failure);
    const excluded = sum(days, day => day.runs.other);
    const cancelled = sum(days, day => day.cancelled ?? 0);
    const skipped = sum(days, day => day.skipped ?? 0);
    setText("db-ci", finished ? formatNumber(Math.round(success / finished * 100)) + " %" : "no rate");
    const result = finished ? success + " of " + finished + " finished runs successful" : "No finished runs";
    const details = result + (excluded ? ` · not counted: ${cancelled} cancelled, ${skipped} skipped, ${excluded - cancelled - skipped} other (${finished + excluded} completed in total)` : "");
    setText("db-ci-foot", ["7 days: " + weeklyRate, weekly?.incomplete, details].filter(Boolean).join(" · "));
  }

  const lead = metrics["K-71"]?.value;
  setText("db-lead", !lead ? "unknown" : lead.count === 0 ? "no values" : lead.median_hours !== null ? hoursText(lead.median_hours) : lead.values.map((v) => hoursText(v.hours)).join(", "));
  setText("db-lead-foot", `${!lead ? reason("K-71") : lead.count === 0 ? "no merged PR yet" : lead.median_hours !== null ? `median of ${formatNumber(lead.count)} merged PRs` : `${formatNumber(lead.count)} single values (median from 5)`}${metrics["K-71"]?.incomplete ? ` · ${metrics["K-71"].incomplete}` : ""}`);

  const missingMerges = days?.find(day => !Number.isFinite(day.merged));
  const today = days?.at(-1)?.merged;
  const todayText = Number.isFinite(today) ? formatNumber(today) + " today" : "Today unknown";
  setText("db-merged", days?.length && !missingMerges ? formatNumber(sum(days, day => day.merged)) : "unknown");
  setText("db-merged-foot", !days?.length ? reason("K-08") : missingMerges
    ? todayText + " · " + (missingMerges.gaps?.pulls ?? "Pull history incomplete") : todayText);
  if (series?.log) {
    // Answers without usage data make the total a lower bound, never a complete-looking number.
    const sourceStates = series?.sources ?? fallbackSourceStates ?? null;
    const isUnconnectedNull = (day, agent) =>
      sourceStates?.[agent]?.connected === false && (day.tokens?.[agent] === null || day.tokens?.[agent] === undefined);
    const missing = sum(series.log, (d) => d.missing ?? 0);
    const gaps = series.log.filter((day) => day.gap).length;
    const unknownTokenDays = series.log.filter((day) => !day.gap && AGENTS.some(([agent]) => !isUnconnectedNull(day, agent) && (day.tokens?.[agent] === null || day.tokens?.[agent] === undefined))).length;
    const measured = sum(series.log, tokensOf);
    const incomplete = missing > 0 || gaps > 0 || unknownTokenDays > 0;
    setText("db-tokens", measured === 0 && incomplete ? "unknown" : `${incomplete ? "≥ " : ""}${formatCompact(measured)} ${labels.fresh}`);
    setText("db-tokens-foot", `${formatAgentTokenSummary(series.log, labels, sourceStates)}${missing > 0 ? ` · ${formatNumber(missing)} answers without usage data` : ""}${gaps > 0 ? ` · ${formatNumber(gaps)} days have no observations` : ""}${unknownTokenDays > 0 ? ` · ${formatNumber(unknownTokenDays)} days with unknown token totals` : ""}`);
  } else {
    setText("db-tokens", "unknown");
    setText("db-tokens-foot", reason("K-08"));
  }
}

// tokenCompleteness: a day with answers without usage data shows its values as lower bounds ("≥") with a note in
// tooltip and table; a period with only such answers says so instead of "no values" (unknown is not zero).
// When an agent source is not connected, null values render as "not connected".
export function tokenCompleteness(days, labels = DEFAULT_TOKEN_LABELS, sourceStates = null) {
  const missing = (index) => days[index]?.missing ?? 0;
  const total = days.reduce((sum, d) => sum + (d.missing ?? 0), 0);
  const gaps = days.filter((day) => day?.gap).length;
  const unknownDays = days.filter((day) => !day?.gap && day?.tokens && AGENTS.every(([agent]) => day.tokens[agent] === null || day.tokens[agent] === undefined)).length;
  return {
    format: (value, index, seriesItem) => {
      if (value === null || value === undefined) {
        if (seriesItem?.agent && sourceStates?.[seriesItem.agent]?.connected === false) return "not connected";
        return "unknown";
      }
      const prefix = missing(index) > 0 ? "≥ " : "";
      const fresh = `${prefix}${formatCompact(value)}`;
      if (!Array.isArray(seriesItem?.cached)) return fresh;
      const cached = seriesItem.cached[index];
      if (!Number.isFinite(cached)) return `${fresh} ${labels.fresh}`;
      return `${fresh} ${labels.fresh} · ${prefix}${formatCompact(value + cached)} ${labels.processed}`;
    },
    hasValues: days.some(day => day?.idle),
    note: (index) => (days[index]?.idle ? "No activity" : days[index]?.gap ? "No observations for this day; values are unknown, not zero." : missing(index) > 0 ? `${formatNumber(missing(index))} answers without usage data` : days[index]?.tokens && AGENTS.every(([agent]) => days[index].tokens[agent] === null || days[index].tokens[agent] === undefined) ? "Token totals are unknown, not zero." : null),
    empty: total > 0 || gaps > 0 || unknownDays > 0
      ? `No measured tokens in this period; ${formatNumber(total)} answers without usage data${gaps > 0 ? `; ${formatNumber(gaps)} days have no observations` : ""}${unknownDays > 0 ? `; ${formatNumber(unknownDays)} days have unknown token totals` : ""} (unknown, not zero).`
      : "No values in this period.",
  };
}

function promptCompleteness(days) {
  const gaps = days.filter((day) => day?.gap).length;
  return {
    hasValues: days.some(day => day?.idle),
    note: (index) => (days[index]?.idle ? "No activity" : days[index]?.gap ? "No observations for this day; prompt count is unknown, not zero." : null),
    empty: gaps > 0 ? `No observed prompts in this period; ${formatNumber(gaps)} days have no observations (unknown, not zero).` : "No values in this period.",
  };
}

export function tokenSourceText(history) {
  const base = "ai-log · uncached input + output + cache creation";
  if (!history) return `${base}, 14 days`;
  const state = ` · ${historyCoverageSummary(history)}`;
  if (history.complete !== true) return `${base}, 14 days${state}`;
  const range = history.first_day && history.last_day ? `${history.first_day}–${history.last_day}` : "historical range unavailable";
  return `${base}, ${range}${state}`;
}

// A measured zero still belongs in the table even when the entire period is idle.
function giteaCoverage(key) {
  return { key, incomplete: days => ({
    hasValues: true,
    format: value => Number.isFinite(value) ? formatNumber(value) : "no data collected",
    note: index => days[index]?.gaps?.[key] ?? (knownTime(days[index]?.carried?.[key]) ? `as of ${formatTime(days[index].carried[key])}` : null),
  }) };
}

// CHARTS describes every chart: figure ID, source line, source ID and how to build its series from the days.
const CHARTS = [
  { id: "db-merges", title: "Merged pull requests per day", source: "Gitea · merged: true with merge SHA", from: "gitea", ...giteaCoverage("pulls"), series: (g) => [{ label: "Merged", className: "series-1", values: g.map((d) => d.merged) }] },
  { id: "db-tokens-chart", title: "Tokens per day, all agents, last 14 days", source: "ai-log and agent session files · fresh tokens stacked by agent; hover and table show processed (with cache)", from: "ailog", last: 14, series: (l) => AGENTS.map(([agent, label, className]) => ({ agent, label, className, values: l.map((d) => d.tokens[agent]), cached: l.map((d) => d.cached?.[agent] ?? null) })), hasValues: (l) => l.some((d) => AGENTS.some(([agent]) => d.tokens?.[agent] > 0 || d.cached?.[agent] > 0)), incomplete: (l, labels, sourceStates) => tokenCompleteness(l, labels, sourceStates) },
  { id: "tk-tokens-chart", page: "tokens", title: "Tokens per day and agent", source: "Codex session files, Claude subagent transcripts, agy conversations and ai-log · uncached input + output + cache creation, one panel per agent", from: "ailog", multiples: true, series: (l) => COST_AGENTS.map(([agent, label, className]) => ({ agent, label, className, values: l.map((d) => d.tokens[agent]), cached: l.map((d) => d.cached?.[agent] ?? null) })), hasValues: (l) => l.some((d) => AGENTS.some(([agent]) => d.tokens?.[agent] > 0 || d.cached?.[agent] > 0)), incomplete: (l, labels, sourceStates) => tokenCompleteness(l, labels, sourceStates) },
  { id: "db-prompts", title: "Client prompts per day", source: "ai-log · prompts of the human, without delegations between agents", from: "ailog", series: (l) => [{ label: "Prompts", className: "series-1", values: l.map((d) => d.prompts) }], incomplete: (l) => promptCompleteness(l) },
  { id: "db-ci-chart", title: "CI runs per day", source: "Gitea Actions · completed runs by result", from: "gitea", ...giteaCoverage("runs"), series: (g) => [["Success", "series-success", "success"], ["Failure", "series-danger", "failure"], ["Other", "series-neutral", "other"]].map(([label, className, key]) => ({ label, className, values: g.map((d) => d.runs?.[key] ?? null) })) },
  { id: "db-issues", title: "Issues opened and closed per day", source: "Gitea · created_at and closed_at", from: "gitea", ...giteaCoverage("issues"), grouped: true, series: (g) => [{ label: "Opened", className: "series-1", values: g.map((d) => d.opened) }, { label: "Closed", className: "series-3", values: g.map((d) => d.closed) }] },
];

export const usd = (value) => (value === null || value === undefined ? "price unknown" : value === 0 ? "$0" : value < 0.01 ? "< $0.01" : `$${value.toFixed(2)}`);

// Only journal evidence identifies a runner. Older snapshots can still show the family total.
export function localTokenText(log, costLog) {
  const measured = log.filter(day => Number.isFinite(day.tokens?.ollama));
  if (!measured.length) return "Local AI usage unavailable";
  const total = sum(measured, day => day.tokens.ollama);
  const family = `Local AI: ${formatNumber(total)} recorded tokens`;
  const sources = new Map((costLog ?? []).map(day => [day.day, day.local_sources]));
  let gpu = 0, ollama = 0;
  for (const day of measured) {
    const source = sources.get(day.day);
    if (!source || !Number.isSafeInteger(source.gpu) || !Number.isSafeInteger(source.ollama)
        || source.gpu < 0 || source.ollama < 0 || source.gpu + source.ollama > day.tokens.ollama) return family;
    gpu += source.gpu;
    ollama += source.ollama;
  }
  return `${family} (Local GPU runner: ${formatNumber(gpu)}, recorded as Ollama: ${formatNumber(ollama)}, unspecified: ${formatNumber(total - gpu - ollama)})`;
}

// Keep each agent on its own scale. The shared SVG has 146 plot units in a 180-unit viewBox.
function multiple(figure, index, item, state, options, suffix = "") {
  const panel = figure.children[index]?.className === "chart-multiple"
    ? figure.children[index]
    : el("figure", { className: "chart-multiple" }, [el("figcaption"), el("div")]);
  const [caption, holder] = panel.children;
  const measured = options.hasValues || item.values.some(v => v > 0) || item.cached?.some(v => v > 0);
  const disconnected = state?.connected === false;
  const status = disconnected ? state.status ?? (state.has_imported || measured ? "not connected now" : "not connected") : "";
  caption.textContent = [item.label, suffix, status].filter(Boolean).join(" · ");
  const pixels = figure.clientWidth || 560;
  columnChart(holder, {
    ...options, series: [item], width: pixels * 180 / 300,
    empty: disconnected && !measured ? `${item.label} is not connected.` : options.empty,
  });
  return panel;
}

// Untrusted model names reach HTML only via textContent (setText/el in lib/dom.js) and SVG titles via createTextNode.
function costNote(day, agent, label) {
  const notes = [];
  const energy = day.energy;
  if (agent === "ollama" && energy) {
    notes.push(`Local AI busy ${energy.busy.toFixed(2)} h (${energy.busy_kwh.toFixed(3)} kWh), idle ${energy.idle.toFixed(2)} h (${energy.idle_kwh.toFixed(3)} kWh), total ${energy.kwh.toFixed(3)} kWh · ${energy.eur.toFixed(2)} EUR`);
  }
  const count = day.unpriced_tokens?.[agent] ?? day.unpriced?.[agent] ?? 0;
  if (count > 0) {
    const models = day.unknown_models?.[agent]?.join(", ");
    notes.push(`${label}: ${formatNumber(count)} tokens of models with price unknown are not included${models ? ` (${models})` : ""}`);
  }
  return notes.join(" · ") || null;
}

// renderCost: the estimated cost row under the token charts and the per-issue table. Cost is always labelled ESTIMATE;
// a day or issue without a price shows "price unknown", never 0; a mixed day with any
// unpriced token shows its cost as a lower bound ("at least …"). Unconnected agents show "not connected" / "not connected now".
export function renderCost(series, from, issues = [], sourceStates = null, period = "since project start", service = "all", filters = {}) {
  const cost = series?.cost;
  const figure = document.getElementById("tk-cost-chart");
  const table = document.getElementById("tk-issue-table");
  if (!figure || !table) return;
  setText("tk-cost-title", `Estimated cost per day, ${period} (USD, ESTIMATE)`);
  const issueTitle = `Top issues by tokens, ${period}`;
  setText("tk-issue-title", issueTitle);
  if (!cost) {
    setText("tk-issue-source", "");
    setText("tk-cost-source", "List-price estimate, not an invoice");
    setText("tk-cost-local", "");
    setText("tk-cost-unknown", "");
    figure.replaceChildren(el("p", { className: "empty", text: "Cost estimate unavailable until the log history is complete." }));
    table.replaceChildren();
    return;
  }
  const states = sourceStates ?? series?.sources ?? null;
  const days = series.days.slice(from);
  const log = cost.log.slice(from);
  const tokenDays = series.log?.slice(from) ?? [];
  setText("tk-cost-source", `Table ${cost.prices.version} · ${cost.prices.currency} ${cost.prices.unit}. ${cost.prices.note}`);
  const unknown = new Set();
  const priceUnknown = (day, agent) => day.price_unknown?.[agent] || day.unpriced?.[agent] > 0 || day.unpriced_tokens?.[agent] > 0 || day.usd[agent] === null;
  for (const day of log) {
    for (const [agent, label] of COST_AGENTS) {
      if (!priceUnknown(day, agent)) continue;
      for (const model of day.unknown_models?.[agent] ?? ["unspecified model"]) unknown.add(`${label} · ${model}`);
    }
  }
  setText("tk-cost-unknown", unknown.size ? `Excluded (price unknown): ${[...unknown].join(", ")}` : "");
  figure.replaceChildren(...COST_AGENTS.map(([agent, label, className], index) => {
    const values = log.map(d => d.usd[agent]);
    const missing = log.some(day => priceUnknown(day, agent));
    const excluded = sum(log, d => d.unpriced_tokens?.[agent] ?? d.unpriced?.[agent] ?? 0);
    return multiple(figure, index, { agent, label, className, values }, states?.[agent], {
      title: `Estimated cost per day: ${label}, ${period}`,
      days,
      hasValues: missing,
      format: (value, i) => {
        if (value == null) return "price unknown";
        if (priceUnknown(log[i], agent)) return `at least ${usd(value)}`;
        if (states?.[agent]?.connected === false && !value && !Number.isFinite(tokenDays[i]?.tokens?.[agent])) return "not connected";
        return usd(value);
      },
      note: i => costNote(log[i], agent, label),
      empty: "No cost in this period.",
    }, missing ? `USD, estimate · ${formatNumber(excluded)} tokens · price unknown (cost unknown, not zero).` : "USD, estimate");
  }));
  const minutes = sum(log, d => d.minutes?.ollama ?? 0);
  setText("tk-cost-local", `${localTokenText(tokenDays, log)} · $0 provider charges · ${formatNumber(minutes)} estimated active minutes from journal activity. Electricity includes busy and idle hours on days with local activity.`);
  const refreshIssues = () => renderIssueTable(table, cost.issue_days ?? [], days, issues, issueTitle, service, series.issue_repository, filters);
  refreshIssues();
  return refreshIssues;
}

function sortableRows(headings, rows, sort, valueOf, renderRow, groups = []) {
  const body = el("tbody");
  const headers = headings.map((text, column) => {
    const button = el("button", { text, attrs: { type: "button" } });
    button.addEventListener("click", () => {
      sort.descending = sort.column === column && !sort.descending;
      sort.column = column;
      update();
    });
    const group = groups[Math.floor((column - 1) / 2)];
    return el("th", { className: group?.[2], attrs: { scope: "col" } }, [button]);
  });
  function update() {
    headers.forEach((header, column) => {
      header.setAttribute("aria-sort", column !== sort.column ? "none" : sort.descending ? "descending" : "ascending");
    });
    const ordered = [...rows].sort((a, b) => {
      const left = valueOf(a, sort.column);
      const right = valueOf(b, sort.column);
      if (left == null || right == null) return Number(left == null) - Number(right == null);
      const order = typeof left === "number" ? left - right : left.localeCompare(right, "en", { numeric: true });
      return sort.descending ? -order : order;
    });
    body.replaceChildren(...ordered.map(renderRow));
  }
  update();
  const head = el("thead");
  if (groups.length) {
    head.append(el("tr", { className: "totals-groups" }, [
      el("td"),
      ...groups.map(([, text, className]) => el("th", { text, className, attrs: { scope: "colgroup", colspan: 2 } })),
    ]));
  }
  head.append(el("tr", {}, headers));
  return [head, body];
}

function renderIssueTable(table, details, days, issues, issueTitle, service, repository,
  { search = "", issueSort = { column: 2, descending: true } }) {
  const since = days[0];
  const until = days.at(-1);
  const totals = new Map();
  let unassigned = 0;
  for (const row of details) {
    if (row.day < since || row.day > until || (service !== "all" && row.agent !== service)) continue;
    if (row.issue === null) {
      unassigned += row.tokens;
      continue;
    }
    const total = totals.get(row.issue) ?? { issue: row.issue, tokens: 0, usd: 0, price_unknown: false, agents: {} };
    total.tokens += row.tokens;
    total.usd += row.usd;
    total.price_unknown ||= row.price_unknown;
    total.agents[row.agent] = (total.agents[row.agent] ?? 0) + row.tokens;
    totals.set(row.issue, total);
  }
  const metadata = new Map(issues.map(issue => [issue.number, issue]));
  const rows = [...totals.values()]
    .filter(row => !search || `#${row.issue}`.includes(search) || metadata.get(row.issue)?.title?.toLowerCase().includes(search))
    .sort((a, b) => b.tokens - a.tokens || a.issue - b.issue).slice(0, 20);
  const footer = el("p", { className: "chart-source", text: `${formatNumber(unassigned)} tokens in this period have no issue (main checkout or entries without an issue number).` });
  setText("tk-issue-source", `${days.length ? `${since} to ${until} · ` : ""}issue from the worktree name or the ai-log header · tokens are uncached input + output + cache creation · provider charges only (ESTIMATE)`);
  if (rows.length === 0) return table.replaceChildren(el("p", { className: "empty", text: search ? "No matching issues." : "No usage mapped to an issue in this period." }), footer);
  const headings = ["Issue", "Story points", "Tokens", "Agents", "Estimated provider cost"];
  for (const row of rows) {
    row.estimate = metadata.get(row.issue)?.estimate;
    row.agentText = Object.entries(row.agents).map(([agent, n]) =>
      `${COST_AGENTS.find(([key]) => key === agent)?.[1] ?? agent} ${formatCompact(n)}`).join(" · ");
  }
  const valueOf = (row, column) => [row.issue, row.estimate?.points, row.tokens, row.agentText,
    row.price_unknown && !row.usd ? null : row.usd][column];
  function renderRow(row) {
    const label = `#${row.issue}`;
    const issue = repository?.base_url ? el("td", {}, [giteaLink(repository, `issues/${row.issue}`, label)]) : el("td", { text: label });
    return el("tr", {}, [
      issue,
      el("td", { text: row.estimate?.points ?? (row.estimate?.state === "conflicting" ? "Conflicting" : "Unknown") }),
      el("td", { text: formatNumber(row.tokens) }),
      el("td", { text: row.agentText }),
      el("td", { text: row.price_unknown ? (row.usd > 0 ? `at least ${usd(row.usd)}` : "price unknown") : usd(row.usd) }),
    ]);
  }
  table.replaceChildren(el("table", { className: "live-table" }, [
    el("caption", { className: "sr-only", text: issueTitle }),
    ...sortableRows(headings, rows, issueSort, valueOf, renderRow),
  ]), footer);
}

export function renderCharts(state, series, scope = "dashboard", labels = DEFAULT_TOKEN_LABELS, filters = {}) {
  const sources = Object.fromEntries((state.freshness?.sources ?? []).map((s) => [s.id, s]));
  const sourceStates = series?.sources ?? state.snapshot?.objects?.token_sources ?? null;
  const asOf = (id) => (sources[id]?.last_success_at ? `as of ${formatTime(sources[id].last_success_at)}` : `${id}: no successful fetch yet`);
  const history = series?.history ?? state.snapshot?.objects?.log_history ?? null;
  const archive = series?.history?.complete === true;
  const limit = Number(filters.period) || 0;
  const period = limit ? `${limit} days` : history?.project_start === null ? "recorded history" : "since project start";
  const from = scope === "tokens"
    ? (limit ? Math.max(0, (series?.days.length ?? 0) - limit) : 0)
    : (series && !archive ? activeRange(series) : 0);
  if (scope === "tokens") setText("tk-tokens-title", `Tokens per day and agent, ${period}`);
  const logDays = series?.days.slice(from) ?? [];
  const logData = series?.log?.slice(from) ?? null;
  const separateGiteaDays = Array.isArray(series?.gitea_days);
  const giteaDays = separateGiteaDays ? series.gitea_days : logDays;
  const giteaData = series?.gitea?.slice(separateGiteaDays ? 0 : from) ?? null;
  const data = { gitea: giteaData, ailog: logData };
  const reason = state.snapshot?.metrics?.["K-08"]?.unknown_reason ?? "unknown";
  for (const chart of CHARTS) {
    if ((chart.page === "tokens") !== (scope === "tokens")) continue;
    const figure = document.getElementById(chart.id);
    if (!figure) continue;
    const sourceNote = chart.from === "ailog" && history
      ? ` · ${asOf(chart.from)} · ${historyCoverageSummary(history)}`
      : ` · ${asOf(chart.from)}`;
    if (chart.from === "ailog") renderHistoryCoverage(document.getElementById(`${chart.id.replace(/-chart$/, "")}-coverage`), history);
    const all = data[chart.from];
    const values = all && chart.last ? all.slice(-chart.last) : all;
    const days = (chart.from === "gitea" ? giteaDays : logDays).slice(chart.last ? -chart.last : 0);
    const problem = !values ? `${chart.from === "gitea" ? "Gitea" : "ai-log"} unavailable: ${reason}` : chart.needs && !chart.needs(values) ? chart.missing : null;
    const gaps = chart.key ? values?.filter(day => day.gaps?.[chart.key]) : null;
    const carried = chart.key ? values?.map(day => day.carried?.[chart.key]).filter(knownTime) : null;
    const coverage = [
      gaps?.length ? `${gaps[0].gaps[chart.key]} · ${gaps.length} of ${days.length} days without data` : "",
      carried?.length ? `${carried.length} of ${days.length} days as of ${formatTime(carried.sort((a, b) => Date.parse(a) - Date.parse(b))[0])}` : "",
    ].filter(Boolean).join(" · ");
    setText(`${chart.id.replace(/-chart$/, "")}-source`, `${chart.source}${sourceNote}${coverage ? ` · ${coverage}` : ""}`);
    if (problem) figure.replaceChildren(el("p", { className: "empty", text: problem }));
    else if (chart.multiples) {
      const options = chart.incomplete(values, labels, sourceStates);
      figure.replaceChildren(...chart.series(values).map((item, index) =>
        multiple(figure, index, item, sourceStates?.[item.agent], {
          ...options, days, title: `${chart.title}: ${item.label}, ${period}`,
        })));
    } else columnChart(figure, { title: chart.title, days, series: chart.series(values), format: chart.format, grouped: chart.grouped, hasValues: Boolean(chart.hasValues?.(values)), ...(chart.incomplete ? chart.incomplete(values, labels, sourceStates) : {}) });
  }
  if (scope === "tokens") return renderCost(series, from, state.snapshot?.objects?.gitea?.issues ?? [], sourceStates, period, filters.service, filters);
  const recent = data.ailog?.slice(-14);
  const isUnconnectedNull = (day, agent) =>
    sourceStates?.[agent]?.connected === false && !Number.isFinite(day.tokens?.[agent]);
  setText("db-tokens-total", recent
    ? `Total, 14 days: ${recent.some((d) => d.gap || (d.missing ?? 0) > 0 || AGENTS.some(([agent]) => !isUnconnectedNull(d, agent) && !Number.isFinite(d.tokens?.[agent]))) ? "≥ " : ""}${formatCompact(sum(recent, tokensOf))} ${labels.fresh} · ${formatAgentTokenSummary(recent, labels, sourceStates)} · ${localTokenText(recent, series?.cost?.log)}`
    : "Total unavailable");
  setText("db-tokens-explain", labels.explanation);
  document.getElementById("db-merged-trend")?.replaceChildren(data.gitea ? sparkline(data.gitea.map((d) => d.merged), "Merged pull requests per day") : el("span"));
  document.getElementById("db-tokens-trend")?.replaceChildren(data.ailog ? sparkline(data.ailog.map(tokensOf), "Tokens per day") : el("span"));
}

function renderGuidelineSummary(metrics) {
  const node = document.getElementById("db-guideline");
  if (!node) return;
  // Unavailable is not the same as a measured empty result.
  if (!metrics["K-64"]?.value) return dataList(node, [["Work packages", `unknown: ${metrics["K-64"]?.unknown_reason ?? "no data"}`]]);
  const rows = metrics["K-64"].value.filter((g) => g.pull);
  if (rows.length === 0) return dataList(node, [["Packages with a PR", "none yet"]]);
  const count = (field, ...values) => formatNumber(rows.filter((g) => values.includes(g[field])).length);
  const middle = median(rows.map((g) => g.reviews).filter((v) => v !== null).sort((a, b) => a - b));
  dataList(node, [
    ["Packages with a PR", formatNumber(rows.length)],
    ["Historical 300-line comparison (#576 superseded)", `${count("lines_state", "within")} · above: ${count("lines_state", "above")} · unknown: ${count("lines_state", "unknown", "at_least")}`],
    ["Historical 2 h comparison", `${count("minutes_state", "within")} · above: ${count("minutes_state", "above")} · unknown: ${count("minutes_state", "unknown")}`],
    ["Median submitted reviews", middle === null ? "unknown" : formatNumber(middle)],
  ]);
}

const costFormat = new Intl.NumberFormat("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function renderTotals(totals, { period = "all", grouping = "week", totalsSort = { column: 0, descending: true } } = {}, projectKnown = true) {
  const container = document.getElementById("tk-totals-table");
  if (!container) return;
  const download = document.getElementById("tk-download");
  if (download) download.disabled = !totals?.project;
  if (!totals?.project) {
    container.replaceChildren();
    setText("tk-totals-note", "Totals unavailable until the log history is complete.");
    return;
  }
  const project = grouping === "project";
  const { weeks, footer } = totals.periods[project ? "all" : period] ?? totals.periods.all;
  const rows = project ? [totals.project] : grouping === "day"
    ? totals.days.slice(0, Number(period) || totals.days.length) : weeks;
  const agents = [...COST_AGENTS.map(([id, label, series]) => [id, label, `totals-${series}`]), ["total", "Total", "totals-sum"]];
  const headings = [{ day: "Day", week: "Week", project: projectKnown ? "Whole project" : "Recorded history" }[grouping],
    ...agents.flatMap(([, label]) => [`${label} tokens`, `${label} cost (USD, estimate)`])];
  function renderRow(row) {
    const cells = agents.flatMap(([agent, , className]) => ["tokens", "usd"].map(metric => {
      const value = row[metric][agent];
      const prefix = row.partial[metric][agent] ? "≥ " : "";
      const text = value === null ? "–" : prefix + (metric === "tokens" ? formatNumber(value) : costFormat.format(value));
      return el("td", { text, className });
    }));
    return el("tr", {}, [el("th", { text: row.label, attrs: { scope: "row" } }), ...cells]);
  }
  container.replaceChildren(el("table", { className: "live-table" }, [
    el("caption", { className: "sr-only", text: "Token and estimated cost totals" }),
    el("colgroup"),
    ...agents.map(() => el("colgroup", { attrs: { span: 2 } })),
    ...sortableRows(headings, rows, totalsSort, (row, column) => {
      if (!column) return row.label;
      const [agent] = agents[Math.floor((column - 1) / 2)];
      return row[column % 2 ? "tokens" : "usd"][agent];
    }, renderRow, agents),
    el("tfoot", {}, [renderRow(footer)]),
  ]));
  setText("tk-totals-note", `${formatNumber(footer.unknown)} unknown daily cells across agents. – means unknown. ≥ marks a partial sum.`);
}

export function renderTokenPage(state, filters) {
  const series = state.snapshot?.metrics?.["K-08"]?.value ?? null;
  const refreshIssues = renderCharts(state, series, "tokens", DEFAULT_TOKEN_LABELS, filters);
  renderTotals(series?.totals, filters, series?.history?.project_start !== null);
  return refreshIssues;
}

export function createDashboard() {
  let last = null;
  let frame = 0;
  let observed = false;
  let labels = DEFAULT_TOKEN_LABELS;
  if (typeof fetch === "function" && typeof location === "object" && /^https?:$/.test(location.protocol)) {
    fetch(new URL("../../locales/en.json", import.meta.url))
      .then((response) => (response.ok ? response.json() : null))
      .then((catalogue) => {
        const tokens = catalogue?.dashboard?.tokens;
        if (!tokens) return;
        labels = {
          fresh: typeof tokens.fresh === "string" && tokens.fresh ? tokens.fresh : DEFAULT_TOKEN_LABELS.fresh,
          processed: typeof tokens.processed === "string" && tokens.processed ? tokens.processed : DEFAULT_TOKEN_LABELS.processed,
          explanation: typeof tokens.explanation === "string" && tokens.explanation ? tokens.explanation : DEFAULT_TOKEN_LABELS.explanation,
        };
        if (last) render(last);
      })
      .catch(() => {});
  }
  // Redraw only when a chart panel changes its width; opening a table view changes only the height.
  const widths = new WeakMap();
  const observer = typeof ResizeObserver === "function" ? new ResizeObserver((entries) => {
    const changed = entries.some((entry) => Math.round(entry.contentRect.width) !== widths.get(entry.target));
    entries.forEach((entry) => widths.set(entry.target, Math.round(entry.contentRect.width)));
    if (!changed) return;
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => last && render(last));
  }) : null;

  function render(state) {
    last = state;
    const view = document.getElementById("view-dashboard");
    if (!view || view.hidden) return;
    if (observer && !observed) {
      view.querySelectorAll(".chart-figure").forEach((figure) => observer.observe(figure));
      observed = true;
    }
    const metrics = state.snapshot?.metrics ?? {};
    const series = metrics["K-08"]?.value ?? null;
    const sources = Object.fromEntries((state.freshness?.sources ?? []).map((s) => [s.id, s]));
    renderSprintTile(metrics, sources);
    renderFlowTiles(metrics, state.snapshot?.objects?.gitea ?? null, series, sources, state.snapshot?.objects?.log_history ?? null, labels, state.snapshot?.objects?.token_sources ?? null);
    renderCharts(state, series, "dashboard", labels);
    renderGuidelineSummary(metrics);
    renderAttention("db-attention", state, "Nothing needs attention.");
  }
  return { render };
}
