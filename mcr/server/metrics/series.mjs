// Daily series for the dashboard (K-08, issue #46): one bucket per calendar day in Europe/Berlin for the last
// `days` days, newest last. Pure functions without I/O; a series whose source is missing is null, never zeros.
import { agentOf, ANSWER_EVENTS, countedTokens } from "./usage.mjs";

export const SERIES_DAYS = 14;
const ZONE = "Europe/Berlin";
const dayFormat = new Intl.DateTimeFormat("en-CA", { timeZone: ZONE, year: "numeric", month: "2-digit", day: "2-digit" });

// dayOf returns the calendar day (YYYY-MM-DD) of a time in Europe/Berlin, or null for a missing or invalid time.
export function dayOf(iso) {
  if (typeof iso !== "string" || iso === "") return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? dayFormat.format(new Date(ms)) : null;
}

// dayRange lists the last `days` calendar days up to and including the day of `now` in Europe/Berlin. It counts
// calendar dates, not 24 h steps, so a change of the clock never skips or repeats a day.
export function dayRange(now, days = SERIES_DAYS) {
  const [y, m, d] = dayOf(now.toISOString()).split("-").map(Number);
  return Array.from({ length: days }, (_, i) => new Date(Date.UTC(y, m - 1, d - (days - 1 - i))).toISOString().slice(0, 10));
}

function buckets(days, make) {
  return Object.fromEntries(days.map((day) => [day, make()]));
}

// logSeries: client prompts and counted tokens per agent and day; entries without a time do not count. `missing`
// counts answers without usage data, so a day's tokens are "at least" this much, never a complete-looking total.
// When `agyConnected` is false (default), days without agy records keep `tokens.agy = null` instead of zero.
export function logSeries(events, days, codexFromSources = false, { agyConnected = false } = {}) {
  const result = buckets(days, () => ({ prompts: 0, tokens: { claude: 0, codex: 0, agy: agyConnected ? 0 : null, ollama: 0 }, cached: { claude: null, codex: null, agy: null, ollama: null }, missing: 0 }));
  for (const event of events) {
    const slot = result[dayOf(event.time)];
    if (!slot) continue;
    const agent = agentOf(event.sender, event.model, event.recipient);
    if (agent === "human" && event.event === "prompt") slot.prompts++;
    // Codex usage comes from its own session files (#948) when they are readable; without them the ai-log numbers stay.
    if (agent === "codex" && codexFromSources) continue;
    const counted = countedTokens(event.tokens);
    if (counted !== null && agent in slot.tokens) slot.tokens[agent] = (slot.tokens[agent] ?? 0) + counted;
    else if (counted === null && agent in slot.tokens && ANSWER_EVENTS.has(event.event)) slot.missing++;
  }
  return days.map((day) => ({ day, ...result[day] }));
}

// Use the normalized DTO contract for both persisted lists and fresh pages.
export function giteaFact(key, row) {
  if (key === "pulls") return { merged: row.state === "merged" ? dayOf(row.merged_at) : null };
  if (key === "issues") return { opened: dayOf(row.created_at), closed: row.state === "closed" ? dayOf(row.closed_at) : null };
  if (row.status !== "completed") return {};
  const result = ["success", "failure", "cancelled", "skipped"].includes(row.conclusion) ? row.conclusion : "other";
  return { [result]: dayOf(row.completed_at ?? row.started_at) };
}

export function countFacts(facts) {
  const counts = {};
  for (const entry of facts) for (const [field, day] of Object.entries(entry)) {
    if (!day) continue;
    const bucket = counts[day] ??= {};
    bucket[field] = (bucket[field] ?? 0) + 1;
  }
  return counts;
}

// Older checkpoints contain only the detail lists. The oldest day of a
// truncated page may be split. Issue creation order cannot bound closure.
function listHistory(gitea, key) {
  const rows = gitea[key];
  if (!rows || gitea.parts_failed?.[key]) return { reason: "Gitea list unavailable" };
  const counts = countFacts(rows.map(row => giteaFact(key, row)));
  if (!gitea.truncated?.includes(key) && !(key === "runs" && gitea.runs_coverage)) return { counts };
  const after = key === "issues" ? null : rows.map(row => dayOf(key === "pulls" ? row.updated_at : row.started_at ?? row.completed_at)).filter(Boolean).sort()[0];
  return { counts, reason: "Gitea history incomplete", after };
}

function dayCovered(source, day) {
  if (Array.isArray(source.covered)) return source.covered.some(([after, through]) => (!after || day > after) && day <= through);
  return !source.reason || Boolean(source.after && day > source.after);
}

export function giteaSeries(gitea, days) {
  const history = Object.fromEntries(["pulls", "issues", "runs"].map(key => [key, gitea.day_history?.[key] ?? listHistory(gitea, key)]));
  return days.map(day => {
    const gaps = {};
    const carried = {};
    function bucket(key) {
      const source = history[key];
      if (source.through && day > source.through) gaps[key] = "Day after the last Gitea refresh";
      else if (!dayCovered(source, day)) gaps[key] = source.reason;
      if (gaps[key]) return null;
      if (source.carried_at && (!source.carried_through || day <= source.carried_through)) carried[key] = source.carried_at;
      return source.counts[day] ?? {};
    }
    const pulls = bucket("pulls"), issues = bucket("issues"), runs = bucket("runs");
    const cancelled = runs?.cancelled ?? 0, skipped = runs?.skipped ?? 0;
    return {
      day,
      merged: pulls ? pulls.merged ?? 0 : null,
      opened: issues ? issues.opened ?? 0 : null,
      closed: issues ? issues.closed ?? 0 : null,
      runs: runs ? { success: runs.success ?? 0, failure: runs.failure ?? 0, other: (runs.other ?? 0) + cancelled + skipped } : null,
      ...(cancelled || skipped ? { cancelled, skipped } : {}),
      ...(Object.keys(gaps).length ? { gaps } : {}),
      ...(Object.keys(carried).length ? { carried } : {}),
    };
  });
}

// dailySeries combines both; `log` or `gitea` is null when the source is missing.
export function dailySeries(events, gitea, now, days = SERIES_DAYS, options = {}) {
  const calendar = dayRange(now, days);
  const range = options.projectStart ? calendar.filter(day => day >= options.projectStart) : calendar;
  // The log fallback stays bounded while its archive imports.
  const length = options.projectStart ? 1 + (Date.parse(calendar.at(-1)) - Date.parse(options.projectStart)) / 86400000 : days;
  if (length > 36601) throw new RangeError("Historical calendar exceeds the supported range");
  const giteaDays = options.projectStart ? dayRange(now, length) : calendar;
  return { days: range, zone: ZONE, log: events ? logSeries(events, range, false, options) : null, gitea_days: giteaDays, gitea: gitea ? giteaSeries(gitea, giteaDays) : null };
}
