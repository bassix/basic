// Charts read day×agent rollups; archive size never turns into raw events in an HTTP response.
import { dayOf, giteaSeries } from "./metrics/series.mjs";
import { agyCoveredDays } from "./token-sources.mjs";

const addCached = (target, agent, value) => {
  if (agent === "ollama" || !Number.isFinite(value)) return;
  target[agent] = (target[agent] ?? 0) + value;
};

// `sources` (optional Map day -> {agent: counted | {counted, cached}}) holds usage read at its source (#948, #2298).
// When Codex session files were imported (`codexFromSources`), Codex tokens and cached input come only from there and
// ai-log entries of Codex are ignored so a run is never counted twice; without them the ai-log numbers are kept
// (with cached null), so every view agrees. Subagent transcripts add to Claude.
// For agy (Gemini): the conversation source wins on days where it has data (and overlapping generations are excluded
// via `agyCoveredGenerations`); ai-log only fills days for which there is no conversation source. When agy is not
// connected, days without agy records keep `tokens.agy = null` instead of zero.
export function historyDailySeries(
  history,
  gitea,
  now = new Date(),
  sources = null,
  codexFromSources = sources !== null,
  { projectStart = null, agySource = null, agyCoveredGenerations = null, diagnostics = null, scanDays = null } = {},
) {
  const report = { ...history.report() };
  const rows = history.dailyRows(agyCoveredGenerations);
  const byDay = new Map();
  for (const row of rows) {
    if (!byDay.has(row.day)) byDay.set(row.day, []);
    byDay.get(row.day).push(row);
  }
  const sourceDays = sources ? [...sources.keys()] : [];
  const agySourceDays = agyCoveredDays(sources);
  const hasImportedAgy = agySourceDays.size > 0;
  const agyState = agySource ?? {
    connected: false,
    has_imported: hasImportedAgy,
    state: "not connected",
    status: hasImportedAgy ? "not connected now" : "not connected",
  };
  const last = [dayOf(now.toISOString()), report.last_day, ...sourceDays].filter(Boolean).sort().at(-1);
  const first = projectStart ?? [report.first_day, ...sourceDays].filter(Boolean).sort()[0] ?? last;
  if (projectStart) {
    // Count archive answers only where session data has not replaced them.
    report.before_project_start = rows.reduce((count, row) => {
      if (row.day >= first || (row.agent === "codex" && codexFromSources)
          || (row.agent === "agy" && agySourceDays.has(row.day))) return count;
      return count + row.measured + row.missing;
    }, 0);
  }
  const days = [];
  const firstMs = Date.parse(`${first}T00:00:00Z`), lastMs = Date.parse(`${last}T00:00:00Z`);
  // Fixed ceiling prevents a corrupt ancient header allocating an arbitrary calendar in the server/browser.
  if ((lastMs - firstMs) / 86400000 > 36600) throw new RangeError("Historical calendar exceeds the supported range");
  for (let ms = firstMs; ms <= lastMs; ms += 86400000) days.push(new Date(ms).toISOString().slice(0, 10));
  // Session imports can start later than the journal. Never extrapolate back before
  // the first retained source day, or forward beyond the last readable scan.
  const starts = {};
  for (const [day, usage] of sources ?? []) {
    for (const agent of Object.keys(usage)) {
      if (!starts[agent] || day < starts[agent]) starts[agent] = day;
    }
  }
  function covered(agent, day) {
    if (agent === "ollama" || agent === "claude") {
      if (!scanDays.archive || day < (report.first_day ?? scanDays.archive) || day > scanDays.archive) return false;
      return agent !== "claude" || !Object.hasOwn(scanDays, agent) || Boolean(scanDays.claude && day <= scanDays.claude);
    }
    const until = scanDays[agent];
    return until && day >= (starts[agent] ?? until) && day <= until;
  }
  const log = days.map((day) => {
    const records = byDay.get(day) ?? (sources?.has(day) ? [] : null);
    if (!records && !scanDays) return { day, prompts: null, tokens: { claude: null, codex: null, agy: null, ollama: null }, cached: { claude: null, codex: null, agy: null, ollama: null }, missing: 0, gap: true };
    const tokens = { claude: 0, codex: 0, agy: agyState.connected ? 0 : null, ollama: 0 };
    const cached = { claude: null, codex: null, agy: null, ollama: null };
    const hasAgySource = agySourceDays.has(day);
    const missingByAgent = {};
    const observed = new Set();
    let missing = 0;
    for (const record of records ?? []) {
      if (record.agent === "codex" && codexFromSources) continue;
      if (record.agent === "agy" && hasAgySource) continue;
      if (record.agent in tokens) {
        if (Number.isFinite(record.counted)) observed.add(record.agent);
        tokens[record.agent] = record.counted;
        if (record.agent === "claude" || record.agent === "agy") addCached(cached, record.agent, record.cache_read);
      }
      missing += record.missing;
      if (record.missing) missingByAgent[record.agent] = record.missing;
    }
    for (const [agent, entry] of Object.entries(sources?.get(day) ?? {})) {
      if (!(agent in tokens)) continue;
      const counted = typeof entry === "object" && entry !== null ? entry.counted : entry;
      const cacheRead = typeof entry === "object" && entry !== null ? entry.cached : null;
      if (Number.isFinite(counted)) {
        observed.add(agent);
        tokens[agent] = agent === "agy" ? counted : (tokens[agent] ?? 0) + counted;
      }
      addCached(cached, agent, cacheRead);
    }
    if (scanDays) {
      for (const agent of Object.keys(tokens)) {
        if (observed.has(agent)) continue;
        tokens[agent] = !missingByAgent[agent] && covered(agent, day) ? 0 : null;
      }
      // Archive coverage alone cannot certify an idle day without a readable Claude scan.
      const idle = !records && Boolean(scanDays.claude) && agySource?.connected !== false
        && Object.values(tokens).every(value => value === 0);
      return { day, prompts: records?.reduce((n, row) => n + row.client_prompts, 0) ?? (idle ? 0 : null),
        tokens, cached, observed: [...observed], missing, missingByAgent, gap: !records && !idle, idle, coverageKnown: true };
    }
    return { day, prompts: records.reduce((n, row) => n + row.client_prompts, 0), tokens, cached, observed: [...observed], missing, gap: false };
  });
  return {
    days,
    zone: "Europe/Berlin",
    log,
    gitea_days: days,
    gitea: gitea ? giteaSeries(gitea, days) : null,
    history: report,
    sources: { agy: agyState },
    ...(diagnostics ? { diagnostics } : {}),
  };
}
