// Collection (R-51-03, R-51-05, R-51-10; time budget in plan/50-control-room/50-control-room.md):
// Cycles start at a fixed interval, every source has a time limit and its own backoff, all clients share the same
// cycle. Sources with `outsideBudget` (statistics) run on the side and appear in the next cycle. The status is
// re-evaluated every second; a change (e.g. to `stale`) is published without a new fetch.
import { sourceError } from "./errors.mjs";
import { storageSafe } from "./storage-secrets.mjs";
import { SourceState } from "./source-state.mjs";
import { deltas } from "./metrics/project.mjs";
import { agentOf, attributeIssues } from "./metrics/usage.mjs";
import { buildContent, buildFreshness, hashOf } from "./snapshot.mjs";

const MANUAL_MIN_GAP_MS = 5000;
const TICK_MS = 1000;
// On shutdown: wait for aborted readers to end (run-fixed: SIGTERM, SIGKILL after 1 s).
const STOP_WAIT_MS = 3000;
const MAX_SOURCE_ERROR_LENGTH = 160;
const FAILED_STATUSES = new Set(["stale", "unavailable"]);

function sourceEventReason(state, status) {
  if (!FAILED_STATUSES.has(status)) return "";
  const message = typeof state.error?.message === "string" ? state.error.message.replace(/\s+/g, " ").trim() : "";
  return message.slice(0, MAX_SOURCE_ERROR_LENGTH);
}

function withTimeout(promise, ms, controller) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(sourceError("TIMEOUT", `Time limit of ${ms} ms exceeded`));
    }, ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// deriveEvents derives events from log entries and source changes; IDs are stable, storage filters out
// already reported ones (SQLite seen table), so repeated states and restarts do not produce duplicates.
export function deriveEvents(states, now, previousStatus) {
  const events = [];
  for (const entry of states.get("ailog")?.data?.events ?? []) {
    events.push({ id: `ailog:${entry.id}`, kind: "log", at: entry.time, issue: entry.issue, title: `${entry.sender} → ${entry.recipient}: ${entry.event ?? "?"}` });
  }
  const gitea = states.get("gitea")?.data;
  for (const pull of gitea?.pulls ?? []) {
    if (pull.state === "merged") events.push({ id: `gitea:merge:${pull.number}:${pull.merge_sha}`, kind: "merge", at: pull.merged_at, title: `PR #${pull.number} merged: ${pull.title}` });
    for (const review of pull.reviews ?? []) {
      if (review.state === "APPROVED" || review.state === "REQUEST_CHANGES") events.push({ id: `gitea:review:${review.id}`, kind: "review", at: review.at, title: `PR #${pull.number}: ${review.state === "APPROVED" ? "approved" : "changes requested"} by ${review.reviewer}` });
    }
  }
  for (const issue of gitea?.issues ?? []) {
    if (issue.state === "closed" && issue.closed_at) events.push({ id: `gitea:closed:${issue.number}:${issue.closed_at}`, kind: "issue", at: issue.closed_at, issue: issue.number, title: `Issue #${issue.number} closed: ${issue.title}` });
  }
  for (const release of gitea?.releases ?? []) {
    if (!release.draft && release.tag) events.push({ id: `gitea:release:${release.tag}`, kind: "release", at: release.published_at, title: `Release ${release.tag}` });
  }
  for (const state of states.values()) {
    const status = state.status(now);
    const before = previousStatus.get(state.id);
    if (before && before !== status) {
      const reason = sourceEventReason(state, status);
      const title = reason ? `Source ${state.id}: ${before} → ${status}: ${reason}` : `Source ${state.id}: ${before} → ${status}`;
      events.push({ id: `source:${state.id}:${before}>${status}:${state.lastAttemptAt?.toISOString() ?? now.toISOString()}`, kind: "source", at: now.toISOString(), title });
    }
    previousStatus.set(state.id, status);
  }
  return events;
}

export class Collector {
  constructor({ adapters, store, intervalS, clock = () => new Date(), timeouts = {}, logHistory = null, readModel = null }) {
    this.adapters = adapters;
    this.store = store;
    this.logHistory = logHistory;
    this.readModel = readModel;
    this.readModel?.offer(store.current);
    this.intervalS = intervalS;
    this.clock = clock;
    this.timeouts = { default: 5000, ...timeouts };
    this.states = new Map(adapters.map((adapter) => [adapter.id, new SourceState(adapter.id, adapter.intervalS ?? intervalS, this.timeouts[adapter.id] ?? this.timeouts.default)]));
    // Stored state from an earlier run: data and last success per source, `stale` until the first own fetch.
    for (const state of this.states.values()) {
      const saved = store.restoredSources?.[state.id];
      if (saved) state.restore(saved);
      else if (store.current?.published_at) state.markRestored(new Date(store.current.published_at));
    }
    this.previousStatus = new Map();
    this.cycle = 0;
    this.sourceFetches = 0;
    this.running = null;
    this.background = new Map();
    this.lastManualAt = 0;
    this.lastCycleEndedAt = 0;
    // Running readers: abort control and the adapter's own promise (settles only once its process has ended).
    this.inflight = new Map();
    this.stopped = false;
    this.lastCycle = null;
    this.nextCycleAt = 0;
    this.lastStatusKey = null;
    this.freshness = null;
    this.timer = null;
  }

