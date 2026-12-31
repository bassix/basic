// Estimated cost and per-issue usage (#948). Everything here is derived from counts, model, day, worktree and issue
// number; no message text is read. The result is an ESTIMATE from a versioned list-price table, never an invoice.
import { readFileSync } from "node:fs";
import { activeMinutes } from "./metrics/usage.mjs";
import { agyCoveredDays, agyGenerationKeys, issueOfWorkTree } from "./token-sources.mjs";

export const PRICE_TABLE = JSON.parse(readFileSync(new URL("./price-table.json", import.meta.url), "utf8"));
const AGENTS = ["claude", "codex", "agy", "ollama"];
const RATES = ["input", "output", "cache_write", "cache_read"];
export const TOP_ISSUES = 10;
export const ISSUE_DAYS = 7;

const n = (value) => (Number.isFinite(value) && value > 0 ? value : 0);

// normalize: the four billable classes. OpenAI reports input including the cached part, Anthropic without it.
export function normalize(agent, usage, cachedInInput = agent === "codex") {
  const cachedInput = n(usage.cached_input);
  const cacheRead = Math.max(n(usage.cache_read), cachedInput);
  const input = n(usage.input);
  return { input: Math.max(0, input - (cachedInInput ? cacheRead : cachedInput)), output: n(usage.output), cache_write: n(usage.cache_creation), cache_read: cacheRead };
}

const countedOf = (u) => u.input + u.output + u.cache_write;

// priceOf: {usd} for a priced record, {usd: null, reason} otherwise. Electricity is priced once per day.
export function priceOf(agent, model, u, table = PRICE_TABLE, day) {
  if (agent === "ollama") return { usd: null, reason: "daily electricity" };
  const entry = table.models?.[model];
  const price = entry?.until && day > entry.until ? entry.then : entry;
  if (!price) return { usd: null, reason: "price unknown" };
  const used = RATES.filter((rate) => u[rate] > 0);
  const rateOf = (rate) => rate === "cache_write" && price.cache_write === null ? price.input : price[rate];
  if (used.some((rate) => !Number.isFinite(rateOf(rate)))) return { usd: null, reason: "price unknown" };
  return { usd: used.reduce((sum, rate) => sum + (u[rate] * rateOf(rate)) / 1e6, 0) };
}

// activeMinutes sums gaps of at most 15 minutes between valid local events, rounded to minutes.
// One event establishes an active day with no measured busy interval. No events means no idle charge.
function localEnergy(times, rates) {
  const minutes = activeMinutes(times);
  if (minutes === null || !rates) return null;
  const busy = Math.min(24, minutes / 60);
  const idle = 24 - busy;
  const busy_kwh = busy * rates.watts_busy / 1000;
  const idle_kwh = idle * rates.watts_idle / 1000;
  const kwh = busy_kwh + idle_kwh;
  const eur = kwh * rates.price_per_kwh_eur;
  return { busy, idle, busy_kwh, idle_kwh, kwh, eur, usd: eur * rates.eur_usd };
}

