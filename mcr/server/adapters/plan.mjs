// Reader for the plan (R-51-08, catalog Q-PLAN, K-03): sprints and releases from plan/README.md,
// AK identifiers per backlog document. Reads only plan/**/*.md with a size limit.
import { publicError, sourceError } from "../errors.mjs";
import { listDirectories, listMarkdown, readLimited } from "./files.mjs";

const MAX_BYTES = 256 * 1024;
const MAX_DOCUMENTS = 80;

function cells(line) {
  return line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((cell) => cell.trim());
}

// tableAfter reads the first Markdown table after a heading `## <title>`.
export function tableAfter(markdown, title) {
  const lines = markdown.split("\n");
  const start = lines.findIndex((line) => line.trim() === `## ${title}`);
  if (start < 0) return null;
  const rows = [];
  for (const line of lines.slice(start + 1)) {
    if (line.startsWith("## ")) break;
    if (line.trim().startsWith("|")) rows.push(cells(line));
    else if (rows.length > 0) break;
  }
  return rows.length >= 2 ? { header: rows[0], rows: rows.slice(2) } : null;
}

const stripMarkup = (text) => text.replace(/\*\*/g, "").replace(/`/g, "");

// documentRefs extracts the references from the backlog cell: complete files (`dir/NN-name.md`, `NN-name.md`) and
// ranges (`dir/NN…MM`). Everything else in the cell (explanations, other paths) is ignored.
export function documentRefs(cell) {
  const refs = [];
  for (const [, token] of cell.matchAll(/`([^`]+)`/g)) {
    const file = token.match(/^(?:([0-9]{2}-[a-z0-9-]+)\/)?([0-9]{2}-[a-z0-9-]+\.md)$/);
    if (file) {
      refs.push({ folder: file[1] ?? null, file: file[2] });
      continue;
    }
    const range = token.match(/^(?:([0-9]{2}-[a-z0-9-]+)\/)?([0-9]{2})(?:…|\.\.\.)([0-9]{2})$/);
    if (range) refs.push({ folder: range[1] ?? null, from: range[2], to: range[3] });
  }
  return refs;
}

// The sentence under the Sprints table, e.g. "Releases follow Git Flow: `v0.1.0` after sprint 2 (visible website), ...".
export function parseReleases(markdown) {
  const releases = [];
  for (const match of markdown.matchAll(/`(v\d+\.\d+\.\d+)`\s+after\s+sprint\s+(\d+)(?:\s*\(([^)]*)\))?/gi)) {
    releases.push({ release: match[1], after_sprint: Number(match[2]), note: match[3]?.trim() || null });
  }
  return releases;
}

// The release table (`## Releases`: Release | Goal | Milestone | Status) is the plan of record since #499. Rows keep the
// shape of the legacy sprint rows (number null, the version as label) so progress and release joins stay one code path.
const RELEASE_STATUS = { released: "completed", active: "active", planned: "planned" };
const unlink = (text) => stripMarkup(text ?? "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").trim();
function parseReleaseTable(table) {
  const [releaseColumn, goalColumn, milestoneColumn, statusColumn] = ["Release", "Goal", "Milestone", "Status"].map((name) => table.header.indexOf(name));
  if ([releaseColumn, goalColumn, statusColumn].some((index) => index < 0)) throw sourceError("FORMAT", "Table \"Releases\" needs the columns Release, Goal and Status");
  const sprints = table.rows.map((row) => {
    const release = unlink(row[releaseColumn]);
    const status = unlink(row[statusColumn]).toLowerCase();
    if (!/^v\d+\.\d+\.\d+$/.test(release)) throw sourceError("FORMAT", `Release "${release}" in plan/README.md must be vX.Y.Z`);
    if (!(status in RELEASE_STATUS)) throw sourceError("FORMAT", `Release ${release} has status "${status}"; expected released, active or planned`);
    return { sprint: release, number: null, goal: unlink(row[goalColumn]), backlog: "", refs: [], release, state: RELEASE_STATUS[status], plan_status: status,
      milestone_link: milestoneColumn < 0 ? null : /\]\(([^)]*)\)/.exec(row[milestoneColumn] ?? "")?.[1] ?? null };
  });
  if (sprints.filter((s) => s.state === "active").length !== 1) throw sourceError("FORMAT", "The Releases table must have exactly one active release");
  if (new Set(sprints.map((s) => s.release)).size !== sprints.length) throw sourceError("FORMAT", "Release rows must be unique");
  const releases = sprints.map((s) => ({ release: s.release, status: s.plan_status, after_sprint: null, note: null }));
  return { sprints, releases, releases_unknown_reason: null };
}

