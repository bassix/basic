// Usage and counting rules over log events (K-51 to K-54, K-60 to K-63); pure functions without I/O.
// Missing token fields are "unknown" (null), never 0; cache values do not count toward the budget (R-51-09).

export const ANSWER_EVENTS = new Set(["answer", "review", "subagent-answer", "final"]);
const PROMPT_EVENTS = new Set(["prompt", "subagent-prompt"]);
const CACHE_KEYS = ["cache_read", "cache_creation", "cached_input", "reasoning_output"];

// A local model in the Ollama form `name:tag` that runs in the Claude Code or Codex harness (workbench, issue #70),
// also `gpt-oss:20b`; a Claude id with a version suffix (`anthropic.claude-…:0`) stays with Claude.
const LOCAL_MODEL = /^(?!.*(claude|anthropic))[a-z0-9][\w.-]*:[\w.-]+$/i;

// agentOf maps a log sender to an agent; a local model counts as ollama, so local tokens never raise Claude or Codex
// usage.
export function agentOf(sender, model = null, recipient = null) {
  if (typeof sender !== "string") return "other";
  const harness = sender === "claude-code" || sender === "codex" || sender.startsWith("subagent");
  if (harness && typeof model === "string" && LOCAL_MODEL.test(model)) return "ollama";
  if (sender.startsWith("subagent-") && recipient === "codex") return "codex";
  if (sender === "claude-code" || sender.startsWith("subagent")) return "claude";
  if (sender === "codex") return "codex";
  if (sender === "agy") return "agy";
  if (sender === "ollama") return "ollama";
  if (sender === "adam") return "human";
  return "other";
}

const isNumber = (value) => typeof value === "number" && Number.isFinite(value);

// One rule for all agents (issue #46): uncached input + output + cache_creation, otherwise total, otherwise unknown.
// Claude logs `input` without the cache reads (Anthropic convention); Codex logs `input` including `cached_input`
// (OpenAI convention), so cached_input is subtracted there; otherwise the cache reads of Codex would count and those
// of Claude would not.
export function countedTokens(tokens) {
  if (!tokens || typeof tokens !== "object") return null;
  if (isNumber(tokens.input) || isNumber(tokens.output) || isNumber(tokens.cache_creation)) {
    const input = isNumber(tokens.input) ? Math.max(0, tokens.input - (isNumber(tokens.cached_input) ? tokens.cached_input : 0)) : 0;
    return input + (isNumber(tokens.output) ? tokens.output : 0) + (isNumber(tokens.cache_creation) ? tokens.cache_creation : 0);
  }
  return isNumber(tokens.total) ? tokens.total : null;
}

// ACTIVE_GAP_MS: two log entries of the same issue less than 15 minutes apart count as continuous work; a longer gap
// is a pause and does not count (agent time against the guideline of two hours per package).
export const ACTIVE_GAP_MS = 15 * 60 * 1000;

export function activeMinutes(times) {
  const sorted = times.map((t) => Date.parse(t)).filter(Number.isFinite).sort((a, b) => a - b);
  let total = 0;
  for (let i = 1; i < sorted.length; i++) {
    const gap = sorted[i] - sorted[i - 1];
    if (gap <= ACTIVE_GAP_MS) total += gap;
  }
  return sorted.length > 0 ? Math.round(total / 60000) : null;
}

function emptyAgent() {
  // Cache fields stay null until the first measurement; cache_counts says how many entries a partial sum comes from.
  return { tokens: null, entries_with_usage: 0, entries_without_usage: 0, cache_read: null, cache_creation: null, cached_input: null, reasoning_output: null, cache_counts: { cache_read: 0, cache_creation: 0, cached_input: 0, reasoning_output: 0 } };
}