// buildCost: `days` is the series calendar. `logRows` come from the ai-log archive (day, agent, model, issue and token
// sums), `sourceRows` from the token sources (day, agent, model, worktree), `activity` maps day to local-agent event
// times. For agy (Gemini), the conversation source wins on days where it has data and overlapping generations are
// excluded; ai-log only fills days without conversation-source data. Returns arrays aligned with `days` plus the issue
// detail for the full calendar and the legacy ISSUE_DAYS summary.
export function buildCost({ days, logRows, sourceRows, activity = new Map(), codexFromSources, agyCoveredGenerations = null, table = PRICE_TABLE }) {
  const index = new Map(days.map((day, i) => [day, i]));
  const perDay = days.map((day) => ({
    day,
    local_sources: { gpu: 0, ollama: 0 },
    usd: Object.fromEntries(AGENTS.map((a) => [a, 0])),
    unpriced: Object.fromEntries(AGENTS.map((a) => [a, 0])),
    unpriced_tokens: Object.fromEntries(AGENTS.map((a) => [a, 0])),
    hasUnpriced: Object.fromEntries(AGENTS.map((a) => [a, false])),
    hasPriced: Object.fromEntries(AGENTS.map((a) => [a, false])),
    priced: Object.fromEntries(AGENTS.map((a) => [a, 0])),
    energy: localEnergy(activity.get(day) ?? [], table.local_energy),
    unknown_models: new Map(),
  }));
  const since = days.slice(-ISSUE_DAYS)[0];
  const issueDays = new Map();
  const issues = new Map();
  const unassigned = { tokens: 0, usd: 0, unpriced: 0, price_unknown: false };
  const records = [];
  const agySourceDays = agyCoveredDays(sourceRows);
  const normalizedSources = [];
  for (const r of sourceRows) {
    if (!AGENTS.includes(r.agent) || (r.agent === "codex" && !codexFromSources)) continue;
    const u = normalize(r.agent, r, r.agent === "codex");
    if (countedOf(u) + u.cache_read === 0) continue;
    normalizedSources.push({ day: r.day, agent: r.agent, model: r.model, issue: issueOfWorkTree(r.worktree), u });
  }
  for (const r of logRows) {
    if (r.agent === "codex" && codexFromSources) continue;
    if (!AGENTS.includes(r.agent)) continue;
    if (r.agent === "agy") {
      if (agySourceDays.has(r.day)) continue;
      if (agyCoveredGenerations?.size > 0 && agyGenerationKeys(r).some((k) => agyCoveredGenerations.has(k))) continue;
    }
    const slot = perDay[index.get(r.day)];
    if (r.agent === "ollama" && slot) {
      // Subtotals of the recorded family. Even a total-only event retains its provenance.
      slot.local_sources.gpu += n(r.gpu_tokens);
      slot.local_sources.ollama += n(r.ollama_tokens);
    }
    const u = normalize(r.agent, r, r.agent === "codex");
    if (countedOf(u) + u.cache_read === 0) continue;
    records.push({ day: r.day, agent: r.agent, model: r.model, issue: Number.isInteger(r.issue) ? r.issue : null, u });
  }
  records.push(...normalizedSources);
  for (const r of records) {
    // Issue totals include only provider charges. Activity timestamps have no issue attribution.
    const price = r.agent === "ollama" ? { usd: 0 } : priceOf(r.agent, r.model, r.u, table, r.day);
    const totalTokens = countedOf(r.u) + r.u.cache_read;
    const slot = perDay[index.get(r.day)];
    if (slot) {
      if (price.usd === null) {
        const models = slot.unknown_models.get(r.agent) ?? new Set();
        models.add(r.model || "unspecified model");
        slot.unknown_models.set(r.agent, models);
        slot.unpriced[r.agent] += countedOf(r.u);
        slot.unpriced_tokens[r.agent] += totalTokens;
        slot.hasUnpriced[r.agent] = true;
      } else {
        slot.usd[r.agent] += price.usd;
        slot.priced[r.agent] += countedOf(r.u);
        if (totalTokens > 0) slot.hasPriced[r.agent] = true;
      }
    }
    if (!slot) continue;
    const key = `${r.day}:${r.agent}:${r.issue}`;
    const detail = issueDays.get(key) ?? { day: r.day, agent: r.agent, issue: r.issue, tokens: 0, usd: 0, price_unknown: false };
    detail.tokens += countedOf(r.u);
    if (price.usd === null) detail.price_unknown = true;
    else detail.usd += price.usd;
    issueDays.set(key, detail);

    if (r.day < since) continue;
    const bucket = r.issue === null ? unassigned : issues.get(r.issue) ?? { issue: r.issue, tokens: 0, usd: 0, unpriced: 0, price_unknown: false, agents: {} };
    bucket.tokens += countedOf(r.u);
    if (price.usd === null) { bucket.unpriced += countedOf(r.u); bucket.price_unknown = true; }
    else bucket.usd += price.usd;
    if (r.issue !== null) { bucket.agents[r.agent] = (bucket.agents[r.agent] ?? 0) + countedOf(r.u); issues.set(r.issue, bucket); }
  }
  // usd is null (unknown) for an agent-day that has unpriced tokens and no priced tokens at all;
  // a mixed day keeps price_unknown: true independently of fresh-token counts so views show a lower bound ("at least …").
  const log = perDay.map((slot) => ({
    day: slot.day,
    minutes: { ollama: Math.round((slot.energy?.busy ?? 0) * 60) },
    energy: slot.energy,
    unknown_models: Object.fromEntries([...slot.unknown_models].map(([agent, names]) => [agent, [...names]])),
    local_sources: slot.local_sources,
    usd: {
      ...Object.fromEntries(AGENTS.map((a) => [a, !slot.hasPriced[a] && slot.hasUnpriced[a] ? null : slot.usd[a]])),
      ollama: slot.energy?.usd ?? 0,
    },
    unpriced: slot.unpriced,
    unpriced_tokens: slot.unpriced_tokens,
    price_unknown: slot.hasUnpriced,
  }));
  const rows = [...issues.values()].sort((a, b) => b.tokens - a.tokens || a.issue - b.issue).slice(0, TOP_ISSUES);
  return { estimated: true, prices: { version: table.version, currency: table.currency, unit: table.unit, note: table.note },
    log, issue_days: [...issueDays.values()], issues: { since, until: days.at(-1), rows, unassigned, total: issues.size } };
}