  start() {
    this.nextCycleAt = this.clock().getTime();
    // The one-second tick does not wait for the cycle (review #14, round 5): while a slow reader runs, the
    // status keeps being evaluated every second and a change (e.g. to `stale`) is published immediately.
    const tick = () => {
      this.tick().catch(() => {});
      this.timer = setTimeout(tick, TICK_MS);
      this.timer.unref?.();
    };
    tick();
  }

  // stop ends service operation (review #14, rounds 6 and 7): from the call on, no cycle, no
  // background source and no reader starts (runSource checks `stopped` before each start). Running readers are
  // aborted; stop waits for the running cycle, all background sources and the process end of every reader,
  // STOP_WAIT_MS at most. Returns true if nothing is running afterwards.
  async stop() {
    this.stopped = true;
    this.readModel?.close();
    clearTimeout(this.timer);
    const deadline = Date.now() + STOP_WAIT_MS;
    while (this.busy()) {
      for (const { controller } of this.inflight.values()) controller.abort();
      const pending = [this.running, ...this.background.values(), ...[...this.inflight.values()].map(({ run }) => run)].filter(Boolean).map((promise) => promise.catch(() => {}));
      const left = deadline - Date.now();
      if (left <= 0) break;
      let timer;
      await Promise.race([Promise.all(pending), new Promise((resolve) => (timer = setTimeout(resolve, left)))]);
      clearTimeout(timer);
    }
    return !this.busy();
  }

  busy() {
    return this.running !== null || this.background.size > 0 || this.inflight.size > 0;
  }

  // tick: fixed spacing of cycle starts; otherwise re-evaluation of the status, even while a cycle runs. A due
  // start while the previous cycle is still running is dropped (grid stays, no catching up). Returns the promise of a
  // started cycle so tests can wait for it; the tick in start() does not wait.
  tick() {
    const now = this.clock();
    if (now.getTime() >= this.nextCycleAt) {
      while (this.nextCycleAt <= now.getTime()) this.nextCycleAt += this.intervalS * 1000;
      if (!this.running) return this.runCycle("timer");
    }
    if (this.statusKey(now) !== this.lastStatusKey) this.publish(now, false);
    return Promise.resolve(null);
  }

  statusKey(now) {
    return [...this.states.values()].map((state) => `${state.id}:${state.status(now)}`).join(",");
  }

  async runSource(adapter, now, force) {
    const state = this.states.get(adapter.id);
    // Once shutdown has begun no reader starts any more, not even from a cycle that is already running.
    if (this.stopped) return;
    if (!force && !state.isDue(now)) return;
    // A rate limit (Retry-After) holds even for a manual refresh: it would otherwise prolong the 429 (R-52-03).
    if (state.retryUntil && now.getTime() < state.retryUntil) return;
    state.markScheduled(now);
    this.sourceFetches += 1;
    const controller = new AbortController();
    const dependency = adapter.dependsOn ? this.states.get(adapter.dependsOn)?.data : undefined;
    const key = Symbol(adapter.id);
    const run = Promise.resolve().then(() => adapter.run({ signal: controller.signal, dependency, previous: state.data }));
    this.inflight.set(key, { controller, run });
    run.then(
      () => this.inflight.delete(key),
      () => this.inflight.delete(key),
    );
    try {
      const result = (this.store.safeSource?.bind(this.store) ?? this.store.safe?.bind(this.store) ?? storageSafe)(await withTimeout(run, this.timeouts[adapter.id] ?? this.timeouts.default, controller));
      const at = this.clock();
      if (result?.unavailable) state.recordUnavailable(result.unavailable, at);
      else {
        state.recordSuccess(result, at);
        if (adapter.id === "ailog" && result?.data?.events) this.logHistory?.offer(result.data.events);
      }
    } catch (error) {
      state.recordFailure(error, this.clock());
    }
  }

  // startBackground runs a source outside the cycle budget; at most one run per source at a time.
  startBackground(adapter, now, force) {
    if (this.stopped || this.background.has(adapter.id)) return;
    const run = this.runSource(adapter, now, force).finally(() => this.background.delete(adapter.id));
    this.background.set(adapter.id, run);
  }

