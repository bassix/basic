import { publicError } from "./errors.mjs";

// State per source (plan/50-control-room/50-control-room.md, refresh; R-51-05).
// fresh: last success younger than two intervals plus the source's time limit and no two failures in a row;
// stale: data present, but two failures in a row or age >= 2 * interval + time limit;
// unavailable: never succeeded or not configured; partial: data with partial outage.

const MAX_BACKOFF_S = 300;
// Backoff steps as multiples of the interval: with the default of 30 s this gives 30 → 60 → 120 → 300 s (plan 50).
const BACKOFF_FACTORS = [1, 2, 4, 10];
// Tolerance for being due: one tick of the collection loop, so a cycle on the grid does not miss the source.
const DUE_TOLERANCE_MS = 1000;

export class SourceState {
  constructor(id, intervalS, timeoutMs = 0) {
    this.id = id;
    this.intervalS = intervalS;
    this.timeoutMs = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 0;
    this.data = null;
    this.partial = false;
    this.notes = [];
    this.catchingUp = null;
    this.observedAt = null;
    this.lastSuccessAt = null;
    this.lastAttemptAt = null;
    this.scheduledAt = null;
    this.failures = 0;
    this.error = null;
    this.unavailableReason = null;
    this.restoredAt = null;
    this.retryUntil = null;
  }

  // markRestored: after a restart the stored state counts as `stale` until the source has been read again (R-51-04).
  markRestored(at) {
    this.restoredAt = at;
  }

  // restore takes over data and last success from storage; data age continues from the stored success.
  restore(saved) {
    if (!saved || !saved.last_success_at) return;
    this.data = saved.data ?? null;
    this.partial = Boolean(saved.partial);
    this.notes = Array.isArray(saved.notes) ? saved.notes : [];
    this.catchingUp = saved.catching_up ?? null;
    this.lastSuccessAt = new Date(saved.last_success_at);
    this.observedAt = saved.observed_at ? new Date(saved.observed_at) : this.lastSuccessAt;
    this.restoredAt = this.lastSuccessAt;
  }

  // persisted: what storage keeps per source (only after at least one success).
  persisted() {
    if (!this.lastSuccessAt) return null;
    return { data: this.data, partial: this.partial, notes: this.notes, catching_up: this.catchingUp, last_success_at: this.lastSuccessAt.toISOString(), observed_at: this.observedAt?.toISOString() ?? null };
  }

  recordSuccess({ data, partial = false, notes = [], catching_up = null }, at) {
    this.data = data;
    this.partial = partial;
    this.notes = notes;
    this.catchingUp = catching_up ?? null;
    this.observedAt = at;
    this.lastSuccessAt = at;
    this.lastAttemptAt = at;
    this.failures = 0;
    this.error = null;
    this.unavailableReason = null;
    this.restoredAt = null;
    this.retryUntil = null;
  }

  recordUnavailable(reason, at) {
    this.observedAt = at;
    this.lastAttemptAt = at;
    this.unavailableReason = reason;
    this.data = null;
    this.catchingUp = null;
    this.error = null;
    this.failures = 0;
  }

  recordFailure(error, at) {
    this.observedAt = at;
    this.lastAttemptAt = at;
    this.failures += 1;
    this.error = publicError(error);
    // A rate limit with Retry-After (Gitea 429, R-52-03) delays the next attempt at least that long, at most 300 s.
    const retry = Number.isFinite(error?.retryAfterS) && error.retryAfterS > 0 ? Math.min(error.retryAfterS, MAX_BACKOFF_S) : null;
    this.retryUntil = retry ? at.getTime() + retry * 1000 : null;
  }

  // markScheduled: the anchor of the next due time is the cycle start, not the end of the fetch (review #14).
  markScheduled(at) {
    this.scheduledAt = at;
  }

  // nextAttemptAt: regular interval after success (not capped by MAX_BACKOFF_S); after failures 30 → 60 → 120 → 300 s (relative to the interval, at most MAX_BACKOFF_S).
  nextAttemptAt() {
    const anchor = this.scheduledAt ?? this.lastAttemptAt;
    if (!anchor) return 0;
    const factor = BACKOFF_FACTORS[Math.min(this.failures, BACKOFF_FACTORS.length) - 1] ?? 1;
    const delay = this.failures === 0 ? this.intervalS : Math.min(this.intervalS * factor, MAX_BACKOFF_S);
    return Math.max(anchor.getTime() + delay * 1000, this.retryUntil ?? 0);
  }

  isDue(now) {
    return now.getTime() >= this.nextAttemptAt() - DUE_TOLERANCE_MS;
  }

  status(now) {
    if (this.unavailableReason) return "unavailable";
    // A restored state stays `stale` until the first new success (recordSuccess clears restoredAt).
    if (this.restoredAt) return "stale";
    if (!this.lastSuccessAt) return this.lastAttemptAt ? "unavailable" : "unknown";
    const ageMs = now.getTime() - this.lastSuccessAt.getTime();
    if (this.failures >= 2 || ageMs >= 2 * this.intervalS * 1000 + this.timeoutMs) return "stale";
    return this.partial ? "partial" : "fresh";
  }

  // contentView: what goes into the content hash (without timestamps, so equal states do not produce a revision).
  contentView(now) {
    return { id: this.id, status: this.status(now), error: this.error?.code ?? null, reason: this.unavailableReason, notes: this.notes, catching_up: this.catchingUp };
  }

  publicView(now) {
    return {
      id: this.id,
      status: this.status(now),
      observed_at: this.observedAt?.toISOString() ?? null,
      last_success_at: this.lastSuccessAt?.toISOString() ?? null,
      age_s: this.lastSuccessAt ? Math.round((now.getTime() - this.lastSuccessAt.getTime()) / 1000) : null,
      failures: this.failures,
      error: this.error,
      unavailable_reason: this.unavailableReason,
      interval_s: this.intervalS,
      notes: this.notes,
      catching_up: this.catchingUp,
      restored_from: this.restoredAt ? this.restoredAt.toISOString() : null,
    };
  }
}
