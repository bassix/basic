// Reader for Gitea (plan/50-control-room/52-gitea.md, catalog Q-GITEA): issues, PRs, reviews, commit status, Actions
// runs, milestones, releases, tags and the branches main and develop, read-only with the dedicated token
// Fetch plan per cycle: at most 16 normal requests plus up to 24 backlog requests (non-open PR reviews, issue comments,
// and list continuation pages, paused after a failed or slow request), 4 concurrent, 4 s each, 16 s in total; the first
// page of each list refreshes every cycle. Open status/reviews also expire, and details stay in memory; backlog alone
// keeps the source fresh with catching_up counts, while faults still make it partial.
import { GiteaDays } from "./gitea-days.mjs";
import { sourceError } from "../errors.mjs";
import { createHash } from "node:crypto";
import { needsEstimateComments } from "../metrics/velocity.mjs";
import { bodyFacts, time, normalizeComment, normalizeFiles, normalizeIssue, normalizePull, normalizeReview, normalizeRun, normalizeStatus } from "../metrics/gitea.mjs";

export const FETCH_LIMITS = {
  requests: 16, concurrency: 4, requestMs: 4000, totalMs: 16000, bytes: 2 * 1024 * 1024, listBytes: 8 * 1024 * 1024, page: 50, historyBytes: 16 * 1024 * 1024,
  backlogRequests: 24, backlogSlowMs: 2000, backlogPauseCycles: 5,
};

// Only the detailed run list stops at the window (#1207). Daily counts continue independently.
export const RUNS_WINDOW_DAYS = 15;
const RUN_FIELDS = ["id", "display_title", "name", "path", "event", "status", "conclusion", "head_sha", "head_branch", "started_at", "run_started_at", "created_at", "completed_at"];
const ISSUE_FIELDS = ["number", "title", "state", "state_reason", "created_at", "updated_at", "closed_at", "comments"];

// Keep only the fields normalizeIssue and the adapter read, replacing body with its extracted facts.
export function compactIssue(issue) {
  const kept = Object.fromEntries(ISSUE_FIELDS.filter((f) => issue[f] !== undefined).map((f) => [f, issue[f]]));
  if (Array.isArray(issue.labels)) kept.labels = issue.labels.filter((label) => typeof label?.name === "string" && label.name !== "").map((label) => ({ name: label.name }));
  if (issue.milestone) kept.milestone = { id: issue.milestone.id, title: issue.milestone.title };
  if (issue.user) kept.user = { login: issue.user.login };
  kept.facts = bodyFacts(issue);
  return kept;
}

// Leave out embedded repository metadata and body so the shared list cache stays within historyBytes.
export function compactPull({ body, head, base, user, merged_by, ...pull }) {
  return {
    ...pull,
    facts: bodyFacts({ body }),
    head: { sha: head?.sha, ref: head?.ref },
    base: { ref: base?.ref },
    user: { login: user?.login },
    merged_by: { login: merged_by?.login },
  };
}
// A run without a usable start (cancelled before it started: epoch zero) falls back to created_at; no usable time never ends a sweep.
const runTime = (run) => Date.parse(time(run.started_at) ?? time(run.run_started_at) ?? time(run.created_at) ?? "");

const HTTP_CODES = { 401: "PERMISSION", 403: "PERMISSION", 404: "NOT_FOUND", 429: "RATE_LIMIT" };
const DETAIL_FAILURE_BACKOFF_MS = 15 * 60 * 1000;
// Successful status observations are shared by SHA; failed attempts belong to each PR revision.
const statusFailureKey = (number, sha) => `failed:${number}:${sha}`;

// Failures belong to a PR revision. Closed PRs wait for a change; open PRs may recover without one.
function detailDue(cached, pull, now, maxAge = Infinity) {
  if (!cached || cached.updated_at !== pull.updated_at) return true;
  if (cached.failure) return pull.state === "open" && now - cached.observed_at >= DETAIL_FAILURE_BACKOFF_MS;
  return now - (cached.observed_at ?? 0) >= maxAge;
}

function formatByteLimit(bytes) {
  const mib = 1024 * 1024;
  if (bytes >= mib && bytes % mib === 0) return `${bytes / mib} MiB`;
  if (bytes >= mib) return `${Number((bytes / mib).toFixed(2))} MiB`;
  if (bytes >= 1024 && bytes % 1024 === 0) return `${bytes / 1024} KiB`;
  return `${bytes} B`;
}