  publish(now, cycleEnded) {
    const content = buildContent(this.states, now, this.store.retention?.(), this.logHistory);
    const changed = this.store.publish({ content, contentHash: hashOf(content), publishedAt: now.toISOString() });
    this.readModel?.offer(this.store.current);
    if (changed) this.store.addEvents(deriveEvents(this.states, now, this.previousStatus));
    this.lastStatusKey = this.statusKey(now);
    this.freshness = buildFreshness(this.states, now, this.cycle, this.store.retention?.() ?? null, this.deltas(now));
    if (cycleEnded) this.lastCycle = { ...this.lastCycle, changed };
    return changed;
  }

  // runCycle runs a cycle; if one is already running, the call joins it.
  runCycle(reason = "timer") {
    if (this.running) return this.running;
    if (this.stopped) return Promise.resolve(this.lastCycle);
    const force = reason === "manual" || reason === "start";
    this.running = (async () => {
      const started = this.clock();
      const inBudget = this.adapters.filter((adapter) => !adapter.outsideBudget);
      const outside = this.adapters.filter((adapter) => adapter.outsideBudget);
      await Promise.all(inBudget.map((adapter) => this.runSource(adapter, started, force)));
      for (const adapter of outside) this.startBackground(adapter, started, force);
      const finished = this.clock();
      this.lastCycleEndedAt = finished.getTime();
      this.cycle += 1;
      this.lastCycle = { cycle: this.cycle, reason, started_at: started.toISOString(), duration_ms: finished - started };
      this.publish(finished, true);
      this.store.saveSources?.(Object.fromEntries([...this.states.values()].map((state) => [state.id, state.persisted()]).filter(([, saved]) => saved)));
      return this.lastCycle;
    })().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  // refresh: manual fetch no sooner than 5 s after the last cycle, whatever the trigger (review #14, round 6), and
  // after the last manual trigger; merged with a running cycle.
  refresh() {
    const now = this.clock().getTime();
    if (this.stopped) return { accepted: false, stopping: true, retry_after_ms: null };
    if (this.running) return { accepted: true, joined: true, done: this.running };
    const last = Math.max(this.lastManualAt, this.lastCycleEndedAt);
    if (now - last < MANUAL_MIN_GAP_MS) return { accepted: false, retry_after_ms: MANUAL_MIN_GAP_MS - (now - last) };
    this.lastManualAt = now;
    const done = this.runCycle("manual");
    done.catch(() => {});
    return { accepted: true, joined: false, done };
  }

  // whenIdle waits for running cycles and background sources (for tests and orderly shutdown).
  async whenIdle() {
    while (this.running || this.background.size > 0) {
      await Promise.all([this.running, ...this.background.values()].filter(Boolean));
    }
  }

  view() {
    const now = this.clock();
    return { snapshot: this.store.current, freshness: buildFreshness(this.states, now, this.cycle, this.store.retention?.() ?? null, this.deltas(now)) };
  }

  deltas(now) {
    const observed = deltas(this.store.history ?? [], this.store.current, now);
    const usage = observed?.values ? this.logHistory?.usageDelta(observed.since, now) : null;
    if (!usage) return observed;
    const { usage_baseline_reason: _previousBasis, ...result } = observed;
    return { ...result, usage_window_basis: "Log event timestamps; older backfill is excluded", values: { ...observed.values, ...usage } };
  }

  // logEvents: all events of the last successful log read with the issue attribution of the metrics (issue #46),
  // merged with privacy-safe agy session activity records (#2298); null while neither has data.
  logEvents() {
    const events = this.states.get("ailog")?.data?.events;
    const sessions = this.logHistory?.tokenStore?.sessions?.("agy") ?? [];
    if (!events && sessions.length === 0) return null;
    const base = events
      ? attributeIssues(events, this.states.get("gitea")?.data?.pulls ?? []).map((event) => ({ ...event, agent: agentOf(event.sender, event.model, event.recipient) }))
      : [];
    if (sessions.length === 0) return base;
    return [...base, ...sessions].sort((a, b) => {
      const ta = Date.parse(a.time ?? "");
      const tb = Date.parse(b.time ?? "");
      if (Number.isFinite(ta) !== Number.isFinite(tb)) return Number.isFinite(ta) ? -1 : 1;
      if (Number.isFinite(ta) && ta !== tb) return ta - tb;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
  }

  logHistoryPage(params) {
    return this.logHistory?.page?.(params) ?? this.logHistory?.store.page(params) ?? { available: false, scope: "history", total: null, page: 1, pages: 0, size: 20, events: [] };
  }

  health() {
    return { cycle: this.cycle, source_fetches: this.sourceFetches, last_cycle: this.lastCycle, revision: this.store.current?.revision ?? null };
  }
}
