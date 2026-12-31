// Snapshot construction (plan/50-control-room/50-control-room.md, data contract; R-51-04). All views read this object;
// metrics come from pure functions (metrics/), identifiers from mcr/DATA-CATALOG.md.
import { createHash } from "node:crypto";
import { buildMetrics, giteaView } from "./metrics/index.mjs";
import { summaryOf } from "./metrics/project.mjs";
import { agentOf } from "./metrics/usage.mjs";

export const SCHEMA_VERSION = 1;
const MAX_EVENTS_IN_SNAPSHOT = 300;

// stableStringify sorts object keys so equal content yields the same hash.
export function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

export function hashOf(value) {
  return createHash("sha256").update(stableStringify(value)).digest("hex");
}

// buildContent produces the content without timestamps; it decides whether there is a new revision.
// notices reports limits that apply (data contract in 50, E-50-5); if there are none, the field is empty, never absent.
export function retentionNotices(retention) {
  const notices = [];
  // Fixed texts without changing numbers: otherwise every truncation would change the content and force a new revision with a new
  // truncation (review #14, round 2). The numbers are in the `freshness.retention` block.
  if (retention?.revisions_removed > 0) notices.push({ id: "retention-revisions", text: "History truncated: older revisions removed (limit 500 revisions or 14 days)" });
  if (retention?.events_rotated_total > 0) notices.push({ id: "retention-events", text: "Event list truncated: older events removed (limit 5000)" });
  return notices;
}

export function buildContent(states, now, retention = null, logHistory = null) {
  const data = Object.fromEntries([...states.values()].map((state) => [state.id, state.data]));
  const ailog = data.ailog;
  const sources = [...states.values()].map((state) => state.contentView(now));
  const archive = logHistory?.view(data.gitea, now, data.git?.first_committed_at) ?? null;
  const content = {
    schema_version: SCHEMA_VERSION,
    project: "basic",
    sources,
    local: data.git ?? null,
    objects: {
      log_events: ailog ? ailog.events.slice(-MAX_EVENTS_IN_SNAPSHOT).map((event) => ({ ...event, agent: agentOf(event.sender, event.model, event.recipient) })) : [],
      log_events_total: archive?.report.complete ? archive.report.events : ailog ? ailog.events.length : null,
      ...(archive ? { log_events_recent_total: ailog?.events.length ?? null, log_history: archive.report, ...(archive.tokenSources ? { token_sources: archive.tokenSources } : {}) } : {}),
      log_quality: ailog ? ailog.quality : null,
      plan: data.plan ?? null,
      retro: data.retro ?? null,
      stats: data.stats ?? null,
      gitea: giteaView(data.gitea),
    },
    metrics: buildMetrics(data, sources, now, archive),
    notices: retentionNotices(retention),
  };
  content.summary = summaryOf(content);
  return content;
}

// deltas (K-07) depend on the passing time, so they live here and not in the revision-forming content.
export function buildFreshness(states, now, cycle, retention = null, deltas = null) {
  return {
    cycle,
    retention,
    deltas,
    checked_at: now.toISOString(),
    sources: [...states.values()].map((state) => state.publicView(now)),
  };
}
