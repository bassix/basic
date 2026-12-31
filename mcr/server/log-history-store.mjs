import { logPageSize } from "./log-page-size.mjs";
// Header metadata and reproducible rollups only. No message text belongs in these tables.
import { createHash } from "node:crypto";
import { basename } from "node:path";
import { transaction } from "./database.mjs";
import { storageSafe } from "./storage-secrets.mjs";
import { agentOf, aggregateUsage, ANSWER_EVENTS, countedTokens, issueOfPull } from "./metrics/usage.mjs";
import { dayOf } from "./metrics/series.mjs";
import { agyGenerationKeys } from "./token-sources.mjs";

const TOKEN_FIELDS = ["input", "output", "cache_read", "cache_creation", "cached_input", "reasoning_output", "total"];
const PROMPTS = new Set(["prompt", "subagent-prompt"]);
const digest = (text) => createHash("sha256").update(text).digest("hex");
const opaque = (value) => typeof value === "string" && value && !value.includes("[REDACTED]") ? digest(value) : null;
const text = (value, max = 512) => typeof value === "string" && value.length <= max && !value.includes("[REDACTED]") ? value : null;
const number = (value) => Number.isSafeInteger(value) && value >= 0 ? value : null;
const RENAME = "renamed_to:";
const renamed = reason => typeof reason === "string" && reason.startsWith(RENAME);
const REASONS = new Set(["invalid_time", "malformed_header", "oversized_header", "unsupported_legacy", "unsafe_metadata", "unreadable", "not_regular", "unsafe_name"]);

export class LogHistoryStore {
  constructor({ db, write = (action) => transaction(db, action), sanitize = storageSafe, clock = () => new Date() }) {
    this.db = db;
    this.write = write;
    this.sanitize = sanitize;
    this.clock = clock;
    this.usageCache = null;
    this.reportCache = null;
  }

  state() { return this.db.prepare("SELECT * FROM log_history_state WHERE id=1").get(); }

  begin(manifest, total) {
    const previous = this.state();
    if (previous.manifest === manifest) return previous;
    this.write(() => this.db.prepare("UPDATE log_history_state SET manifest=?,cursor=0,total=?,complete=CASE WHEN backfilled_at IS NULL THEN 0 ELSE 1 END,started_at=? WHERE id=1").run(manifest, total, this.clock().toISOString()));
    return this.state();
  }

  fileRecord(name) { return this.db.prepare("SELECT name,fingerprint,event_id,reason FROM log_history_files WHERE name=?").get(name); }

  renameCandidates(name, id, fingerprint) {
    return this.db.prepare("SELECT name,event_id,fingerprint FROM log_history_files WHERE event_id=? AND fingerprint=? AND name<>? AND reason IS NULL").all(id, fingerprint, name);
  }

  known(name, fingerprint) {
    const file = this.fileRecord(name);
    return file?.fingerprint === fingerprint && !renamed(file.reason);
  }

  knownEvent(name, id) {
    const file = this.fileRecord(name);
    return typeof id === "string" && file?.event_id === id && !renamed(file.reason);
  }