// Chart keys are already Berlin dates. UTC arithmetic advances calendar days across DST.
// Thursday determines the ISO week year.
function isoWeek(day) {
  const date = new Date(day + "T00:00:00Z");
  date.setUTCDate(date.getUTCDate() + 4 - (date.getUTCDay() || 7));
  const year = date.getUTCFullYear();
  const number = 1 + Math.floor((date.getTime() - Date.UTC(year, 0, 1)) / 604800000);
  const short = offset => new Date(date.getTime() + offset * 86400000).toISOString().slice(5, 10).split("-").reverse().join(".") + ".";
  return `${year}-W${String(number).padStart(2, "0")} · ${short(-3)}–${short(3)}`;
}

function emptyTotals(label) {
  return { label, tokens: {}, usd: {}, unknown: 0, unknownDays: {}, partial: { tokens: {}, usd: {} } };
}

// Entirely unobserved values stay null. Mixed buckets include only the measured part.
function addCell(row, metric, agent, value, partial) {
  const known = Number.isFinite(value);
  if (!known) row.unknown++;
  for (const key of [agent, "total"]) {
    if (known) row[metric][key] = (row[metric][key] ?? 0) + value;
    else row[metric][key] ??= null;
    if (!known || partial) row.partial[metric][key] = true;
  }
}

function summarize(days) {
  const weeks = new Map();
  const footer = emptyTotals("Total");
  for (const day of days) {
    const label = isoWeek(day.label);
    if (!weeks.has(label)) weeks.set(label, emptyTotals(label));
    for (const row of [weeks.get(label), footer]) {
      for (const agent of AGENTS) {
        if (day.unknownDays[agent]) row.unknownDays[agent] = (row.unknownDays[agent] ?? 0) + 1;
        for (const metric of ["tokens", "usd"]) {
          addCell(row, metric, agent, day[metric][agent], day.partial[metric][agent]);
        }
      }
    }
  }
  return { weeks: [...weeks.values()], footer };
}

// Clip before grouping so boundary weeks contain exactly the days in the selected charts.
export function tokenTotals(log, costs) {
  const days = log.map((day, i) => {
    const row = emptyTotals(day.day);
    const cost = costs[i];
    for (const agent of AGENTS) {
      const observed = day.coverageKnown ? Number.isFinite(day.tokens[agent])
        : !day.gap && (day.observed?.includes(agent) ?? Number.isFinite(day.tokens[agent]));
      const incomplete = (day.missingByAgent ? day.missingByAgent[agent] : day.missing) > 0;
      const usd = cost.usd[agent];
      addCell(row, "tokens", agent, observed ? day.tokens[agent] : null, incomplete);
      // Electricity can be measured independently of token observations.
      addCell(row, "usd", agent, observed || usd > 0 ? usd : null, cost.price_unknown[agent] || incomplete);
      if (!observed || row.usd[agent] === null) row.unknownDays[agent] = 1;
    }
    return row;
  }).reverse();
  const periods = { all: summarize(days) };
  for (const limit of [14, 30, 90]) {
    if (limit < days.length) periods[limit] = summarize(days.slice(0, limit));
  }
  const project = days.length ? { ...periods.all.footer, label: `${days.at(-1).label} – ${days[0].label}` } : null;
  return { days, periods, project };
}