export function parsePlanReadme(markdown) {
  const releaseTable = tableAfter(markdown, "Releases");
  if (releaseTable) return parseReleaseTable(releaseTable);
  const table = tableAfter(markdown, "Sprints");
  if (!table) throw sourceError("FORMAT", "Table \"Releases\" in plan/README.md missing");
  const releaseColumn = table.header.indexOf("Release");
  const stateColumn = table.header.indexOf("State");
  if ((releaseColumn < 0) !== (stateColumn < 0)) throw sourceError("FORMAT", "Release and State columns must be maintained together");
  const sprints = table.rows.map((row) => {
    const [sprint, goal, backlog] = row;
    const stateDetail = stateColumn < 0 ? null : stripMarkup(row[stateColumn] ?? "").trim();
    const statePrefix = /^(completed|done|active|planned)(?=$|,)/.exec(stateDetail ?? "")?.[1];
    const state = statePrefix === "done" ? "completed" : statePrefix ?? stateDetail;
    return {
      sprint: sprint ?? "",
      number: /^\d+$/.test(sprint ?? "") ? Number(sprint) : null,
      goal: stripMarkup(goal ?? ""),
      backlog: stripMarkup(backlog ?? ""),
      refs: documentRefs(backlog ?? ""),
      release: releaseColumn < 0 ? null : stripMarkup(row[releaseColumn] ?? "").trim().replace(/^—$/, "") || null,
      state,
      ...(stateDetail !== state ? { state_detail: stateDetail } : {}),
    };
  });
  if (stateColumn >= 0 && (sprints.some((s) => !["completed", "active", "planned"].includes(s.state)) || sprints.filter((s) => s.state === "active").length !== 1)) {
    throw sourceError("FORMAT", "The Sprints table must have exactly one active sprint and valid State values");
  }
  if (sprints.some((s) => (s.release !== null && !/^v\d+\.\d+\.\d+$/.test(s.release)) || (s.state === "active" && (s.number === null || s.release === null)))) {
    throw sourceError("FORMAT", "Every active sprint needs a number and a Release version vX.Y.Z");
  }
  const mapped = sprints.filter((s) => s.release);
  if (stateColumn >= 0 && (new Set(sprints.map((s) => s.sprint)).size !== sprints.length || new Set(mapped.map((s) => s.release)).size !== mapped.length)) {
    throw sourceError("FORMAT", "Sprint labels and release mappings must be unique");
  }
  const explicit = sprints.filter((s) => s.release).map((s) => ({ release: s.release, after_sprint: s.number ?? s.sprint, note: null }));
  const releases = [...explicit, ...parseReleases(markdown).filter((r) => !explicit.some((e) => e.release === r.release))];
  return {
    sprints,
    releases: releases.length > 0 ? releases : null,
    releases_unknown_reason: releases.length > 0 ? null : "plan/README.md names no release (expected: `vX.Y.Z` after sprint N)",
  };
}

export function acceptanceIds(markdown) {
  const ids = [];
  for (const match of markdown.matchAll(/^- \*\*(AK-\d+-\d+)(\s*\(Release\))?\*\*/gm)) ids.push({ id: match[1], release: Boolean(match[2]) });
  return ids;
}

// resolveDocuments turns the references into paths relative to plan/ (`10-foundation/11-backend-init.md`).
// A missing folder is derived from the tens digit (94 → 90-reference); ranges are expanded from the folder listing.
function resolveDocuments(root, sprints) {
  const folders = listDirectories(root, "plan") ?? [];
  const folderOf = (digits) => folders.find((name) => name.startsWith(`${digits[0]}0-`)) ?? null;
  const documents = [];
  for (const sprint of sprints) {
    sprint.documents = [];
    for (const ref of sprint.refs) {
      let found = [];
      if (ref.file) {
        const folder = ref.folder ?? folderOf(ref.file);
        if (folder) found = [`${folder}/${ref.file}`];
      } else {
        const folder = ref.folder ?? folderOf(ref.from);
        const names = folder ? listMarkdown(root, `plan/${folder}`) ?? [] : [];
        found = names.filter((name) => name.slice(0, 2) >= ref.from && name.slice(0, 2) <= ref.to).map((name) => `${folder}/${name}`);
      }
      for (const path of found) if (!sprint.documents.includes(path)) sprint.documents.push(path);
    }
    delete sprint.refs;
    documents.push(...sprint.documents);
  }
  return [...new Set(documents)];
}

export function createPlanAdapter({ root }) {
  return {
    id: "plan",
    async run() {
      const readme = readLimited(root, "plan/README.md", MAX_BYTES);
      if (readme === null) throw sourceError("MISSING", "plan/README.md missing");
      const { sprints, releases, releases_unknown_reason } = parsePlanReadme(readme);
      const notes = [];
      let changelog = null;
      let changelog_reason = null;
      try {
        const content = readLimited(root, "CHANGELOG.md", MAX_BYTES);
        if (content === null) changelog_reason = "file missing: CHANGELOG.md";
        else changelog = [...content.matchAll(/^## \[v?(\d+\.\d+\.\d+)\](?: - (\d{4}-\d{2}-\d{2}))?/gm)].map((m) => ({ release: `v${m[1]}`, date: m[2] ?? null }));
      } catch (error) { changelog_reason = publicError(error).message; }
      const documents = resolveDocuments(root, sprints);
      const acceptance = {};
      for (const doc of documents.slice(0, MAX_DOCUMENTS)) {
        try {
          const text = readLimited(root, `plan/${doc}`, MAX_BYTES);
          acceptance[doc] = text === null ? null : acceptanceIds(text);
          if (text === null) notes.push(`plan/${doc} missing`);
        } catch (error) {
          acceptance[doc] = null;
          notes.push(`plan/${doc}: ${publicError(error).message}`);
        }
      }
      if (documents.length > MAX_DOCUMENTS) notes.push(`only ${MAX_DOCUMENTS} backlog documents read`);
      return { data: { sprints, releases, releases_unknown_reason, acceptance, changelog, changelog_reason }, partial: notes.length > 0, notes };
    },
  };
}
