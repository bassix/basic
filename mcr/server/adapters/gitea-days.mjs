// Share list pages with the detail collector. Past its retention limits keep
// only numeric identities and Berlin calendar facts. Persist only daily counts.
import { normalizePull, normalizeIssue, normalizeRun } from "../metrics/gitea.mjs";
import { dayOf, giteaFact, countFacts } from "../metrics/series.mjs";

const normalizers = { pulls: normalizePull, issues: normalizeIssue, runs: normalizeRun };
const COUNT_FIELDS = {
  pulls: new Set(["merged"]),
  issues: new Set(["opened", "closed"]),
  runs: new Set(["success", "failure", "cancelled", "skipped", "other"]),
};
const SAVED_KEYS = new Set(["counts", "reason", "through", "after", "at", "carried_at", "carried_through", "covered"]);
const MAX_FACTS = 100000;
// Bound repeated pages even when no new IDs arrive. Allow one fact per page.
const MAX_PAGES_PER_SWEEP = MAX_FACTS;

const isPlainObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value)
  && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);

function isDay(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const ms = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value;
}

const isTimestamp = (value) => typeof value === "string" && value !== "" && Number.isFinite(Date.parse(value));

const validRange = (range) => Array.isArray(range) && range.length === 2
  && (range[0] === null || isDay(range[0])) && isDay(range[1]) && (range[0] === null || range[0] < range[1]);

// Each range [after, through] covers days with (!after || day > after) && day <= through.
function mergeRanges(ranges) {
  const sorted = ranges.filter(validRange).sort((a, b) => {
    if (a[0] === b[0]) return a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0;
    if (a[0] === null) return -1;
    if (b[0] === null) return 1;
    return a[0] < b[0] ? -1 : 1;
  });
  const merged = [];
  for (const [after, through] of sorted) {
    const last = merged.at(-1);
    if (last && (after === null || after <= last[1])) {
      if (through > last[1]) last[1] = through;
    } else merged.push([after, through]);
  }
  return merged;
}

const inRanges = (day, ranges) => ranges.some(([after, through]) => (!after || day > after) && day <= through);

// Ignore damaged saved history as a whole rather than trusting parts of it.
function validateSaved(key, saved) {
  if (!isPlainObject(saved)) return null;
  for (const field of Object.keys(saved)) if (!SAVED_KEYS.has(field)) return null;
  if (!Object.hasOwn(saved, "counts") || !isPlainObject(saved.counts)) return null;
  if (!Object.hasOwn(saved, "reason") || (saved.reason !== null && (typeof saved.reason !== "string" || saved.reason === ""))) return null;
  if (saved.through != null && !isDay(saved.through)) return null;
  if (saved.after != null && !isDay(saved.after)) return null;
  if (saved.reason === null && saved.after != null) return null;
  if (saved.at != null && !isTimestamp(saved.at)) return null;
  if (saved.carried_at != null && !isTimestamp(saved.carried_at)) return null;
  if (saved.carried_through != null && !isDay(saved.carried_through)) return null;
  if (saved.covered !== undefined) {
    if (!Array.isArray(saved.covered) || saved.reason === null) return null;
    if (saved.covered.length > 0 && !saved.through) return null;
    for (const range of saved.covered) {
      if (!validRange(range) || range[1] > saved.through) return null;
    }
  }
  const allowed = COUNT_FIELDS[key];
  for (const [day, bucket] of Object.entries(saved.counts)) {
    if (!isDay(day) || !isPlainObject(bucket)) return null;
    for (const [field, value] of Object.entries(bucket)) {
      if (!allowed.has(field) || !Number.isSafeInteger(value) || value < 0) return null;
    }
  }
  const ranges = !saved.through ? []
    : Array.isArray(saved.covered) ? mergeRanges(saved.covered)
    : saved.reason === null ? [[null, saved.through]]
    : saved.after && saved.after < saved.through ? [[saved.after, saved.through]]
    : [];
  return { ...saved, ranges };
}

export class GiteaDays {
  constructor(key) {
    this.key = key;
    this.facts = new Map();
    this.seen = new Set();
    this.complete = false;
    this.saved = null;
    this.savedInvalid = false;
  }