function addUsage(agents, agent, event) {
  const slot = (agents[agent] ??= emptyAgent());
  const counted = countedTokens(event.tokens);
  if (counted !== null) {
    slot.tokens = (slot.tokens ?? 0) + counted;
    slot.entries_with_usage++;
  } else if (ANSWER_EVENTS.has(event.event)) {
    slot.entries_without_usage++;
  }
  if (event.tokens) {
    for (const key of CACHE_KEYS) {
      if (isNumber(event.tokens[key])) {
        slot[key] = (slot[key] ?? 0) + event.tokens[key];
        slot.cache_counts[key]++;
      }
    }
  }
}

// issueOfPull: the issue a PR works on, by precedence: the first issue it closes, the first it references, the number in
// its branch name (`feature/<n>-…`); null otherwise.
export function issueOfPull(pull) {
  if (pull.closes?.length > 0) return pull.closes[0];
  if (pull.refs?.length > 0) return pull.refs[0];
  const branch = /^[a-z]+\/(\d+)-/.exec(pull.head_ref ?? "");
  return branch ? Number(branch[1]) : null;
}

// attributeIssues fills the issue of entries without one from their PR (review runs carry `pr`). `issue_via` says
// where the assignment comes from: the logging session ("branch"), the PR ("pr"), or nothing (null).
export function attributeIssues(events, pulls = []) {
  const issueOf = new Map(pulls.map((p) => [p.number, issueOfPull(p)]).filter(([, issue]) => issue !== null));
  return events.map((event) => {
    if (Number.isInteger(event.issue)) return { ...event, issue_via: "branch" };
    const viaPr = Number.isInteger(event.pr) ? issueOf.get(event.pr) : undefined;
    return viaPr ? { ...event, issue: viaPr, issue_via: "pr" } : { ...event, issue_via: null };
  });
}

export function aggregateUsage(events) {
  const byIssue = {};
  const totals = { agents: {}, prompts: 0, client_prompts: 0, delegations: 0, sessions: 0 };
  const allSessions = new Set();
  const sessionsOf = new Map();
  const threadsOf = new Map();
  const timesOf = new Map();

  for (const event of events) {
    const key = Number.isInteger(event.issue) ? String(event.issue) : "none";
    const issue = (byIssue[key] ??= { agents: {}, prompts: {}, client_prompts: 0, delegations: 0, sessions: 0, review_threads: 0, active_minutes: null, first_at: null, last_at: null });
    const agent = agentOf(event.sender, event.model, event.recipient);

    // Only agents have usage; human entries are left out
    if (agent !== "human") {
      addUsage(issue.agents, agent, event);
      addUsage(totals.agents, agent, event);
    }
    if (PROMPT_EVENTS.has(event.event)) {
      issue.prompts[event.sender] = (issue.prompts[event.sender] ?? 0) + 1;
      totals.prompts++;
      // A prompt of the human is a client prompt; a prompt of an agent to another agent is a delegation.
      const field = agent === "human" ? "client_prompts" : "delegations";
      issue[field]++;
      totals[field]++;
    }
    if (event.time) {
      if (!timesOf.has(key)) timesOf.set(key, []);
      timesOf.get(key).push(event.time);
    }
    if (event.session) {
      allSessions.add(event.session);
      if (!sessionsOf.has(key)) sessionsOf.set(key, new Set());
      sessionsOf.get(key).add(event.session);
    }
    if (event.sender === "codex" && event.role === "review-pr" && event.thread) {
      if (!threadsOf.has(key)) threadsOf.set(key, new Set());
      threadsOf.get(key).add(event.thread);
    }
  }

  for (const [key, issue] of Object.entries(byIssue)) {
    issue.sessions = sessionsOf.get(key)?.size ?? 0;
    issue.review_threads = threadsOf.get(key)?.size ?? 0;
    const times = (timesOf.get(key) ?? []).slice().sort();
    issue.active_minutes = activeMinutes(times);
    issue.first_at = times[0] ?? null;
    issue.last_at = times.at(-1) ?? null;
  }
  totals.sessions = allSessions.size;
  return { by_issue: byIssue, totals };
}