  safeName(name) {
    if (typeof name !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,239}\.md$/.test(name) || this.sanitize(name) !== name) return null;
    return name;
  }

  normalize(parsed) {
    const raw = parsed.event;
    if (TOKEN_FIELDS.some((key) => raw.tokens?.[key] != null && (!Number.isSafeInteger(raw.tokens[key]) || raw.tokens[key] < 0))) throw new TypeError("Invalid historical usage");
    // Positive fields first: caller-supplied bodies, arbitrary objects and YAML keys are not persisted.
    const selected = Object.fromEntries(["id", "time", "sender", "recipient", "model", "event", "issue", "session", "thread", "pr", "head_sha", "role", "turn", "seq"].map((key) => [key, raw[key] ?? null]));
    selected.tokens = Object.fromEntries(TOKEN_FIELDS.filter((key) => Number.isSafeInteger(raw.tokens?.[key]) && raw.tokens[key] >= 0).map((key) => [key, raw.tokens[key]]));
    const e = this.sanitize(selected);
    if (!/^[a-f0-9]{24}$/.test(e.id ?? "") || !Number.isFinite(Date.parse(e.time)) || !text(e.sender, 100)) throw new TypeError("Invalid historical metadata");
    const tokens = Object.keys(e.tokens ?? {}).length ? e.tokens : null;
    return {
      id: e.id, at: new Date(e.time).toISOString(), epoch_ms: Date.parse(e.time), day: dayOf(e.time),
      agent: agentOf(e.sender, e.model, e.recipient), sender: text(e.sender, 100), recipient: text(e.recipient, 100), model: text(e.model, 200),
      kind: text(e.event, 100), issue: number(e.issue), session: opaque(e.session), thread: opaque(e.thread),
      pr: number(e.pr), head_sha: /^[a-f0-9]{7,40}$/i.test(e.head_sha ?? "") ? e.head_sha : null, role: text(e.role, 100),
      tokens: tokens ? JSON.stringify(tokens) : null, counted: countedTokens(tokens),
      answer: Number(ANSWER_EVENTS.has(e.event)), prompt: Number(PROMPTS.has(e.event)),
      client_prompt: Number(e.sender === "adam" && PROMPTS.has(e.event)), legacy: Number(parsed.legacy === true),
      supersedes: text(this.sanitize(parsed.supersedes ?? null), 240) ? basename(this.sanitize(parsed.supersedes)) : null,
      identity_key: text(e.session) ? digest(JSON.stringify([e.sender, e.recipient, e.session, e.turn, e.event, e.seq])) : null,
    };
  }

  applyBatch(records, { cursor = null, complete = false } = {}) {
    let changed = false;
    this.write(() => {
      const affected = new Set();
      for (const record of records) {
        const safeName = this.safeName(record.name);
        const name = safeName ?? `opaque-${digest(String(record.name))}.md`;
        const fingerprint = /^[a-f0-9]{64}$/.test(record.fingerprint ?? "") ? record.fingerprint : digest(String(record.fingerprint));
        if (this.known(name, fingerprint)) continue;
        const previousFile = this.db.prepare("SELECT event_id,reason,legacy,fingerprint FROM log_history_files WHERE name=?").get(name);
        const previous = previousFile?.event_id;
        if (previous) affected.add(previous);
        let event = null;
        let reason = safeName ? record.parsed.reason ?? null : "unsafe_name";
        if (safeName && record.parsed.kind === "event") {
          try { event = this.normalize(record.parsed); } catch { reason = "unsafe_metadata"; }
        }
        if (event) {
          affected.add(event.id);
          const fields = Object.keys(event);
          // Field names are a fixed local DTO, never SQL identifiers supplied by a source.
          this.db.prepare(`INSERT OR IGNORE INTO log_history_events(${fields.join(",")}) VALUES(${fields.map(() => "?").join(",")})`).run(...Object.values(event));
          if (event.agent === "agy") {
            const rawEvent = record.parsed.event ?? {};
            const rawGen = record.parsed.generation ?? {};
            const safeGen = this.sanitize({
              request_id: rawGen.request_id ?? rawEvent.request_id ?? null,
              cascade_id: rawGen.cascade_id ?? rawEvent.cascade_id ?? null,
              step: rawGen.step ?? rawGen.last_step_index ?? rawEvent.step ?? rawEvent.last_step_index ?? null,
            });
            const genKeys = agyGenerationKeys({
              request_id: text(safeGen.request_id, 200),
              cascade_id: text(safeGen.cascade_id, 200),
              step: number(safeGen.step) ?? (typeof safeGen.step === "string" && /^\d+$/.test(safeGen.step) ? safeGen.step : null),
            });
            if (genKeys.length > 0) {
              this.db.exec(`CREATE TABLE IF NOT EXISTS log_history_event_generations(
                event_id TEXT NOT NULL REFERENCES log_history_events(id) ON DELETE CASCADE,
                gen_key TEXT NOT NULL,
                PRIMARY KEY(event_id, gen_key)
              )`);
              const insertGen = this.db.prepare("INSERT OR IGNORE INTO log_history_event_generations(event_id,gen_key) VALUES(?,?)");
              for (const genKey of genKeys) insertGen.run(event.id, genKey);
            }
          }
        }
        // Failed late reads must never reactivate a filename already observed moving away.
        if (!event && renamed(previousFile?.reason)) continue;
        if (renamed(previousFile?.reason)) {
          // A former name is being reused: keep earlier redirects attached to their
          // former logical file, rather than to the new content at the reused name.
          this.db.prepare("UPDATE log_history_files SET reason=? WHERE reason=?").run(previousFile.reason, RENAME + name);
        }
        if (record.renamedFrom && event) {
          const proof = record.renamedFrom, old = this.fileRecord(proof.name);
          const sameFile = old && old.reason === null && old.event_id === proof.event_id && old.fingerprint === proof.fingerprint;
          const observed = event.id === proof.event_id && fingerprint === proof.fingerprint
            || previousFile?.reason === null && previousFile.event_id === proof.event_id && previousFile.fingerprint === proof.fingerprint;
          if (!this.safeName(proof.name) || proof.name === name || !sameFile || !observed) throw new TypeError("Unverified historical rename");
          this.db.prepare("UPDATE log_history_files SET reason=? WHERE name=?").run(RENAME + name, proof.name);
          affected.add(old.event_id);
          changed = true;
        }
        const failure = event ? null : REASONS.has(reason) ? reason : "malformed_header";
        // Rotation/read races must not erase previously validated history. Keep its alias,
        // while reporting this failed read separately; the next successful read clears it.
        const retained = !event && previous && ["unreadable", "not_regular"].includes(failure);
        const eventId = event?.id ?? (retained ? previous : null);
        const legacy = retained ? previousFile.legacy : Number(record.parsed.legacy === true);
        this.db.prepare("INSERT OR REPLACE INTO log_history_files VALUES(?,?,?,?,?)").run(name, fingerprint, eventId, failure, legacy);
        if (!previousFile || previousFile.event_id !== eventId || previousFile.reason !== failure || previousFile.legacy !== legacy) changed = true;
      }
      if (changed) {
        this.refreshRollups(affected);
        this.db.prepare("UPDATE log_history_state SET generation=generation+1 WHERE id=1").run();
      }
      if (cursor !== null) this.db.prepare("UPDATE log_history_state SET cursor=? WHERE id=1").run(cursor);
      if (complete) this.db.prepare("UPDATE log_history_state SET complete=1,backfilled_at=coalesce(backfilled_at,?) WHERE id=1").run(this.clock().toISOString());
    });
    if (changed) this.usageCache = null;
    return changed;
  }

  refreshRollups(affected) {
    // Cross-chunk supersede references resolve against all known aliases/IDs, not just this batch.
    // Resolve the sparse supersede list first; a correlated event×event scan makes a large import quadratic.
    const excluded = new Set();
    const references = this.db.prepare(`SELECT e.id,e.supersedes FROM log_history_events e
      WHERE e.supersedes IS NOT NULL AND EXISTS(SELECT 1 FROM log_history_files f WHERE f.event_id=e.id AND coalesce(f.reason,'') NOT GLOB 'renamed_to:*')`).all();
    const targets = this.db.prepare(`WITH RECURSIVE aliases(name) AS (
      VALUES(?),(?) UNION SELECT substr(f.reason,12) FROM log_history_files f JOIN aliases a ON f.name=a.name WHERE f.reason GLOB 'renamed_to:*'
    ) SELECT id FROM log_history_events WHERE id=?
      UNION SELECT f.event_id id FROM log_history_files f JOIN aliases a ON f.name=a.name
      WHERE f.event_id IS NOT NULL AND coalesce(f.reason,'') NOT GLOB 'renamed_to:*'`);
    for (const reference of references) for (const target of targets.all(reference.supersedes, `${reference.supersedes}.md`, reference.supersedes)) {
      if (target.id !== reference.id) excluded.add(target.id);
    }
    // Recheck previously suppressed candidates too: removing/correcting a superseding file can restore its target.
    for (const row of this.db.prepare(`SELECT e.id FROM log_history_events e WHERE e.active=0
      AND EXISTS(SELECT 1 FROM log_history_files f WHERE f.event_id=e.id AND coalesce(f.reason,'') NOT GLOB 'renamed_to:*')`).all()) affected.add(row.id);
    for (const id of excluded) affected.add(id);
    const eventById = this.db.prepare(`SELECT e.id,e.day,e.agent,e.active,
      EXISTS(SELECT 1 FROM log_history_files f WHERE f.event_id=e.id AND coalesce(f.reason,'') NOT GLOB 'renamed_to:*') present FROM log_history_events e WHERE e.id=?`);
    const changes = [...affected].map((id) => eventById.get(id)).filter(Boolean)
      .map((row) => ({ ...row, next_active: Number(Boolean(row.present) && !excluded.has(row.id)) }))
      .filter((row) => row.active !== row.next_active);
    const dirty = new Map();
    for (const row of changes) {
      this.db.prepare("UPDATE log_history_events SET active=? WHERE id=?").run(row.next_active, row.id);
      dirty.set(`${row.day}|${row.agent}`, row);
    }
    this.rebuildDays(dirty.values());
  }

  reconcileSubagentActors() {
    // A previous parser assigned every non-local subagent to Claude. The recorded
    // recipient survives rotation, so a backup-first rescan also fixes rotated rows.
    this.write(() => {
      const wrong = this.db.prepare("SELECT id,day,sender,model FROM log_history_events WHERE agent='claude' AND sender GLOB 'subagent-*' AND recipient='codex'").all();
      const days = new Set();
      const update = this.db.prepare("UPDATE log_history_events SET agent='codex' WHERE id=?");
      for (const row of wrong) {
        if (agentOf(row.sender, row.model, "codex") !== "codex") continue;
        days.add(row.day);
        update.run(row.id);
      }
      if (!days.size) return;
      this.rebuildDays([...days].flatMap((day) => [{ day, agent: "claude" }, { day, agent: "codex" }]));
      this.db.prepare("UPDATE log_history_state SET generation=generation+1 WHERE id=1").run();
    });
  }

  rebuildDays(rows) {
    const tokenSums = TOKEN_FIELDS.map((key) => `sum(json_extract(tokens,'$.${key}'))`).join(",");
    const insert = this.db.prepare(`INSERT INTO log_history_rollups SELECT day,agent,count(*),sum(prompt),sum(client_prompt),
      sum(answer AND counted IS NOT NULL),sum(answer AND counted IS NULL),sum(counted),${tokenSums}
      FROM log_history_events WHERE day=? AND agent=? AND active=1 GROUP BY day,agent`);
    for (const row of rows) {
      this.db.prepare("DELETE FROM log_history_rollups WHERE day=? AND agent=?").run(row.day, row.agent);
      insert.run(row.day, row.agent);
    }
  }

  finish() { this.applyBatch([], { complete: true }); }

  report() {
    const state = this.state();
    // Cursor-only reconciliation does not change durable membership/quality. Keep its
    // progress current without repeating the full archive/window queries for HTTP readers.
    const cacheKey = JSON.stringify([state.generation, state.complete, state.backfilled_at, state.started_at]);
    if (this.reportCache?.key === cacheKey) {
      const cached = this.reportCache.value;
      if (cached.processed_files !== state.cursor || cached.source_files !== state.total) {
        this.reportCache.value = Object.freeze({ ...cached, processed_files: state.cursor, source_files: state.total,
          note: !state.complete && state.started_at ? `History import in progress: ${state.cursor} of ${state.total} files` : cached.note });
      }
      return this.reportCache.value;
    }
    // Each current filename gets exactly one disposition. Alias/supersede categories
    // must not count a failed file twice; retained historical events are reported separately.
    const reasons = Object.fromEntries(this.db.prepare(`WITH ranked AS (
      SELECT f.reason,f.event_id,e.active,row_number() OVER(PARTITION BY f.event_id ORDER BY f.reason IS NOT NULL,f.name) alias_rank
      FROM log_history_files f LEFT JOIN log_history_events e ON e.id=f.event_id
    ), classified AS (
      SELECT CASE WHEN reason GLOB 'renamed_to:*' THEN 'renamed_metadata' WHEN reason IS NOT NULL THEN reason WHEN alias_rank>1 THEN 'duplicate_metadata'
        WHEN active=0 THEN 'superseded_metadata' ELSE NULL END reason FROM ranked
    ) SELECT reason,count(*) n FROM classified WHERE reason IS NOT NULL GROUP BY reason`).all().map((row) => [row.reason, row.n]));
    const files = this.db.prepare("SELECT count(*) n,sum(legacy AND event_id IS NOT NULL) legacy_normalized FROM log_history_files").get();
    const retained = this.db.prepare("SELECT count(*) n FROM log_history_files WHERE reason IN ('unreadable','not_regular') AND event_id IS NOT NULL").get().n;
    const range = this.db.prepare("SELECT min(day) first_day,max(day) last_day,count(*) events FROM log_history_events WHERE active=1").get();
    const ambiguous = this.db.prepare(`SELECT coalesce(sum(n),0) n FROM(SELECT count(*) n FROM log_history_events
      WHERE identity_key IS NOT NULL AND active=1 GROUP BY identity_key HAVING count(*)>1)`).get().n;
    const skipped = Object.values(reasons).reduce((a, b) => a + b, 0);
    const report = {
      available: true, complete: Boolean(state.complete), parser_version: state.parser_version,
      backfilled_at: state.backfilled_at, processed_files: state.cursor, source_files: state.total,
      recorded_files: files.n, events: range.events, skipped_files: skipped, skip_reasons: reasons,
      retained_files: retained,
      legacy_normalized: files.legacy_normalized ?? 0, first_day: range.first_day, last_day: range.last_day,
      generation: state.generation,
      ambiguous_entries: ambiguous,
      note: state.complete ? `history backfilled from logs on ${state.backfilled_at?.slice(0, 10)}; ${skipped} files skipped (${Object.entries(reasons).map(([reason, n]) => `${reason}: ${n}`).join(", ") || "none"})${retained ? `; previous metadata retained for ${retained} unreadable files` : ""}` : state.started_at ? `History import in progress: ${state.cursor} of ${state.total} files` : "History has not been imported; an operator must run the backup-first history import",
    };
    Object.freeze(report.skip_reasons);
    this.reportCache = { key: cacheKey, value: Object.freeze(report) };
    return this.reportCache.value;
  }

  hasTable(name) {
    return Boolean(this.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name));
  }

  excludedAgyEventIds(excludeGenKeys) {
    if (!excludeGenKeys || excludeGenKeys.size === 0 || !this.hasTable("log_history_event_generations")) return new Set();
    const ids = new Set();
    for (const row of this.db.prepare("SELECT event_id, gen_key FROM log_history_event_generations").all()) {
      if (excludeGenKeys.has(row.gen_key)) ids.add(row.event_id);
    }
    return ids;
  }

  dailyRows(excludeGenKeys = null) {
    const excluded = this.excludedAgyEventIds(excludeGenKeys);
    if (excluded.size === 0) return this.db.prepare("SELECT * FROM log_history_rollups ORDER BY day,agent").all();
    const rows = this.db.prepare("SELECT * FROM log_history_rollups WHERE agent!='agy' ORDER BY day,agent").all();
    const agyByDay = new Map();
    for (const e of this.db.prepare("SELECT id,day,prompt,client_prompt,answer,counted,tokens FROM log_history_events WHERE active=1 AND agent='agy'").all()) {
      if (excluded.has(e.id)) continue;
      let slot = agyByDay.get(e.day);
      if (!slot) {
        slot = {
          day: e.day, agent: "agy", events: 0, prompts: 0, client_prompts: 0, measured: 0, missing: 0, counted: null,
          input: null, output: null, cache_read: null, cache_creation: null, cached_input: null, reasoning_output: null, total: null,
        };
        agyByDay.set(e.day, slot);
      }
      slot.events += 1;
      slot.prompts += e.prompt;
      slot.client_prompts += e.client_prompt;
      if (e.answer && e.counted !== null) slot.measured += 1;
      if (e.answer && e.counted === null) slot.missing += 1;
      if (e.counted !== null) slot.counted = (slot.counted ?? 0) + e.counted;
      if (e.tokens) {
        const parsed = JSON.parse(e.tokens);
        for (const key of TOKEN_FIELDS) {
          if (Number.isSafeInteger(parsed[key])) slot[key] = (slot[key] ?? 0) + parsed[key];
        }
      }
    }
    return [...rows, ...agyByDay.values()].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : a.agent < b.agent ? -1 : a.agent > b.agent ? 1 : 0));
  }

  // costRows: token sums per day, agent, model and issue for the estimated cost (#948, #2298); counts only, no text.
  costRows(excludeGenKeys = null) {
    const sums = ["input", "output", "cache_read", "cache_creation", "cached_input"].map((key) => `sum(coalesce(json_extract(tokens,'$.${key}'),0)) ${key}`).join(",");
    const excluded = this.excludedAgyEventIds(excludeGenKeys);
    if (excluded.size === 0) {
      return this.db.prepare(`SELECT day,agent,coalesce(model,'unknown') model,issue,${sums},
        sum(CASE WHEN sender='ollama' AND role IN ('gpu-development','gpu-review-plan','gpu-review-slice','gpu-review-verify') AND recipient='local-queue' THEN counted ELSE 0 END) gpu_tokens,
        sum(CASE WHEN sender='ollama' AND role='ai-crew' AND recipient!='local-queue' THEN counted ELSE 0 END) ollama_tokens
        FROM log_history_events
        WHERE active=1 AND tokens IS NOT NULL AND agent IN ('claude','codex','agy','ollama') GROUP BY day,agent,coalesce(model,'unknown'),issue`).all();
    }
    const base = this.db.prepare(`SELECT day,agent,coalesce(model,'unknown') model,issue,${sums},
      sum(CASE WHEN sender='ollama' AND role IN ('gpu-development','gpu-review-plan','gpu-review-slice','gpu-review-verify') AND recipient='local-queue' THEN counted ELSE 0 END) gpu_tokens,
      sum(CASE WHEN sender='ollama' AND role='ai-crew' AND recipient!='local-queue' THEN counted ELSE 0 END) ollama_tokens
      FROM log_history_events
      WHERE active=1 AND tokens IS NOT NULL AND agent IN ('claude','codex','ollama') GROUP BY day,agent,coalesce(model,'unknown'),issue`).all();
    const agyMap = new Map();
    for (const e of this.db.prepare("SELECT id,day,coalesce(model,'unknown') model,issue,tokens FROM log_history_events WHERE active=1 AND tokens IS NOT NULL AND agent='agy'").all()) {
      if (excluded.has(e.id)) continue;
      const key = `${e.day}|${e.model}|${e.issue ?? ""}`;
      const row = agyMap.get(key) ?? {
        day: e.day, agent: "agy", model: e.model, issue: e.issue,
        input: 0, output: 0, cache_read: 0, cache_creation: 0, cached_input: 0, gpu_tokens: 0, ollama_tokens: 0,
      };
      const parsed = JSON.parse(e.tokens);
      for (const field of ["input", "output", "cache_read", "cache_creation", "cached_input"]) {
        if (Number.isFinite(parsed[field])) row[field] += parsed[field];
      }
      agyMap.set(key, row);
    }
    return [...base, ...agyMap.values()];
  }

  // activityTimes: event times per day of the local agent, for its active minutes.
  activityTimes(agent) {
    const days = new Map();
    for (const row of this.db.prepare("SELECT day,at FROM log_history_events WHERE active=1 AND agent=? ORDER BY epoch_ms").all(agent)) {
      if (!days.has(row.day)) days.set(row.day, []);
      days.get(row.day).push(row.at);
    }
    return days;
  }

  page(params, { extraSessions = null } = {}) {
    const size = logPageSize(params);
    const hasSessionsTable = extraSessions === null && this.hasTable("token_source_sessions");
    const activity = hasSessionsTable && this.db.prepare("SELECT 1 FROM sqlite_master WHERE type='view' AND name='token_source_activity'").get()
      ? "token_source_activity" : "token_source_sessions";
    const sessionCount = hasSessionsTable
      ? this.db.prepare(`SELECT count(*) n FROM ${activity}`).get().n
      : (Array.isArray(extraSessions) ? extraSessions.length : 0);
    if (!this.state().started_at && sessionCount === 0) return { available: false, scope: "history", metadata_only: true,
      total: null, matching: null, page: 1, pages: 0, size, events: [], issues: [], coverage: this.report() };
    const agents = new Set(["all", "human", "claude", "codex", "agy", "ollama", "other"]);
    const agent = agents.has(params.get("agent")) ? params.get("agent") : "all";
    const rawIssue = params.get("issue") ?? "all";
    const issue = rawIssue === "none" || /^\d{1,9}$/.test(rawIssue) ? rawIssue : "all";
    const report = this.report();
    if (this.issueOptionsCache?.generation !== report.generation) this.issueOptionsCache = { generation: report.generation,
      rows: this.db.prepare("SELECT DISTINCT issue FROM log_history_events WHERE active=1 ORDER BY issue IS NULL,issue DESC LIMIT 201").all() };
    const issueRows = this.issueOptionsCache.rows;
    const issues = issueRows.slice(0, 200).map((row) => row.issue ?? "none");
    if (sessionCount > 0 && !issues.includes("none") && issues.length < 200) issues.push("none");

    if (hasSessionsTable && sessionCount > 0) {
      const cte = `WITH combined AS (
        SELECT id, at, epoch_ms, agent, sender, recipient, model, kind, issue, role, tokens,
               NULL AS started_at, NULL AS ended_at, NULL AS s_input, NULL AS s_output,
               NULL AS s_cache_read, NULL AS s_cache_read_reported, NULL AS s_counted
        FROM log_history_events WHERE active=1
        UNION ALL
        SELECT session_id AS id, ended_at AS at, ended_ms AS epoch_ms, agent, agent AS sender,
               'session' AS recipient, model, 'session' AS kind, NULL AS issue, NULL AS role, NULL AS tokens,
               started_at, ended_at, input AS s_input, output AS s_output,
               cache_read AS s_cache_read, cache_read_reported AS s_cache_read_reported, counted AS s_counted
        FROM ${activity}
      )`;
      const conds = [], values = [];
      if (agent !== "all") { conds.push("agent=?"); values.push(agent); }
      if (issue === "none") conds.push("issue IS NULL");
      else if (issue !== "all") { conds.push("issue=?"); values.push(Number(issue)); }
      const where = conds.length ? `WHERE ${conds.join(" AND ")}` : "";
      const total = report.events + sessionCount;
      const matching = conds.length === 0 ? total
        : this.db.prepare(`${cte} SELECT count(*) n FROM combined ${where}`).get(...values).n;
      const pages = Math.max(1, Math.ceil(matching / size));
      const page = Math.min(Math.max(Number.parseInt(params.get("page") ?? "1", 10) || 1, 1), pages);
      const rows = this.db.prepare(`${cte} SELECT * FROM combined ${where} ORDER BY epoch_ms DESC, id DESC LIMIT ? OFFSET ?`).all(...values, size, (page - 1) * size);
      return {
        available: true, scope: "history", metadata_only: true, total, matching, page, pages, size, agent, issue,
        issues, issue_options_truncated: issueRows.length > 200, coverage: report,
        events: rows.map((row) => row.started_at !== null
          ? {
              id: row.id, time: row.at, started_at: row.started_at, ended_at: row.ended_at,
              agent: row.agent, sender: row.sender, recipient: row.recipient,
              model: text(this.sanitize(row.model), 200) ?? "unknown",
              event: row.kind, issue: null, issue_via: null, role: null,
              tokens: {
                input: row.s_input,
                output: row.s_output,
                ...(row.s_cache_read_reported > 0 ? { cache_read: row.s_cache_read } : {}),
                total: row.s_counted,
              },
              file: null, metadata_only: true,
            }
          : {
              id: row.id, time: row.at, agent: row.agent, sender: row.sender, recipient: row.recipient,
              model: row.model, event: row.kind, issue: row.issue, issue_via: row.issue === null ? null : "branch",
              role: row.role, tokens: row.tokens ? JSON.parse(row.tokens) : null, file: null, metadata_only: true,
            }),
      };
    }

    const conditions = ["active=1"], values = [];
    if (agent !== "all") { conditions.push("agent=?"); values.push(agent); }
    if (issue === "none") conditions.push("issue IS NULL");
    else if (issue !== "all") { conditions.push("issue=?"); values.push(Number(issue)); }
    const where = conditions.join(" AND ");
    const dbMatching = agent === "all" && issue === "all" ? report.events
      : this.db.prepare(`SELECT count(*) n FROM log_history_events WHERE ${where}`).get(...values).n;

    if (Array.isArray(extraSessions) && extraSessions.length > 0) {
      const matchingExtra = extraSessions.filter((s) => (agent === "all" || s.agent === agent) && (issue === "all" || issue === "none"));
      const total = report.events + extraSessions.length;
      const matching = dbMatching + matchingExtra.length;
      const pages = Math.max(1, Math.ceil(matching / size));
      const page = Math.min(Math.max(Number.parseInt(params.get("page") ?? "1", 10) || 1, 1), pages);
      const limit = page * size;
      const dbRows = this.db.prepare(`SELECT id,at,epoch_ms,agent,sender,recipient,model,kind,issue,role,tokens
        FROM log_history_events WHERE id IN (SELECT id FROM log_history_events WHERE ${where}
          ORDER BY epoch_ms DESC,id DESC LIMIT ?) ORDER BY epoch_ms DESC,id DESC`).all(...values, limit)
        .map((row) => ({
          epoch_ms: row.epoch_ms,
          event: { id: row.id, time: row.at, agent: row.agent, sender: row.sender, recipient: row.recipient,
            model: row.model, event: row.kind, issue: row.issue, issue_via: row.issue === null ? null : "branch",
            role: row.role, tokens: row.tokens ? JSON.parse(row.tokens) : null, file: null, metadata_only: true },
        }));
      const merged = [
        ...dbRows,
        ...matchingExtra.map((s) => {
          const tokens = s.tokens && typeof s.tokens === "object"
            ? {
                input: Number.isFinite(s.tokens.input) ? s.tokens.input : 0,
                output: Number.isFinite(s.tokens.output) ? s.tokens.output : 0,
                ...(Number.isFinite(s.tokens.cache_read) ? { cache_read: s.tokens.cache_read } : {}),
                total: Number.isFinite(s.tokens.total) ? s.tokens.total : 0,
              }
            : null;
          return {
            epoch_ms: Date.parse(s.time ?? s.ended_at ?? "") || 0,
            event: {
              id: s.id ?? null,
              time: s.time ?? s.ended_at ?? null,
              started_at: s.started_at ?? null,
              ended_at: s.ended_at ?? null,
              agent: s.agent ?? "agy",
              sender: s.sender ?? s.agent ?? "agy",
              recipient: s.recipient ?? "session",
              model: text(this.sanitize(s.model), 200) ?? "unknown",
              event: s.event ?? "session",
              issue: null,
              issue_via: null,
              role: null,
              tokens,
              file: null,
              metadata_only: true,
            },
          };
        }),
      ].sort((a, b) => (b.epoch_ms - a.epoch_ms) || (a.event.id < b.event.id ? 1 : a.event.id > b.event.id ? -1 : 0));
      return {
        available: true, scope: "history", metadata_only: true, total, matching, page, pages, size, agent, issue,
        issues, issue_options_truncated: issueRows.length > 200, coverage: report,
        events: merged.slice((page - 1) * size, page * size).map((item) => item.event),
      };
    }

    const pages = Math.max(1, Math.ceil(dbMatching / size));
    const page = Math.min(Math.max(Number.parseInt(params.get("page") ?? "1", 10) || 1, 1), pages);
    // Select the bounded identities first. Do not materialize all metadata columns of
    // every skipped row on deep pages; the outer order preserves timestamp/ID ties.
    const rows = this.db.prepare(`SELECT id,at,agent,sender,recipient,model,kind,issue,role,tokens
      FROM log_history_events WHERE id IN (SELECT id FROM log_history_events WHERE ${where}
        ORDER BY epoch_ms DESC,id DESC LIMIT ? OFFSET ?) ORDER BY epoch_ms DESC,id DESC`).all(...values, size, (page - 1) * size);
    return { available: true, scope: "history", metadata_only: true, total: report.events, matching: dbMatching, page, pages, size, agent, issue,
      issues, issue_options_truncated: issueRows.length > 200,
      coverage: report,
      events: rows.map((row) => ({ id: row.id, time: row.at, agent: row.agent, sender: row.sender, recipient: row.recipient,
        model: row.model, event: row.kind, issue: row.issue, issue_via: row.issue === null ? null : "branch", role: row.role,
        tokens: row.tokens ? JSON.parse(row.tokens) : null, file: null, metadata_only: true })) };
  }

  usageBetween(since, until) {
    const first = Date.parse(since), last = until.getTime();
    if (!Number.isFinite(first) || !Number.isFinite(last) || first > last) return null;
    const rows = this.db.prepare(`SELECT agent,count(*) events,sum(prompt) prompts,sum(counted) tokens,
      sum(answer AND counted IS NULL) missing FROM log_history_events
      WHERE active=1 AND epoch_ms>? AND epoch_ms<=? GROUP BY agent`).all(first, last);
    const tokens = { claude: 0, codex: 0, ollama: 0 };
    const missingUsage = {};
    for (const row of rows) if (row.agent in tokens) {
      tokens[row.agent] = row.tokens;
      if (row.missing) missingUsage[row.agent] = row.missing;
    }
    return { prompts: rows.reduce((n, row) => n + row.prompts, 0), log_events: rows.reduce((n, row) => n + row.events, 0), tokens, missing_usage: missingUsage };
  }

  *metadata() {
    for (const row of this.db.prepare("SELECT * FROM log_history_events WHERE active=1 ORDER BY epoch_ms,id").iterate()) {
      yield { id: row.id, time: row.at, sender: row.sender, recipient: row.recipient, model: row.model, event: row.kind,
        issue: row.issue, session: row.session, thread: row.thread, pr: row.pr, head_sha: row.head_sha, role: row.role,
        tokens: row.tokens ? JSON.parse(row.tokens) : null };
    }
  }

  usage(pulls = []) {
    const generation = this.state().generation;
    const mapping = JSON.stringify(pulls.map(({ number, closes, refs, head_ref }) => ({ number, closes, refs, head_ref })));
    if (this.usageCache?.generation === generation && this.usageCache.mapping === mapping) return this.usageCache.value;
    // Iterator avoids materializing raw archival rows or bodies; the existing metric rules remain shared.
    const store = this;
    const issueByPr = new Map(pulls.map((pull) => [pull.number, issueOfPull(pull)]));
    function* attributed() {
      for (const event of store.metadata()) {
        const inferred = issueByPr.get(event.pr);
        yield event.issue !== null ? { ...event, issue_via: "branch" } : inferred ? { ...event, issue: inferred, issue_via: "pr" } : { ...event, issue_via: null };
      }
    }
    const value = aggregateUsage(attributed());
    this.usageCache = { generation, mapping, value };
    return value;
  }
}
