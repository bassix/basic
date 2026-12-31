// Archive lifecycle: explicit bootstrap outside the live collection budget, then bounded metadata deltas.
import { backfillLogHistory, ingestLiveLogMetadata } from "./log-history-import.mjs";
import { buildCost, tokenTotals } from "./cost.mjs";
import { historyDailySeries } from "./log-history-series.mjs";
import { dayOf } from "./metrics/series.mjs";
import { lstatSync, watch } from "node:fs";
import { join } from "node:path";
import { realInside } from "./adapters/files.mjs";

// One figure per agent on every page (#1291): the per-agent token totals of K-62 and the header summary are the sums of
// the daily chart, which reads the Codex session files (and the Claude subagent transcripts) where they exist and the
// ai-log otherwise. Per-issue figures (K-60) stay log-based and are labelled so.
export function agreeWithSeries(usage, series) {
  if (!usage || !series?.log) return usage;
  const agents = { ...usage.totals.agents };
  for (const agent of ["claude", "codex", "agy", "ollama"]) {
    const days = series.log.map((day) => day.tokens[agent]).filter((value) => Number.isFinite(value));
    if (days.length > 0) agents[agent] = { ...(agents[agent] ?? {}), tokens: days.reduce((sum, value) => sum + value, 0) };
  }
  return { ...usage, totals: { ...usage.totals, agents } };
}

export class LogHistory {
  constructor({ store, root, onChange = () => {}, tokenStore = null, projectStart = null, gitea = null }) {
    this.issueRepository = gitea?.url ? { base_url: gitea.url, repository: `${gitea.owner}/${gitea.repo}` } : null;
    Object.assign(this, { store, root, onChange, tokenStore, projectStart });
    this.controller = new AbortController();
    this.pending = null;
    this.running = null;
    this.started = false;
    this.error = null;
    this.reconcile = true;
    this.watcher = null;
    this.dayWatchers = new Map();
    this.watchTimer = null;
    this.reconcileTimer = null;
  }

  start() {
    if (this.controller.signal.aborted) return Promise.resolve();
    if (this.started) return this.drain();
    this.started = true;
    // Metadata reconciliation catches downtime and missed watch events; unchanged headers are never reparsed.
    this.reconcileTimer = setInterval(() => this.changed(), 300000);
    this.reconcileTimer.unref?.();
    this.openWatcher();
    // A completed CLI import is announced exactly once, by drain() or here.
    return this.drain().then((notified) => {
      if (!notified && this.store.state().complete) this.notify();
    });
  }

  openWatcher() {
    if (this.controller.signal.aborted) return;
    try {
      const base = realInside(this.root, "ai-log");
      if (!base) return;
      this.watcher ??= this.watchFolder(base, () => { this.watcher = null; });
      // A watcher does not see into subfolders: today's year, month and day folder are watched as well.
      const today = new Set();
      let folder = base;
      for (const part of dayOf(new Date().toISOString()).split("-")) {
        folder = join(folder, part);
        if (!lstatSync(folder, { throwIfNoEntry: false })?.isDirectory()) break;
        today.add(folder);
      }
      for (const [path, watcher] of this.dayWatchers) {
        if (today.has(path)) continue;
        watcher.close();
        this.dayWatchers.delete(path);
      }
      for (const path of today) {
        if (!this.dayWatchers.has(path)) this.dayWatchers.set(path, this.watchFolder(path, () => this.dayWatchers.delete(path)));
      }
    } catch { /* the reconcile timer still finds new entries */ }
  }

  watchFolder(path, forget) {
    const watcher = watch(path, { persistent: false }, () => {
      clearTimeout(this.watchTimer);
      this.watchTimer = setTimeout(() => this.changed(), 1000);
      this.watchTimer.unref?.();
    });
    watcher.on("error", () => { watcher.close(); forget(); this.reconcile = true; });
    return watcher;
  }

  changed() {
    if (this.controller.signal.aborted) return;
    this.reconcile = true;
    void this.drain();
  }

  notify() {
    if (this.controller.signal.aborted) return;
    try { this.onChange(); } catch { this.error = "Historical projection failed; previous snapshot is retained"; }
  }

  offer(events) {
    if (this.controller.signal.aborted) return;
    this.pending = events;
    if (this.started) void this.drain();
  }

