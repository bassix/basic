// One evidence join for the SQLite projection and the on-demand view details.
// Values are plain text. Publication, tags, milestones and plan state remain independent.
const text = (value) => value === null || value === undefined ? "Not recorded" : String(value);
// Major-only and major.minor labels are common milestone shorthand. Build metadata never affects precedence.
const VERSION = /^v(0|[1-9]\d*)(?:\.(0|[1-9]\d*))?(?:\.(0|[1-9]\d*))?(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
function versionOf(label) {
  const match = VERSION.exec(label ?? "");
  if (!match) return null;
  const core = match.slice(1, 4).map(part => Number(part ?? 0));
  if (!core.every(Number.isSafeInteger)) return null;
  if (!match[4]) return core;
  const identifiers = match[4].split(".");
  if (identifiers.some(id => /^0\d+$/.test(id))) return null;
  // SQLite text ordering: numeric identifiers precede text and compare by length, then digits.
  const prerelease = identifiers.map(id => /^\d+$/.test(id) ? `0${String(id.length).padStart(6, "0")}${id}` : "1" + id).join("!");
  return [...core, prerelease];
}

function compareVersions(a, b) {
  const x = versionOf(a.number), y = versionOf(b.number);
  const core = x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
  if (core || x[3] === y[3]) return core;
  if (x[3] === undefined) return 1;
  if (y[3] === undefined) return -1;
  return x[3] > y[3] ? 1 : -1;
}

// releaseMilestones keeps only release milestones (vX.Y.Z) and the `backlog` container; retired sprint-NN and other legacy
// milestones stay in Gitea but are not listed. Order: the active release, the planned ones ascending, the released ones
// descending (newest first), then the backlog.
export function releaseMilestones(items) {
  const group = (item) => item.planned_state === "active" ? 0 : item.planned_state === "completed" || item.milestone?.state === "closed" ? 2 : 1;
  const releases = items.filter((item) => versionOf(item.number));
  const ordered = [0, 1, 2].flatMap((rank) => releases.filter((item) => group(item) === rank).sort((a, b) => rank === 2 ? compareVersions(b, a) : compareVersions(a, b)));
  return [...ordered, ...items.filter((item) => item.number === "backlog")];
}

export function* planningRecords(snapshot, kind) {
  const metrics = snapshot?.metrics ?? {}, gitea = snapshot?.objects?.gitea, plan = snapshot?.objects?.plan;
  if (kind === "sprints") {
    for (const [index, item] of releaseMilestones(metrics["K-05"]?.value ?? []).entries()) {
      const state = item.conflict ? "conflict" : item.planned_state ?? (item.milestone?.state === "closed" ? "completed" : "open");
      yield { id: `sprints:${item.number}`, title: item.label ?? String(item.number), number: index + 1, version: versionOf(item.number), state,
        description: item.goal, warning: item.conflict, progress: item.percent == null ? item.percent_reason : `${item.percent} %`,
        details: [["Goal", item.goal], ["Source", item.source], ["Conflict", item.conflict ?? "None recorded"], ...(item.table_update_pending ? [["Release table", item.table_update_pending]] : []),
          ["Milestone", item.milestone ? `${item.milestone.title} · ${item.milestone.state}` : "Missing"],
          ["Issues", `${item.sprint_label && !item.issues_listed_complete ? "At least " : ""}${item.closed} closed · ${item.open} open`],
          ["Closed with merged PR", item.closed_with_merged_pr ?? "Unavailable: issue or PR pagination incomplete"],
          ["Progress", item.percent == null ? item.percent_reason : `${item.percent} %`],
          ["Publication", item.published ? "Gitea release published; milestone state is independent" : item.publication_known ? "No publication in collected evidence" : "Publication evidence incomplete"],
          ["Backlog documents", (item.backlog ?? []).join(" · ")]], target: null };
    }
  } else if (kind === "releases") {
    const planned = metrics["K-03"]?.value?.releases ?? [], publications = gitea?.releases ?? [], tags = gitea?.tags ?? [];
    const milestones = (gitea?.milestones ?? []).filter(item => versionOf(item.title));
    const changelog = plan?.changelog ?? [];
    const absent = (key, fallback) => gitea?.parts_failed?.[key]?.message ?? (!gitea || gitea[key] == null ? `Gitea ${key} not collected` : gitea.truncated?.includes(key) ? `${key} pagination incomplete; absence not established` : fallback);
    const names = new Set([...planned.map(item => item.release), ...publications.map(item => item.tag), ...tags.map(item => item.name), ...milestones.map(item => item.title), ...changelog.map(item => item.release)]);
    for (const name of names) {
      if (typeof name !== "string") continue;
      const release = publications.find(item => item.tag === name), tag = tags.find(item => item.name === name), milestone = milestones.find(item => item.title === name), entry = changelog.find(item => item.release === name), position = planned.find(item => item.release === name);
      const publication = release ? `${release.draft ? "Draft" : release.prerelease ? "Pre-release" : "Published"} · ${text(release.published_at)}` : absent("releases", tag ? "Tag only; no published release entry" : "Not published");
      const publicationKnown = Array.isArray(gitea?.releases) && !gitea.parts_failed?.releases && !gitea.truncated?.includes("releases");
      yield { id: `releases:${name}`, title: name, state: release ? release.draft ? "draft" : release.prerelease ? "prerelease" : "published" : publicationKnown ? "unpublished" : "unknown",
        version: versionOf(name), at: release?.published_at ?? null,
        description: publication, progress: milestone ? `${milestone.open_issues} open · ${milestone.closed_issues} closed` : absent("milestones", "No milestone"),
        details: [["Planned", position ? position.status ? `Plan status: ${position.status}` : `${/^\d+[a-z]?$/i.test(String(position.after_sprint)) ? `After plan sprint ${position.after_sprint}` : position.after_sprint}${position.note ? ` · ${position.note}` : ""}` : plan ? "No plan entry" : "Plan not collected"],
          ["Gitea publication", publication], ["Tag", tag ? tag.sha ?? "Tag exists; API supplied no commit SHA" : absent("tags", "No tag")],
          ["Milestone", milestone ? `${milestone.title} · ${milestone.state}` : absent("milestones", "No milestone")],
          ["CHANGELOG.md", entry ? entry.date ?? "Undated entry" : plan ? plan.changelog_reason ?? "No entry" : "CHANGELOG.md not collected"]],
        target: release ? { kind: "release", tag: name } : null };
    }
  } else if (kind === "milestones") {
    for (const item of gitea?.milestones ?? []) yield { id: `milestones:${item.id}`, number: item.id, title: item.title, version: versionOf(item.title), state: item.state,
      description: `${item.open_issues} open · ${item.closed_issues} closed`, at: item.due_on,
      details: [["Kind", /^sprint-\d+$/i.test(item.title) ? "Sprint" : versionOf(item.title) ? "Release" : "Other"], ["State", item.state], ["Open issues", item.open_issues], ["Closed issues", item.closed_issues], ["Due", item.due_on]], target: null };
  } else if (kind === "runs") {
    for (const item of gitea?.runs ?? []) yield { id: `runs:${item.id}`, number: item.id, title: item.title ?? `Run ${item.id}`, state: item.conclusion ?? item.status ?? "unknown", at: item.started_at,
      description: `${item.workflow ?? "Workflow not recorded"} · ${item.branch ?? "Branch not recorded"}`,
      details: [["Workflow", item.workflow], ["Event", item.event], ["Head", item.head_sha], ["Branch", item.branch], ["Status", item.status], ["Result", item.conclusion], ["Started", item.started_at]], target: { kind: "run", id: String(item.id) } };
  }
}

export function detailEntries(record) {
  return (record?.details ?? []).map(([label, value]) => [label, text(value)]);
}