  observe(page, items, pagination) {
    if (page !== 1 && page !== this.next) return;
    const nowIso = new Date().toISOString();
    if (page === 1) this.through = dayOf(nowIso);
    this.at = nowIso;
    if (page === 1 && !this.next) {
      this.seen.clear();
      this.offset = 0;
      this.boundary = null;
      this.invalid = false;
    }
    const advancing = page !== 1 || !this.next;
    for (const raw of items) {
      const row = normalizers[this.key](raw);
      const id = row.number ?? row.id;
      if (!Number.isSafeInteger(id)) { this.invalid = true; continue; }
      if (!this.facts.has(id) && this.facts.size >= MAX_FACTS) {
        this.limited = true;
        this.complete = false;
        return;
      }
      this.seen.add(id);
      this.facts.set(id, giteaFact(this.key, row));
      // Pulls are sorted by updated_at (and merged_at <= updated_at); runs are newest-first.
      // Issues are sorted by creation, so an old issue can close today and no day is passed before the walk ends.
      if (advancing && this.key !== "issues") this.boundary = dayOf(this.key === "pulls" ? row.updated_at : row.started_at);
    }
    if (advancing) this.offset += items.length;
    this.total = pagination.total;
    if (!pagination.more || !items.length) {
      this.next = null;
      this.complete = !this.invalid && !pagination.more && (this.total === null || this.seen.size === this.total);
      if (this.complete) {
        for (const id of this.facts.keys()) if (!this.seen.has(id)) this.facts.delete(id);
        this.saved = null;
      } else this.boundary = null;
    } else {
      if (advancing) this.next = page + 1;
      if (this.next > MAX_PAGES_PER_SWEEP) this.limited = true;
      if (this.total !== null && this.facts.size !== this.total) this.complete = false;
    }
  }

  snapshot(rows, failure, previous, firstPageMissing = false) {
    if (previous !== undefined) {
      this.saved = validateSaved(this.key, previous);
      this.savedInvalid = previous !== null && this.saved === null;
    }
    const saved = this.saved;
    // At restart SQLite may already contain the entire issue or pull list.
    const restored = !this.complete && !firstPageMissing && this.key !== "runs"
      && Array.isArray(rows) && Number.isSafeInteger(this.total) && this.total === rows.length
      && rows.every(row => Number.isSafeInteger(row.number)) && new Set(rows.map(row => row.number)).size === this.total;
    const complete = !this.invalid && !firstPageMissing && (this.complete || restored);
    const walkReason = failure ? "Gitea page unavailable" : this.limited ? "Dashboard history limit reached"
      : this.invalid ? "Incomplete Gitea records" : "Gitea pagination incomplete";

    const freshFacts = restored ? rows.map(row => giteaFact(this.key, row)) : this.facts.values();
    if (complete) {
      this.saved = null;
      const counts = countFacts(freshFacts);
      return { counts, reason: null, through: this.through, after: null, ...(this.at ? { at: this.at } : {}) };
    }

    const through = this.through ?? saved?.through;
    // The boundary day of an unfinished walk is split and counts as not passed.
    const freshRanges = !firstPageMissing && !this.invalid && this.key !== "issues" && this.boundary && this.through && this.boundary < this.through
      ? [[this.boundary, this.through]] : [];
    const savedRanges = saved?.ranges ?? [];
    const mergedRanges = mergeRanges([...savedRanges, ...freshRanges]);
    // Saved days not yet passed by the present walk: at most up to the current walk's boundary.
    const carriedRanges = !savedRanges.length ? []
      : !freshRanges.length ? savedRanges
      : mergeRanges(savedRanges.map(([after, end]) => [after, end < this.boundary ? end : this.boundary]));

    const freshCounts = freshRanges.length ? countFacts(freshFacts) : {};
    const counts = {};
    if (carriedRanges.length) {
      for (const [day, bucket] of Object.entries(saved.counts)) {
        if (inRanges(day, carriedRanges)) counts[day] = { ...bucket };
      }
    }
    for (const [day, bucket] of Object.entries(freshCounts)) {
      if (inRanges(day, freshRanges)) counts[day] = { ...bucket };
    }

    const noDayMissing = Boolean(through) && mergedRanges.length === 1 && mergedRanges[0][0] === null && mergedRanges[0][1] >= through;
    const singleTail = Boolean(through) && mergedRanges.length === 1 && mergedRanges[0][0] !== null && mergedRanges[0][1] >= through;
    const reason = noDayMissing ? null : walkReason;
    const after = noDayMissing || !mergedRanges.length ? null : singleTail ? mergedRanges[0][0] : mergedRanges.at(-1)[0];
    const needCovered = !noDayMissing && !singleTail && mergedRanges.length > 0;

    let carriedAt = null;
    const carriedThrough = carriedRanges.length ? carriedRanges.at(-1)[1] : null;
    if (carriedRanges.length) {
      const keepsOlder = Boolean(saved.carried_through) && carriedRanges.some(([from]) => !from || from < saved.carried_through);
      carriedAt = keepsOlder ? (saved.carried_at ?? null) : (saved.at ?? null);
    }

    return {
      counts,
      reason,
      through,
      after,
      ...(this.at ? { at: this.at } : saved?.at ? { at: saved.at } : {}),
      ...(carriedThrough ? { carried_through: carriedThrough } : {}),
      ...(carriedAt ? { carried_at: carriedAt } : {}),
      ...(needCovered ? { covered: mergedRanges } : {}),
    };
  }
}
