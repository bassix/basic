// State tags (issue #46): one tone map for every state the views show, so the same state looks the same in every
// table. A tag always carries its text; the color only supports it (DESIGN.md, "Status always has text").

import { el } from "./dom.js";

// TONES: state value → [label, tone]. Tones: success, info, merged, warning, danger, neutral.
const TONES = {
  // Issues, PRs, milestones
  open: ["open", "info"],
  closed: ["closed", "neutral"],
  merged: ["merged", "merged"],
  closed_unmerged: ["closed, not merged", "warning"],
  active: ["active", "info"],
  planned: ["planned", "neutral"],
  conflict: ["conflict", "danger"],
  published: ["published", "success"],
  unpublished: ["unpublished", "neutral"],
  draft: ["draft", "neutral"],
  prerelease: ["pre-release", "info"],
  recorded: ["recorded", "neutral"],
  historical: ["historical comparison", "neutral"],
  complete: ["complete", "neutral"],
  incomplete: ["incomplete", "warning"],
  decided: ["decided", "success"],
  not_approved: ["not approved", "neutral"],
  // Effective review
  approved: ["approved", "success"],
  changes_requested: ["changes requested", "danger"],
  invalidated: ["approval invalidated (old head)", "warning"],
  commented: ["commented only", "neutral"],
  none: ["no review", "neutral"],
  // Checks and runs
  success: ["success", "success"],
  failure: ["failure", "danger"],
  cancelled: ["cancelled", "neutral"],
  skipped: ["skipped", "neutral"],
  running: ["running", "info"],
  // Workbench tasks
  finalizing: ["saving result", "warning"],
  succeeded: ["succeeded", "success"],
  failed: ["failed", "danger"],
  timeout: ["time limit", "danger"],
  queued: ["queued", "info"],
  waiting: ["waiting", "info"],
  completed: ["completed", "neutral"],
  in_progress: ["in progress", "info"],
  red: ["red", "danger"],
  mixed: ["mixed", "warning"],
  no_evidence: ["no evidence", "neutral"],
  present_green_required_unknown: ["present green, required rules not collected", "warning"],
  green: ["green", "success"],
  // Decisions
  implemented: ["implemented", "success"],
  unclear: ["unclear", "warning"],
  // Guideline
  within: ["within", "success"],
  above: ["above", "warning"],
  at_least: ["at least this much, incomplete", "warning"],
  // Sources
  fresh: ["current", "success"],
  partial: ["partial", "warning"],
  stale: ["stale", "danger"],
  unavailable: ["unavailable", "neutral"],
  connected: ["connected", "success"],
  not_connected: ["not connected", "neutral"],
  // Issue kinds
  feature: ["feature", "neutral"],
  bug: ["bug", "danger"],
  decision: ["decision", "info"],
  lesson: ["lesson", "neutral"],
  release: ["release", "merged"],
  side: ["side package", "neutral"],
  sprint: ["sprint", "info"],
  other: ["other", "neutral"],
  unknown: ["unknown", "neutral"],
};

// stateTag renders a state as a tag; `label` overrides the text, `suffix` adds detail (e.g. a reviewer), `tone`
// overrides the tone for states that have no entry of their own.
// stateLabel: the text of a state as every tag shows it.
export const stateLabel = (value) => TONES[value]?.[0] ?? String(value ?? "unknown");

export function stateTag(value, { label, suffix = "", title, tone } = {}) {
  const [text, own] = TONES[value] ?? [value ?? "unknown", "neutral"];
  return el("span", { className: `tag tone-${tone ?? own}`, text: `${label ?? text}${suffix}`, attrs: title ? { title } : {} });
}

// pullStateTag: a closed PR without merge is "closed, not merged", never just "closed".
export const pullStateTag = (state, options = {}) => stateTag(state === "closed" ? "closed_unmerged" : state, options);
