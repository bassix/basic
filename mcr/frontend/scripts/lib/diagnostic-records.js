// Current-source diagnosis. These projections never infer task revisions, permissions or approvals.
const value = input => input === null || input === undefined ? "Not recorded" : String(input);
const agentUsage = agent => !agent ? "Not recorded" : `${agent.tokens === null ? "Usage not reported" : `${agent.entries_without_usage ? "At least " : ""}${agent.tokens} tokens`} · ${agent.entries_with_usage} of ${agent.entries_with_usage + agent.entries_without_usage} answers with usage`;

// A compact content key, not a security token. Full source/date participate, including text
// beyond the list excerpt; duplicate occurrences remain separate rows without positional IDs.
function lessonKey(item) {
  let hash = 0xcbf29ce484222325n;
  for (const byte of new TextEncoder().encode(JSON.stringify([item.date ?? null, item.source]))) {
    hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 0x100000001b3n);
  }
  return hash.toString(16).padStart(16, "0");
}

export function diagnosticDetails(snapshot, kind, item) {
  const record = [...diagnosticRecords(snapshot, kind)].find(record => record.id === item.id);
  return record ? [["Evidence revision", `Details from collected snapshot ${snapshot?.revision}; the list updates separately.`], ...record.details]
    : [["Source unavailable", "This displayed record is no longer in the collected snapshot. Use Update list to see current records."]];
}

export function* diagnosticRecords(snapshot, kind) {
  const metrics = snapshot?.metrics ?? {}, gitea = snapshot?.objects?.gitea;
  if (kind === "usage") {
    const known = new Map((metrics["K-64"]?.value ?? []).map(item => [String(item.issue), item.in_gitea]));
    const issues = new Map((gitea?.issues ?? []).map(item => [String(item.number), item]));
    for (const [issue, data] of Object.entries(metrics["K-60"]?.value ?? {})) {
      const number = /^\d+$/.test(issue) ? Number(issue) : null;
      const agents = ["claude", "codex", "agy", "ollama"].map(name => [name, data.agents?.[name]]);
      yield { id: `usage:${issue}`, number, title: number ? `#${issue}${issues.has(issue) ? ` · ${issues.get(issue).title}` : known.get(issue) === false ? " · not in current Gitea inventory" : ""}` : "No issue attributed",
        state: agents.some(([, agent]) => agent?.entries_without_usage > 0) ? "partial" : "recorded",
        description: `${data.client_prompts} client prompts · ${data.sessions} sessions · ${data.active_minutes} agent minutes`,
        details: [...agents.map(([name, agent]) => [name, agentUsage(agent)]), ["Client prompts", data.client_prompts], ["Agent delegations", data.delegations], ["Active minutes", data.active_minutes], ["Sessions", data.sessions], ["Review threads", data.review_threads], ["Attribution", number ? known.get(issue) === false ? "Not in current Gitea inventory" : "Recorded issue identity" : "No issue was recorded; not inferred"]],
        target: number && known.get(issue) !== false ? { kind: "issue", number } : null };
    }
  } else if (kind === "retros") {
    for (const item of metrics["K-41"]?.value ?? []) yield { id: `retros:${item.issue}`, number: item.issue, title: `Retrospective #${item.issue}`, state: item.open_fields > 0 ? "incomplete" : "complete",
      description: `${item.file} · ${item.open_fields} open fields`, details: [["File", item.file], ["Open fields", item.open_fields]], target: { kind: "retro", number: item.issue } };
  } else if (kind === "lessons") {
    const occurrences = new Map();
    for (const [index, item] of (snapshot?.objects?.retro?.lessons ?? []).entries()) {
      const key = lessonKey(item), occurrence = (occurrences.get(key) ?? 0) + 1;
      occurrences.set(key, occurrence);
      yield { id: `lessons:${key}:${occurrence}`, number: index + 1, title: item.source, at: null,
        state: "recorded", description: `plan/01-lessons.md · ${value(item.date)}`, details: [["Date", item.date], ["Lesson and references", item.source], ["Source", "plan/01-lessons.md · From this project"]], target: null };
    }
  } else if (kind === "decisions") {
    for (const [metric, type] of [["K-11", "decision"], ["K-13", "approval"]]) for (const item of metrics[metric]?.value ?? []) yield {
      id: `decisions:${type}:${item.number}`, number: item.number, title: item.title, state: item.state,
      description: item.reason, progress: type === "decision" ? item.implementation : "Release approval evidence",
      details: [["Kind", type], ["State", item.state], ["Reason", item.reason], ["Implementation", item.implementation], ["Waiting hours", item.waiting_hours], ["Tag", item.tag],
        ["Provenance", item.provenance ? `${item.provenance.kind} · ${item.provenance.actor} · comment ${item.provenance.comment}` : "No qualifying provenance recorded"]],
      target: { kind: "issue", number: item.number, ...(item.provenance?.comment ? { comment: item.provenance.comment } : {}) } };
  } else if (kind === "effort") {
    for (const item of metrics["K-64"]?.value ?? []) yield { id: `effort:${item.issue}`, number: item.issue, title: item.title ?? `Issue #${item.issue}`, state: "historical",
      description: "Former 300-line / two-hour comparison; not a current PR limit.", progress: `${value(item.lines)} product lines · ${value(item.minutes)} minutes`,
      details: [["Issue", item.issue], ["Product lines", item.lines], ["Test lines", item.lines_tests], ["Documentation lines", item.lines_docs], ["Agent minutes", item.minutes], ["Reviews", item.reviews],
        ["Recorded tokens", item.tokens ? Object.entries(item.tokens).map(([name, count]) => `${name}: ${value(count)}`).join(" · ") : "Usage not reported"], ["Pull request", item.pull ? `#${item.pull.number} · ${item.pull.state}${item.pull.link === "refs" ? " (reference only)" : ""}` : "No PR recorded"]],
      target: item.in_gitea === false ? null : { kind: "issue", number: item.issue } };
  }
}