  drain() {
    if (this.running || this.controller.signal.aborted) return this.running ?? Promise.resolve(false);
    // First import is an explicit backup-first operator action. Startup may resume
    // an already authorized checkpoint, but must not silently initiate that scan.
    if (!this.store.state().started_at) return Promise.resolve(false);
    this.running = (async () => {
      const before = this.store.state();
      this.openWatcher();
      const rescan = this.reconcile;
      const previousScan = this.archiveScan;
      this.reconcile = false;
      const report = await backfillLogHistory({ root: this.root, history: this.store, signal: this.controller.signal, rescan });
      if (rescan && !report.interrupted) this.archiveScan = dayOf(new Date().toISOString());
      while (this.pending && !this.controller.signal.aborted) {
        const events = this.pending;
        this.pending = null;
        await ingestLiveLogMetadata(this.store, events, { root: this.root, signal: this.controller.signal });
      }
      const after = this.store.state();
      this.error = null;
      // Publish newly confirmed scan coverage even if no archive rows changed.
      if (previousScan !== this.archiveScan || before.generation !== after.generation || before.complete !== after.complete) {
        this.notify();
        return true;
      }
      return false;
    })().catch(() => {
      this.archiveScan = null;
      this.error = "Historical log ingestion failed; previously stored evidence is retained";
      this.reconcile = true;
      this.notify();
      return true;
    }).finally(() => {
      this.running = null;
      if ((this.pending || this.reconcile) && !this.error && !this.controller.signal.aborted) queueMicrotask(() => this.drain());
    });
    return this.running;
  }

  agyState() {
    return this.tokenStore?.agyState?.() ?? {
      connected: false,
      has_imported: false,
      state: "not connected",
      status: "not connected",
    };
  }

  tokenSourceDiagnostics() {
    return this.tokenStore?.diagnostics?.() ?? [];
  }

  tokenSourcesSummary() {
    return {
      agy: this.agyState(),
      diagnostics: this.tokenSourceDiagnostics(),
    };
  }

  page(params) {
    const extraSessions = this.tokenStore && this.tokenStore.db !== this.store.db
      ? this.tokenStore.sessions("agy")
      : null;
    return this.store.page(params, { extraSessions });
  }

  view(gitea, now, firstCommit) {
    const projectStart = this.projectStart ?? dayOf(firstCommit);
    const tokenSources = this.tokenSourcesSummary();
    const report = {
      ...this.store.report(),
      project_start: projectStart,
      error: this.error,
      ...(tokenSources.diagnostics.length > 0 ? { token_source_diagnostics: tokenSources.diagnostics } : {}),
    };
    const agyCovered = this.tokenStore?.agyGenerationKeys?.() ?? null;
    const series = report.complete
      ? historyDailySeries(
          this.store,
          gitea,
          now,
          this.tokenStore?.dailyUsage() ?? null,
          Boolean(this.tokenStore?.codexAvailable()),
          {
            projectStart, agySource: tokenSources.agy, agyCoveredGenerations: agyCovered, diagnostics: tokenSources.diagnostics,
            scanDays: { ...this.tokenStore?.scanDays, archive: report.skip_reasons?.unreadable ? null : this.archiveScan },
          },
        )
      : null;
    if (series) {
      const excludedAnswers = series.history.before_project_start;
      series.history = report;
      series.issue_repository = this.issueRepository;
      const cost = this.cost(series.days, Boolean(this.tokenStore?.codexAvailable()), agyCovered);
      series.cost = cost.value;
      if (projectStart) report.before_project_start = excludedAnswers + cost.excludedMessages;
      series.totals = tokenTotals(series.log, series.cost.log);
    }
    return {
      report,
      tokenSources,
      usage: report.complete ? agreeWithSeries(this.store.usage(gitea?.pulls ?? []), series) : null,
      series,
      reviewEvents: () => this.store.metadata(),
    };
  }

  // cost: the estimated cost report, recomputed only when the archive, the token sources or the calendar changed.
  cost(days, codexFromSources, agyCoveredGenerations = this.tokenStore?.agyGenerationKeys?.() ?? null) {
    const key = `${this.store.state().generation}|${this.tokenStore?.version ?? 0}|${days[0]}|${days.at(-1)}`;
    if (this.costCache?.key !== key) {
      const sourceRows = this.tokenStore?.rows() ?? [];
      const value = buildCost({
        days,
        logRows: this.store.costRows(agyCoveredGenerations),
        sourceRows,
        activity: this.store.activityTimes("ollama"),
        codexFromSources,
        agyCoveredGenerations,
      });
      const excludedMessages = sourceRows.reduce((n, row) => row.day < days[0] ? n + row.messages : n, 0);
      this.costCache = { key, value, excludedMessages };
    }
    return this.costCache;
  }

  usageDelta(since, now) {
    return this.store.state().complete ? this.store.usageBetween(since, now) : null;
  }

  async stop() {
    this.controller.abort(); this.pending = null;
    clearTimeout(this.watchTimer); clearInterval(this.reconcileTimer); this.watcher?.close();
    for (const watcher of this.dayWatchers.values()) watcher.close();
    await this.running;
  }
}