// readBounded reads the body up to `limit` bytes; larger responses are discarded (R-52-02).
async function readBounded(response, limit) {
  const reader = response.body?.getReader();
  if (!reader) return "";
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      await reader.cancel().catch(() => {});
      throw sourceError("TOO_LARGE", `Gitea response above ${formatByteLimit(limit)} discarded`);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

// createClient binds base address, repository and token. The token goes only into the Authorization header; redirects
// are refused so it never reaches another host. Error texts name the endpoint without query and never the token.
export function createClient({ url, owner, repo, token, fetchImpl = fetch, limits = FETCH_LIMITS }) {
  const base = `${url}/api/v1`;
  const repoPath = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  return async function get(path, signal, { repoScoped = true, pagination, maxBytes = limits.bytes } = {}) {
    const target = `${base}${repoScoped ? repoPath : ""}${path}`;
    const label = path.split("?")[0];
    const timeout = AbortSignal.timeout(limits.requestMs);
    let response;
    try {
      response = await fetchImpl(target, { headers: { Authorization: `token ${token}`, Accept: "application/json" }, redirect: "error", signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
    } catch {
      if (timeout.aborted || signal?.aborted) throw sourceError("TIMEOUT", `Gitea ${label}: time limit 4 s exceeded`);
      throw sourceError("NETWORK", `Gitea ${label}: not reachable`);
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      const code = HTTP_CODES[response.status] ?? (response.status >= 500 ? "SERVER" : "HTTP");
      const retry = Number.parseInt(response.headers.get("retry-after") ?? "", 10);
      throw Object.assign(sourceError(code, `Gitea ${label}: HTTP ${response.status}`), { status: response.status, retryAfterS: Number.isFinite(retry) ? retry : null });
    }
    let text;
    try {
      text = await readBounded(response, maxBytes);
    } catch (error) {
      if (error.code === "TOO_LARGE") throw error;
      throw sourceError("TIMEOUT", `Gitea ${label}: time limit 4 s exceeded`);
    }
    try {
      const answer = JSON.parse(text);
      if (pagination) {
        const items = Array.isArray(answer) ? answer : answer?.workflow_runs;
        const link = response.headers.get("link");
        const total = response.headers.get("x-total-count") ?? answer?.total_count;
        pagination.total = total != null && Number.isSafeInteger(Number(total)) && Number(total) >= 0 ? Number(total) : null;
        pagination.bytes = Buffer.byteLength(text);
        pagination.more = link ? /rel="?next\b/.test(link) : pagination.total !== null ? pagination.offset + (items?.length ?? 0) < pagination.total : (items?.length ?? 0) >= limits.page;
      }
      return answer;
    } catch {
      throw sourceError("FORMAT", `Gitea ${label}: invalid JSON`);
    }
  };
}

// drain runs queued jobs with bounded concurrency until the queue is empty or the deadline has passed. Jobs may
// enqueue follow-up jobs; whatever is still queued at the deadline stays pending.
function drain(queue, concurrency, deadline) {
  return new Promise((resolve) => {
    let active = 0;
    const pump = () => {
      while (active < concurrency && queue.length > 0 && !deadline.aborted) {
        const job = queue.shift();
        active += 1;
        // A job never rejects the pump: a malformed answer must not end the process (unhandled rejection).
        Promise.resolve()
          .then(job)
          .catch(() => {})
          .finally(() => {
            active -= 1;
            pump();
          });
      }
      if (active === 0) resolve();
    };
    deadline.addEventListener("abort", () => active === 0 && resolve(), { once: true });
    pump();
  });
}

// list keeps only objects: a null or scalar element in a Gitea answer is dropped, not dereferenced.
const list = (value) => (Array.isArray(value) ? value.filter((item) => item && typeof item === "object") : []);

// seedCache fills the detail memory from the state stored before a restart, so reviews, comments and status stay
// known instead of starting over (they are fetched again only for objects that changed since).
function seedCache(cache, previous, commentPolicy) {
  if (!previous || cache.seeded) return;
  cache.seeded = true;
  for (const pull of Array.isArray(previous.pulls) ? previous.pulls : []) {
    if (Array.isArray(pull.reviews) && pull.reviews_current && pull.updated_at) cache.reviews.set(pull.number, { updated_at: pull.updated_at, reviews: pull.reviews, observed_at: pull.reviews_observed_at ?? 0 });
    if (pull.status && pull.head_sha && pull.updated_at) cache.status.set(pull.head_sha, { updated_at: pull.updated_at, status: pull.status, observed_at: pull.status_observed_at ?? 0 });
    // Only a size that fitted the PR when it was stored; an older one would look current after the restart.
    if (pull.size && pull.size_current && pull.updated_at) cache.files.set(pull.number, { updated_at: pull.updated_at, size: pull.size });
    for (const kind of ["reviews", "status", "files"]) {
      const failed = pull.detail_failures?.[kind];
      if (failed?.failure && failed.updated_at === pull.updated_at && Number.isFinite(failed.observed_at)) {
        cache[kind].set(kind === "status" ? statusFailureKey(pull.number, pull.head_sha) : pull.number, failed);
      }
    }
  }
  for (const issue of Array.isArray(previous.issues) ? previous.issues : []) {
    if (previous.comment_policy === commentPolicy && Array.isArray(issue.comments) && issue.comments_current && issue.updated_at) cache.comments.set(issue.number, { updated_at: issue.updated_at, comments: issue.comments });
  }
}

// Combined status counts only the current page. Match gitea_commit_status, including its
// positive end marker and full restart when a changed context crosses a page boundary.
function statusRows(scan, answer) {
  const rows = answer?.statuses;
  if (rows === null && answer.sha === scan.sha && answer.state === "pending" && answer.total_count === 0) {
    return null;
  }
  if (!Array.isArray(rows) || !rows.length || rows.length > 50) throw sourceError("FORMAT", "Gitea: invalid commit status page");
  const latest = new Map();
  for (const row of rows) {
    const context = row?.context;
    const id = row?.id || 0;
    const status = row?.status == null || row.status === false ? row?.state : row.status;
    if (typeof context !== "string" || context.length > 256 || typeof status !== "string" || status.length > 64 || !Number.isSafeInteger(id)) {
      throw sourceError("FORMAT", "Gitea: invalid commit status");
    }
    if (!latest.has(context) || id >= latest.get(context).id) latest.set(context, { id, context, status });
  }
  return latest;
}

function statusPage(scan, answer) {
  const latest = statusRows(scan, answer);
  if (scan.verify) {
    if (latest?.size === scan.first.size && [...latest].every(([name, row]) => {
      const first = scan.first.get(name);
      return first?.id === row.id && first.status === row.status;
    })) return { statuses: [...scan.rows.values()] };
  } else if (!latest) {
    if (!scan.rows.size) return { statuses: [] };
    // A new failure can fit on a short page without pushing a duplicate into the next page.
    scan.verify = true;
    scan.page = 1;
    return null;
  }
  if (scan.verify || [...latest.keys()].some(name => scan.rows.has(name))) {
    if (++scan.attempt > 3) throw sourceError("FORMAT", "Gitea: commit status changed in three readings");
    scan.rows.clear();
    scan.verify = false;
    scan.page = 1;
    return null;
  }
  if (scan.page === 1) scan.first = latest;
  for (const [name, row] of latest) scan.rows.set(name, row);
  if (++scan.page > 20) throw sourceError("TOO_LARGE", "Gitea: commit status exceeds 20 pages");
  return null;
}

// dueDetails lists the detail fetches that are due, per kind, as { key, path, apply(answer) }: status of open PR heads
// (with expiring observations), reviews of open or changed PRs and file sizes of changed PRs (the PR list
// has no line counters), comments of changed decision and release issues. `apply` stores the answer in the cache.
export function dueDetails({ pulls, issues, cache, page, approvers, relays = new Set(), now = Date.now() }) {
  const due = { status: [], reviews: [], comments: [], files: [] };
  const fail = (kind, key, pull) => (error) => cache[kind].set(key, {
    updated_at: pull.updated_at, observed_at: now, failure: { code: error.code, message: error.message },
  });
  for (const pull of pulls.filter((p) => p.state === "open" && p.head?.sha).sort((a, b) => (cache.status.get(a.head.sha)?.observed_at ?? 0) - (cache.status.get(b.head.sha)?.observed_at ?? 0))) {
    const sha = pull.head.sha;
    const failureKey = statusFailureKey(pull.number, sha);
    const cached = cache.status.get(failureKey) ?? cache.status.get(sha);
    if (!detailDue(cached, pull, now, 30000) && cached?.status?.state !== "running") continue;
    due.status.push({ kind: "status", sha, number: pull.number, open: true, key: `status:${pull.number}`, path: `/commits/${encodeURIComponent(sha)}/status`, fail: fail("status", failureKey, pull), apply: (answer) => {
      if (!Array.isArray(answer?.statuses)) throw sourceError("FORMAT", `Gitea /commits/${sha}/status: status contexts are not a list`);
      cache.status.set(sha, { updated_at: pull.updated_at, status: normalizeStatus(answer), observed_at: now });
      cache.status.delete(failureKey);
    } });
  }
  // Open PRs stay ahead of closed backlog so live review refreshes never starve; ties go newest first.
  const reviewPulls = pulls
    .filter((p) => detailDue(cache.reviews.get(p.number), p, now, p.state === "open" ? 60000 : Infinity))
    .sort((a, b) => Number(b.state === "open") - Number(a.state === "open")
      || (cache.reviews.get(a.number)?.observed_at ?? 0) - (cache.reviews.get(b.number)?.observed_at ?? 0)
      || b.number - a.number);
  for (const pull of reviewPulls) {
    const pagination = { offset: 0 };
    due.reviews.push({ kind: "reviews", number: pull.number, open: pull.state === "open", key: `reviews:${pull.number}`, path: `/pulls/${pull.number}/reviews?limit=${page}`, pagination, fail: fail("reviews", pull.number, pull), apply: (answer) => {
      if (!Array.isArray(answer)) throw sourceError("FORMAT", `Gitea /pulls/${pull.number}/reviews: answer is not a list`);
      cache.reviews.set(pull.number, { updated_at: pull.updated_at, reviews: list(answer).map(normalizeReview), observed_at: now, complete: !pagination.more });
    } });
  }
  for (const pull of pulls.filter((p) => detailDue(cache.files.get(p.number), p, now))) {
    const pagination = { offset: 0 };
    due.files.push({ kind: "files", number: pull.number, key: `files:${pull.number}`, path: `/pulls/${pull.number}/files?limit=${page}`, pagination, fail: fail("files", pull.number, pull), apply: (answer) => {
        const size = normalizeFiles(answer, page);
        if (!size) throw sourceError("FORMAT", `Gitea /pulls/${pull.number}/files: answer is not a list`);
        if (pagination.more) size.complete = false;
        cache.files.set(pull.number, { updated_at: pull.updated_at, size });
      } });
  }
  for (const raw of issues) {
    const issue = normalizeIssue(raw);
    const cached = cache.comments.get(issue.number);
    if ((issue.kind !== "decision" && issue.kind !== "release" && !needsEstimateComments(issue, now)) || (cached?.updated_at === raw.updated_at && !cached.next && (raw.comments == null || cached.comments.length >= raw.comments))) continue;
    const current = cached?.updated_at === raw.updated_at ? cached : { comments: [], pages: [] };
    const next = current.next ?? 1;
    const pagination = { offset: (next - 1) * (current.pageSize ?? page) };
    due.comments.push({ kind: "comments", number: issue.number, priority: ["decision", "release"].includes(issue.kind) ? 0 : 1, key: `comments:${issue.number}`, path: `/issues/${issue.number}/comments?limit=${page}&page=${next}`, pagination, apply: (answer) => {
      if (!Array.isArray(answer)) throw sourceError("FORMAT", `Gitea /issues/${issue.number}/comments: answer is not a list`);
      const items = list(answer);
      const pages = [...new Set([...(current.pages ?? []), next])];
      const pageSize = current.pageSize ?? (items.length || page);
      const last = Math.min(100, pagination.total == null ? Math.max(current.last ?? 1, pagination.more ? next + 1 : next) : Math.ceil(pagination.total / pageSize));
      // Fetch the newest page early, then fill the gap; planning is often the latest release-issue comment.
      const pending = next === 1 && last > 1 ? last : Array.from({ length: last }, (_, i) => i + 1).find((n) => !pages.includes(n));
      cache.comments.set(issue.number, { updated_at: raw.updated_at, comments: [...new Map([...current.comments, ...items.map((c) => normalizeComment(c, approvers, relays))].map((c) => [c.id, c])).values()].slice(-5000), pages, pageSize, last, next: pending ?? null, limited: pagination.total > pageSize * 100 || (pagination.more && next === 100) });
    } });
  }
  due.comments.sort((a, b) => a.priority - b.priority || b.number - a.number);
  return due;
}

// scheduleDetails orders the due details into the `left` requests of the budget: status of open heads first while two
// slots stay for reviews and one for comments, then status, reviews and comments in turn so none starves, file sizes
// only with what is left (they feed the guideline, not blockers or reviews). Returns the queue and what stays pending.
export function scheduleDetails(due, left) {
  const rest = Object.fromEntries(Object.entries(due).map(([kind, items]) => [kind, items.slice()]));
  const queued = [];
  const take = (items) => {
    queued.push(items.shift());
    left -= 1;
  };
  const reserve = Math.min(2, rest.reviews.length) + Math.min(1, rest.comments.length);
  while (left > reserve && rest.status.length > 0) take(rest.status);
  const shared = [rest.status, rest.reviews, rest.comments];
  while (left > 0 && shared.some((items) => items.length > 0)) {
    for (const items of shared) if (left > 0 && items.length > 0) take(items);
  }
  while (left > 0 && rest.files.length > 0) take(rest.files);
  return { queued, pending: Object.fromEntries(Object.entries(rest).map(([kind, items]) => [kind, items.length])), rest };
}

export function createGiteaAdapter({ gitea, approvers = [], decisionRelays = ["claude-bot"], fetchImpl = fetch, limits = FETCH_LIMITS, now = () => Date.now() }) {
  // Memory of the details between cycles: reviews per PR and comments per issue with the `updated_at` they belong to.
  const cache = { reviews: new Map(), comments: new Map(), status: new Map(), files: new Map() };
  const sweeps = new Map();
  const scans = new Map();
  const history = Object.fromEntries(["pulls", "issues", "runs"].map(key => [key, new GiteaDays(key)]));
  let sweepTurn = 0;
  let runsSettled = false; // the runs window was covered once since boot: the warm-up budget is no longer needed
  let backlogPause = 0; // pauses extra backlog requests after a cycle with a failed or slow request
  let lastCycleTroubled = false;
  let lastCycleIncomplete = false;
  const backlogBudget = Math.max(0, limits.backlogRequests ?? FETCH_LIMITS.backlogRequests);
  const backlogSlowMs = limits.backlogSlowMs ?? FETCH_LIMITS.backlogSlowMs;
  const backlogPauseCycles = Math.max(0, limits.backlogPauseCycles ?? FETCH_LIMITS.backlogPauseCycles);
  const settleBacklogPause = () => {
    if (lastCycleTroubled || lastCycleIncomplete) backlogPause = backlogPauseCycles;
    else if (backlogPause > 0) backlogPause -= 1;
    lastCycleTroubled = false;
    lastCycleIncomplete = true;
  };
  const approverSet = new Set(approvers);
  const relaySet = new Set(decisionRelays);
  // Cached flags cannot survive a changed parser or operator configuration: raw comment bodies are never stored.
  const commentPolicy = createHash("sha256").update(JSON.stringify(["2209-point-estimates-v1", [...approverSet].sort(), [...relaySet].sort()])).digest("hex");
  return {
    id: "gitea",
    async run({ signal, previous } = {}) {
      if (gitea.unavailableReason) return { unavailable: gitea.unavailableReason };
      settleBacklogPause();
      const saved = previous?.base_url === gitea.url && previous?.repository === `${gitea.owner}/${gitea.repo}` ? previous : null;
      seedCache(cache, saved, commentPolicy);
      const rawGet = createClient({ url: gitea.url, owner: gitea.owner, repo: gitea.repo, token: gitea.token, fetchImpl, limits });
      // Measure every request where it is made so slow or failing responses stop extra backlog work.
      const get = async (path, requestSignal, options) => {
        const started = now();
        try {
          const answer = await rawGet(path, requestSignal, options);
          if (now() - started > backlogSlowMs) lastCycleTroubled = true;
          return answer;
        } catch (error) {
          lastCycleTroubled = true;
          throw error;
        }
      };
      const deadline = AbortSignal.any([AbortSignal.timeout(limits.totalMs), ...(signal ? [signal] : [])]);
      const page = limits.page;
      const results = {};
      const errors = {};
      let requests = 0;
      const queue = [];
      const paged = ["releases", "tags", "milestones", "issues", "pulls", "runs"];
      const fetchInto = (key, path, options, nextPage = 1, daysOnly = false) => async () => {
        requests += 1;
        try {
          const sweep = sweeps.get(key);
          const offset = daysOnly ? history[key].offset : nextPage === 1 ? 0 : sweep.pages.slice(0, nextPage - 1).flat().length;
          const isPaged = paged.includes(key);
          const pagination = isPaged ? { offset } : null;
          const maxBytes = isPaged ? (limits.listBytes ?? FETCH_LIMITS.listBytes) : limits.bytes;
          const answer = await get(`${path}${nextPage > 1 ? `&page=${nextPage}` : ""}`, deadline, { ...options, pagination, maxBytes });
          if (pagination && !Array.isArray(key === "runs" ? answer?.workflow_runs : answer)) throw sourceError("FORMAT", `Gitea ${key}: answer is not a list`);
          if (pagination) {
            let items = list(key === "runs" ? answer?.workflow_runs : answer);
            if (items.length > 5000) throw sourceError("TOO_LARGE", `Gitea ${key}: history record limit 5000 exceeded`);
            history[key]?.observe(nextPage, items, pagination);
            if (daysOnly) return;
            // Do not fill the shared list cache with descriptions or embedded repository metadata.
            if (key === "pulls") items = items.map(compactPull);
            if (key === "issues") items = items.map(compactIssue);
            let windowReached = false;
            if (key === "runs") {
              const cutoff = now() - (limits.runsWindowDays ?? RUNS_WINDOW_DAYS) * 86400000;
              windowReached = items.some((run) => runTime(run) < cutoff);
              items = items.filter((run) => !(runTime(run) < cutoff)).map((run) => Object.fromEntries(RUN_FIELDS.filter((f) => run[f] !== undefined).map((f) => [f, run[f]])));
            }
            const state = { ...sweep, pages: [...(sweep?.pages ?? [])], records: new Map(sweep?.records ?? []), seen: new Set(sweep?.seen ?? []), complete: sweep?.complete ?? false };
            const identity = (item) => item.number ?? item.id ?? item.tag_name ?? item.name ?? item.title;
            if (nextPage === 1 && !sweep?.next) state.seen.clear();
            state.pages[nextPage - 1] = items.map(identity);
            const firstPage = new Set(state.pages[0]);
            for (const item of items) {
              const id = identity(item);
              state.seen.add(id);
              if (nextPage === 1 || !firstPage.has(id)) state.records.set(id, item);
            }
            if (!pagination.more || items.length === 0 || windowReached) {
              state.pages.length = nextPage;
              for (const id of state.records.keys()) if (!state.seen.has(id)) state.records.delete(id);
              state.next = null;
              state.complete = true;
            }
            else state.next = nextPage === 1 ? state.next ?? 2 : nextPage + 1;
            if (pagination.more && !windowReached && nextPage === 1 && (state.pages.length < 2 || pagination.total !== null && pagination.total !== sweep?.total)) state.complete = false;
            state.total = pagination.total;
            // Retain known records when new arrivals shift page boundaries; only a finished sweep removes absent IDs.
            const ordered = [...new Set([...state.pages.flat(), ...state.records.keys()])];
            if (key === "runs") for (const [id, run] of state.records) if (runTime(run) < now() - (limits.runsWindowDays ?? RUNS_WINDOW_DAYS) * 86400000) state.records.delete(id);
            if (state.records.size > 5000) state.complete = false;
            state.items = ordered.filter((id) => state.records.has(id)).slice(0, 5000).map((id) => state.records.get(id));
            state.records = new Map(state.items.map((item) => [identity(item), item]));
            state.seen = new Set([...state.seen].filter((id) => state.records.has(id)));
            if (key !== "runs" && pagination.total !== null && state.items.length !== pagination.total) state.complete = false;
            state.bytes = Buffer.byteLength(JSON.stringify(state.items));
            const otherBytes = [...sweeps.entries()].reduce((sum, [name, value]) => sum + (name === key ? 0 : value.bytes), 0);
            if (state.bytes + otherBytes > (limits.historyBytes ?? FETCH_LIMITS.historyBytes)) throw sourceError("TOO_LARGE", `Gitea ${key}: history cache byte limit exceeded`);
            sweeps.set(key, state);
            results[key] = key === "runs" ? { workflow_runs: state.items } : state.items;
          } else results[key] = answer;
        } catch (error) {
          errors[key] = error;
        }
      };
      const base = {
        issues: `/issues?state=all&type=issues&limit=${page}`,
        pulls: `/pulls?state=all&sort=recentupdate&limit=${page}`,
        milestones: `/milestones?state=all&limit=${page}`,
        branch_main: "/branches/main",
        branch_develop: "/branches/develop",
        runs: `/actions/runs?limit=${page}`,
        releases: `/releases?limit=${page}`,
        tags: `/tags?limit=${page}`,
      };
      for (const [key, path] of Object.entries(base)) queue.push(fetchInto(key, path));
      queue.push(fetchInto("version", "/version", { repoScoped: false }));

      await drain(queue, limits.concurrency, deadline);
      // Two rotating continuation slots keep list history moving without starving head evidence. While the runs window is
      // not covered yet (cold start, or after a restart without retained history) the free request budget goes to the
      // continuation pages, runs first, so the 15 days fill within a few cycles; two requests stay free for the details.
      const detailPage = key => {
        const sweep = sweeps.get(key);
        return sweep?.next <= 100 && sweep.items.length < 5000 ? sweep.next : null;
      };
      const historyPage = key => history[key]?.limited ? null : history[key]?.next;
      const warm = !runsSettled;
      // Once the detail window rolls back to page two, keep advancing the
      // independent day cursor alongside it in one of the rotating slots.
      let advancedHistory = false;
      const reserve = warm ? 2 : 0;
      for (let slot = 0; slot < (warm ? limits.requests : 2) && requests < limits.requests - reserve && !deadline.aborted; slot += 1) {
        const order = warm ? ["runs", ...paged.filter((k) => k !== "runs")] : paged.slice(sweepTurn).concat(paged.slice(0, sweepTurn));
        const key = order.find((k) => (detailPage(k) || (!warm && historyPage(k))) && !errors[k]);
        if (!key) break;
        sweepTurn = (paged.indexOf(key) + 1) % paged.length;
        const ahead = !warm && !advancedHistory && historyPage(key) > detailPage(key);
        const next = ahead ? null : detailPage(key);
        if (!next) advancedHistory = true;
        await fetchInto(key, base[key], undefined, next || historyPage(key), !next)();
      }
      if (sweeps.get("runs")?.complete || !detailPage("runs")) runsSettled = true;
      // Details use the remaining cycle budget; failed or pending details name their cause below.
      const cycleNow = now();
      const pending = { status: 0, reviews: 0, comments: 0, files: 0 };
      let scheduledRest = { status: [], reviews: [], comments: [], files: [] };
      const planDetails = async () => {
        if (deadline.aborted) return;
        const due = dueDetails({ pulls: list(results.pulls), issues: list(results.issues), cache, page, approvers: approverSet, relays: relaySet, now: cycleNow });
        const heads = new Map(due.status.map(detail => [detail.number, detail.sha]));
        for (const [number, scan] of scans) if (heads.get(number) !== scan.sha) scans.delete(number);
        const scheduled = scheduleDetails(due, Math.max(0, limits.requests - requests));
        scheduledRest = scheduled.rest;
        // Finish status pages before spending spare normal slots on file sizes.
        const first = scheduled.queued.filter(detail => detail.kind !== "files");
        let spare = limits.requests - requests - first.length;
        const job = detail => async function fetchDetail() {
          requests += 1;
          try {
            if (detail.kind !== "status") {
              detail.apply(await get(detail.path, deadline, { pagination: detail.pagination }));
              return;
            }
            const scan = scans.get(detail.number) ?? { sha: detail.sha, rows: new Map(), page: 1, attempt: 1 };
            const answer = await get(`${detail.path}?limit=50&page=${scan.page}`, deadline);
            const complete = statusPage(scan, answer);
            if (complete) {
              scans.delete(detail.number);
              detail.apply(complete);
            } else {
              scans.set(detail.number, scan);
              if (spare > 0) {
                spare -= 1;
                queue.push(fetchDetail);
              }
            }
          } catch (error) {
            if (detail.kind === "status") scans.delete(detail.number);
            detail.fail?.(error);
            errors[detail.key] = error;
          }
        };
        queue.push(...first.map(job));
        await drain(queue, limits.concurrency, deadline);
        queue.push(...scheduled.queued.filter(detail => detail.kind === "files").slice(0, spare).map(job));
      };
      await planDetails();
      await drain(queue, limits.concurrency, deadline);

      // After normal details finish, spend extra backlog slots on non-open PR reviews, issue comments and list pages.
      const hadProblem = () => lastCycleTroubled || Object.keys(errors).length > 0;
      const nextBacklogPage = (key) => {
        if (errors[key]) return null;
        const detail = detailPage(key);
        if (detail) return { page: detail, daysOnly: false };
        const hist = historyPage(key);
        if (hist) return { page: hist, daysOnly: true };
        return null;
      };
      if (backlogBudget > 0 && backlogPause === 0 && !deadline.aborted && !hadProblem()) {
        let backlogUsed = 0;
        const backlogQueue = [];
        const canStart = () => backlogUsed < backlogBudget && !deadline.aborted && !hadProblem();
        const makeListJob = (key) => async () => {
          if (!canStart()) {
            backlogQueue.length = 0;
            return;
          }
          const next = nextBacklogPage(key);
          if (!next) return;
          backlogUsed += 1;
          await fetchInto(key, base[key], undefined, next.page, next.daysOnly)();
          if (canStart() && nextBacklogPage(key)) {
            // Keep at most one continuation page per list in flight so page order stays intact.
            backlogQueue.unshift(makeListJob(key));
          }
        };
        for (const key of paged) {
          if (nextBacklogPage(key)) backlogQueue.push(makeListJob(key));
        }
        // Open PRs never take a backlog slot; drain closed PR reviews and issue comments newest first.
        const backlogDetails = [
          ...scheduledRest.reviews.filter((detail) => !detail.open),
          ...scheduledRest.comments,
        ].sort((a, b) => b.number - a.number);
        for (const detail of backlogDetails) {
          backlogQueue.push(async () => {
            if (!canStart()) {
              backlogQueue.length = 0;
              return;
            }
            backlogUsed += 1;
            requests += 1;
            try {
              detail.apply(await get(detail.path, deadline, { pagination: detail.pagination }));
            } catch (error) {
              detail.fail?.(error);
              errors[detail.key] = error;
            }
          });
        }
        if (backlogQueue.length > 0) await drain(backlogQueue, limits.concurrency, deadline);
        if (sweeps.get("runs")?.complete || !detailPage("runs")) runsSettled = true;
      }
      if (signal?.aborted) throw sourceError("TIMEOUT", "Gitea fetch aborted");

      // A failed first page keeps the last source, except pulls when stored pulls exist from an earlier cycle.
      if (!("issues" in results)) throw errors.issues ?? sourceError("TIMEOUT", "Gitea issues: not fetched within 16 s");
      if (!("pulls" in results) && !Array.isArray(saved?.pulls)) {
        throw errors.pulls ?? sourceError("TIMEOUT", "Gitea pulls: not fetched within 16 s");
      }

      const rawPulls = list(results.pulls);
      const rawIssues = list(results.issues);
      const rawPullByNumber = new Map(rawPulls.map((p) => [p.number, p]));
      const rawIssueByNumber = new Map(rawIssues.map((i) => [i.number, i]));
      const afterDue = dueDetails({ pulls: rawPulls, issues: rawIssues, cache, page, approvers: approverSet, relays: relaySet, now: cycleNow });
      // A running check stays due on every cycle; ignore open PRs whose status was already observed in this cycle.
      pending.status = afterDue.status.filter((detail) => {
        const pull = rawPullByNumber.get(detail.number);
        const cached = pull?.head?.sha ? cache.status.get(pull.head.sha) : null;
        return cached?.observed_at !== cycleNow;
      }).length;
      pending.reviews = afterDue.reviews.length;
      pending.comments = afterDue.comments.filter((detail) => !errors[detail.key] && !cache.comments.get(detail.number)?.limited).length;
      pending.files = afterDue.files.length;

      const faultNotes = [];
      const backlogNotes = [];
      const partsFailed = {};
      for (const [key, error] of Object.entries(errors)) {
        partsFailed[key] = { code: error.code, message: error.message };
        faultNotes.push(error.message);
      }
      for (const key of [...Object.keys(base), "version"]) {
        if (!(key in results) && !(key in errors)) {
          partsFailed[key] = { code: "TIMEOUT", message: `Gitea ${key}: not fetched within 16 s` };
          faultNotes.push(partsFailed[key].message);
        }
      }
      const limitReached = (key) => {
        const sweep = sweeps.get(key);
        if (!sweep || sweep.complete) return false;
        return sweep.next == null || sweep.next > 100 || sweep.items.length >= 5000;
      };
      const truncated = paged.filter((key) => sweeps.has(key) && !sweeps.get(key).complete);
      const runsRaw = list(results.runs?.workflow_runs);
      for (const key of truncated) {
        const note = `${key}: pagination incomplete (${sweeps.get(key).items.length} collected; next page ${sweeps.get(key).next}; limit 5000)${key === "runs" ? `; window of ${limits.runsWindowDays ?? RUNS_WINDOW_DAYS} days not fully covered` : ""}`;
        // Reached limits and failed pages are faults; ordinary remaining pages are backlog only.
        if (partsFailed[key] || limitReached(key)) faultNotes.push(note);
        else backlogNotes.push(note);
      }
      for (const [kind, count] of Object.entries(pending)) if (count > 0 && kind !== "files") backlogNotes.push(`${kind}: ${count} pending for the next cycle`);

      const retained = {};
      let restoredBytes = 0;
      // Stored rows are already normalized DTOs. Keep them out of the raw API sweep,
      // and retire absent identities only after this endpoint completed a successful sweep.
      const retain = (key, observed) => {
        const old = Array.isArray(saved?.[key]) ? saved[key] : null;
        const complete = !partsFailed[key] && sweeps.get(key)?.complete;
        const identity = item => key === "issues" || key === "pulls" ? item.number
          : key === "releases" ? item.tag : key === "tags" ? item.name : item.id ?? item.title;
        let items = observed;
        if (old && !complete) {
          const current = new Map((observed ?? []).map(item => [identity(item), item])), rows = new Map();
          let count = 0, limited = false;
          for (const item of old) if (identity(item) != null && !rows.has(identity(item))) {
            if (rows.size >= 5000) { limited = true; break; }
            if (current.has(identity(item))) { rows.set(identity(item), current.get(identity(item))); continue; }
            const pendingRow = key === "pulls" ? { ...item, reviews_current: false, size_current: false,
              status_outdated: Boolean(item.status), reviews_reason: "Retained evidence; pull list refresh pending",
              status_reason: "Retained evidence; pull list refresh pending" }
              : key === "issues" && Object.hasOwn(item, "comments_current") ? { ...item, comments_current: false,
                comments_reason: "Retained evidence; issue list refresh pending" } : item;
            rows.set(identity(item), pendingRow); count++;
          }
          for (const [id, item] of current) if (!rows.has(id)) {
            if (rows.size >= 5000) { limited = true; break; }
            rows.set(id, item);
          }
          if (limited) faultNotes.push(key + ": retained history limit5000 reached; unseen additions wait for a complete sweep");
          items = [...current.keys()].filter(id => rows.has(id)).map(id => rows.get(id))
            .concat([...rows].filter(([id]) => !current.has(id)).map(([, item]) => item));
          if (!truncated.includes(key)) truncated.push(key);
          if (count) { retained[key] = count; faultNotes.push(key + ": " + count + " previous records retained until a complete successful list sweep"); }
        }
        restoredBytes += Buffer.byteLength(JSON.stringify(items));
        if (restoredBytes > (limits.historyBytes ?? FETCH_LIMITS.historyBytes)) throw sourceError("TOO_LARGE", "Gitea retained history cache byte limit exceeded");
        return items;
      };
      const pulls = retain("pulls", "pulls" in results ? rawPulls.map((raw) => {
        const pull = normalizePull(raw);
        const cached = cache.reviews.get(pull.number);
        pull.reviews = cached?.reviews ?? null;
        pull.reviews_current = cached ? !cached.failure && cached.complete !== false && cached.updated_at === raw.updated_at && (pull.state !== "open" || cycleNow - cached.observed_at < 60000) : false;
        pull.reviews_observed_at = cached?.observed_at ?? null;
        pull.reviews_reason = errors[`reviews:${pull.number}`]?.message ?? cached?.failure?.message ?? (cached?.complete === false ? "Review pagination incomplete; first page only" : !pull.reviews_current ? "Reviews pending for the next cycle" : null);
        if (cached?.complete === false) faultNotes.push(`reviews:${pull.number}: pagination incomplete; first page only`);
        const status = cache.status.get(statusFailureKey(pull.number, pull.head_sha)) ?? cache.status.get(pull.head_sha);
        pull.status = pull.state === "open" && pull.head_sha && !scans.has(pull.number) ? status?.status ?? null : null;
        pull.status_observed_at = scans.has(pull.number) ? null : status?.observed_at ?? null;
        pull.status_outdated = pull.status ? cycleNow - pull.status_observed_at >= 30000 : false;
        pull.status_reason = errors[`status:${pull.number}`]?.message ?? status?.failure?.message ?? (!pull.status || pull.status_outdated ? "Head status pending for the next cycle" : null);
        // An older size stays shown until the new one is fetched; `size_current` says whether it fits the PR.
        const files = cache.files.get(pull.number);
        pull.size = files?.size ?? null;
        pull.size_current = files ? !files.failure && files.updated_at === raw.updated_at : false;
        // Persist only normalized failure metadata, never response bodies or file names.
        const failures = Object.fromEntries(["reviews", "status", "files"].flatMap((kind) => {
          const entry = kind === "status" ? status : cache[kind].get(pull.number);
          return entry?.failure && entry.updated_at === raw.updated_at ? [[kind, entry]] : [];
        }));
        if (Object.keys(failures).length) pull.detail_failures = failures;
        return pull;
      }) : null);
      const issues = retain("issues", rawIssues.map((raw) => {
        const issue = normalizeIssue(raw);
        const cached = cache.comments.get(issue.number);
        if (issue.kind === "decision" || issue.kind === "release" || needsEstimateComments(issue, cycleNow) || cached) {
          issue.comments = cached ? cached.comments : null;
          issue.comments_current = cached ? cached.updated_at === raw.updated_at && !cached.next && !cached.limited && (issue.comment_count == null || cached.comments.length >= issue.comment_count) : false;
          issue.comments_reason = errors[`comments:${issue.number}`]?.message ?? (!issue.comments_current ? "Comment pagination or refresh pending (up to 100 pages / 5000 comments)" : null);
          if (!issue.comments_current) {
            const note = `comments:${issue.number}: pagination or refresh pending (up to 100 pages / 5000 comments)`;
            if (errors[`comments:${issue.number}`] || cached?.limited) faultNotes.push(note);
            else backlogNotes.push(note);
          }
        }
        return issue;
      }));
      // The memory keeps only objects of the current answer, so it cannot grow without bound.
      const openHeads = new Set(pulls.filter((p) => p.state === "open").flatMap((p) => [p.head_sha, statusFailureKey(p.number, p.head_sha)]));
      for (const sha of cache.status.keys()) if (!openHeads.has(sha)) cache.status.delete(sha);
      const pullNumbers = new Set(pulls.map((p) => p.number));
      for (const number of cache.reviews.keys()) if (!pullNumbers.has(number)) cache.reviews.delete(number);
      for (const number of cache.files.keys()) if (!pullNumbers.has(number)) cache.files.delete(number);
      const issueNumbers = new Set(issues.map((i) => i.number));
      for (const number of cache.comments.keys()) if (!issueNumbers.has(number)) cache.comments.delete(number);
      const branch = (raw) => (raw?.commit?.id ? { sha: String(raw.commit.id), at: raw.commit.timestamp ?? null } : null);
      const retainedRuns = retain("runs", "runs" in results ? runsRaw.map(normalizeRun) : null);
      const milestones = retain("milestones", "milestones" in results ? list(results.milestones).map((m) => ({ id: m.id, title: String(m.title ?? ""), state: m.state, open_issues: m.open_issues ?? null, closed_issues: m.closed_issues ?? null, due_on: m.due_on ?? null, closed_at: m.closed_at ?? null })) : null);
      const releases = retain("releases", "releases" in results ? list(results.releases).map((r) => ({ tag: String(r.tag_name ?? ""), name: String(r.name ?? ""), draft: Boolean(r.draft), prerelease: Boolean(r.prerelease), published_at: r.published_at ?? r.created_at ?? null, target: r.target_commitish ?? null })) : null);
      const tags = retain("tags", "tags" in results ? list(results.tags).map((t) => ({ name: String(t.name ?? ""), sha: (typeof t.commit === "string" ? t.commit : t.commit?.sha ?? t.commit?.id) ?? t.id ?? null })) : null);
      // Whole days of the runs window that are covered; an integer, so the revision changes at most once per day of warm-up.
      const oldestRun = Math.min(...(retainedRuns ?? []).map((run) => Date.parse(run.started_at ?? "")).filter(Number.isFinite));
      const windowDays = limits.runsWindowDays ?? RUNS_WINDOW_DAYS;
      const runsCoverage = { window_days: windowDays, covered_days: truncated.includes("runs") ? (Number.isFinite(oldestRun) ? Math.min(windowDays, Math.floor((cycleNow - oldestRun) / 86400000)) : 0) : windowDays };
      const savedHistory = (key) => (previous === undefined ? undefined : saved?.day_history?.[key] ?? null);
      const dayHistory = {
        pulls: history.pulls.snapshot(pulls, partsFailed.pulls, savedHistory("pulls"), !results.pulls),
        issues: history.issues.snapshot(issues, partsFailed.issues, savedHistory("issues"), !results.issues),
        runs: history.runs.snapshot(retainedRuns, partsFailed.runs, savedHistory("runs"), !results.runs),
      };
      for (const key of ["pulls", "issues", "runs"]) {
        if (history[key].limited) faultNotes.push(`${key}: day history limit reached`);
        if (history[key].invalid) faultNotes.push(`${key}: unreadable day history records`);
        if (history[key].savedInvalid) faultNotes.push(`${key}: unreadable saved day history`);
      }
      const catchingUp = {};
      if (pending.reviews > 0) {
        const done = rawPulls.filter((raw) => {
          const cached = cache.reviews.get(raw.number);
          return cached && !cached.failure && cached.complete !== false && cached.updated_at === raw.updated_at && (raw.state !== "open" || cycleNow - cached.observed_at < 60000);
        }).length;
        const pullsSweep = sweeps.get("pulls");
        const knownTotal = pullsSweep && !pullsSweep.complete && pullsSweep.total != null && !limitReached("pulls")
          ? Math.min(pullsSweep.total, 5000)
          : 0;
        catchingUp.reviews = [done, Math.max(done + pending.reviews, knownTotal)];
      }
      if (pending.comments > 0) {
        const done = issues.filter((issue) => rawIssueByNumber.has(issue.number) && issue.comments_current === true && (issue.kind === "decision" || issue.kind === "release" || needsEstimateComments(issue, cycleNow))).length;
        catchingUp.comments = [done, done + pending.comments];
      }
      if (pending.status > 0) {
        const done = rawPulls.filter((raw) => {
          if (raw.state !== "open" || !raw.head?.sha) return false;
          const status = cache.status.get(statusFailureKey(raw.number, raw.head.sha)) ?? cache.status.get(raw.head.sha);
          return !scans.has(raw.number) && status && !status.failure && status.updated_at === raw.updated_at && cycleNow - status.observed_at < 30000;
        }).length;
        catchingUp.status = [done, done + pending.status];
      }
      for (const key of ["issues", "pulls", "runs", "milestones", "releases", "tags"]) {
        const sweep = sweeps.get(key);
        const hist = history[key];
        if (partsFailed[key]) continue;
        if (sweep && !sweep.complete && !limitReached(key) && !retained[key]) {
          const done = sweep.items.length;
          const total = sweep.total != null ? Math.max(done, Math.min(sweep.total, 5000)) : null;
          catchingUp[key] = [done, total];
        } else if (hist && !hist.complete && !hist.limited && !hist.invalid && hist.next != null) {
          const done = hist.facts.size;
          const total = hist.total != null ? Math.max(done, hist.total) : null;
          catchingUp[key] = [done, total];
        }
      }
      const catching_up = Object.keys(catchingUp).length > 0 ? catchingUp : null;
      const data = {
        base_url: gitea.url,
        repository: `${gitea.owner}/${gitea.repo}`,
        version: typeof results.version?.version === "string" ? results.version.version.slice(0, 40) : null,
        branches: { main: branch(results.branch_main), develop: branch(results.branch_develop) },
        issues,
        pulls,
        milestones,
        releases,
        tags,
        runs: retainedRuns,
        day_history: dayHistory,
        runs_coverage: runsCoverage,
        parts_failed: partsFailed,
        retained,
        truncated,
        pending,
        requests,
        approvers_configured: approverSet.size > 0,
        comment_policy: commentPolicy,
      };
      const partial = faultNotes.length > 0;
      const notes = [...faultNotes, ...backlogNotes];
      // Pending file sizes do not make the source partial: a missing size is shown as unknown where it is used.
      if (pending.files > 0) notes.push(`files: ${pending.files} pending for the next cycle`);
      if (deadline.aborted || Object.keys(errors).length > 0) lastCycleTroubled = true;
      lastCycleIncomplete = false;
      return { data, partial, notes, catching_up };
    },
  };
}
