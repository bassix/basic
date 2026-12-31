const KINDS = new Set(["issues", "pulls", "signals", "sprints", "releases", "milestones", "runs", "tasks", "usage", "retros", "lessons", "decisions", "effort"]);
const VERSIONED = new Set(["releases", "sprints", "milestones"]);
const COMMON = new Set(["q", "page", "size", "sort", "direction"]);
const STATES = new Set(["open", "closed", "merged", "active", "planned", "completed", "conflict", "draft", "prerelease", "published", "unpublished", "success", "failure", "cancelled", "skipped", "running", "finalizing", "queued", "waiting", "in_progress", "unknown", "succeeded", "failed", "timeout", "historical", "recorded", "partial", "complete", "incomplete", "decided", "unclear", "not_approved", "approved", "obsolete"]);
const CATEGORIES = new Set(["all", "conversation", "review", "ci", "issue"]);
const ACTORS = new Set(["all", "human", "claude", "codex", "ollama", "gitea", "other"]);
const SOURCES = new Set(["all", "gitea", "ailog"]);
const SORT_COLUMNS = { updated: "at_ms", number: "number", title: "title" };
const PRINTABLE_CONTROL = /[\p{Cc}\p{Cs}]/u;

function queryError() {
  const error = new Error("Invalid query parameters");
  error.code = "QUERY_PARAMETER";
  return error;
}

function one(params, key, fallback) {
  const values = params.getAll(key);
  if (values.length > 1) throw queryError();
  return values.length ? values[0] : fallback;
}

function integer(value, min, max) {
  if (!/^[1-9][0-9]*$/.test(value)) throw queryError();
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < min || number > max) throw queryError();
  return number;
}

function choice(value, allowed) {
  if (!allowed.has(value)) throw queryError();
  return value;
}

export function parseListQuery(kind, params) {
  if (!KINDS.has(kind) || !(params instanceof URLSearchParams)) throw queryError();
  const allowed = new Set(COMMON);
  if (kind === "signals") for (const key of ["category", "actor", "source"]) allowed.add(key);
  else allowed.add("state");
  if (kind === "issues") for (const key of ["milestone", "label"]) allowed.add(key);
  if (kind === "tasks") allowed.add("agent");
  for (const key of params.keys()) if (!allowed.has(key)) throw queryError();

  const q = one(params, "q", "");
  if (Array.from(q).length > 120 || PRINTABLE_CONTROL.test(q)) throw queryError();
  const page = integer(one(params, "page", "1"), 1, 1_000_000);
  const size = integer(one(params, "size", "20"), 1, 100);
  const sort = choice(one(params, "sort", VERSIONED.has(kind) ? "version" : "updated"), kind === "signals" ? new Set(["updated", "title"]) : new Set(["updated", "number", "title", ...(VERSIONED.has(kind) ? ["version"] : [])]));
  const direction = choice(one(params, "direction", "desc"), new Set(["asc", "desc"]));
  const query = { q, page, size, sort, direction };

  if (kind === "signals") {
    query.category = choice(one(params, "category", "all"), CATEGORIES);
    query.actor = choice(one(params, "actor", "all"), ACTORS);
    query.source = choice(one(params, "source", "all"), SOURCES);
  } else {
    const state = params.getAll("state");
    if (state.some((value) => !STATES.has(value))) throw queryError();
    query.state = [...new Set(state)];
    if (kind === "issues") for (const key of ["milestone", "label"]) {
      const value = one(params, key, "");
      if (Array.from(value).length > 120 || PRINTABLE_CONTROL.test(value)) throw queryError();
      if (value) query[key] = value;
    }
    if (kind === "tasks") query.agent = choice(one(params, "agent", "all"), new Set(["all", "claude", "codex", "ollama"]));
  }
  return query;
}

function escapeLike(value) {
  return value.replace(/[\\%_]/g, "\\$&");
}

export function queryList(db, epoch, kind, query, project = ({ payload }) => JSON.parse(payload)) {
  if (!KINDS.has(kind)) throw queryError();
  const where = ["epoch = ?", "kind = ?"];
  const values = [epoch, kind];
  if (query.q) {
    const clauses = ["title LIKE ? ESCAPE '\\'"];
    values.push(`%${escapeLike(query.q)}%`);
    const number = query.q.match(/^#?([0-9]+)$/);
    if (number && Number.isSafeInteger(Number(number[1]))) {
      clauses.push("number = ?");
      values.push(Number(number[1]));
    }
    where.push(`(${clauses.join(" OR ")})`);
  }
  if (kind === "signals") {
    for (const [field, column] of [["category", "category"], ["actor", "actor"], ["source", "source"]]) {
      if (query[field] !== "all") {
        where.push(`${column} = ?`);
        values.push(query[field]);
      }
    }
  } else if (query.state?.length) {
    where.push(`status IN (${query.state.map(() => "?").join(",")})`);
    values.push(...query.state);
  }
  if (kind === "issues") {
    if (query.milestone) { where.push("json_extract(payload, '$.filters.milestone') = ?"); values.push(query.milestone); }
    if (query.label) { where.push("EXISTS (SELECT 1 FROM json_each(mcr_read_records.payload, '$.filters.labels') WHERE value = ?)"); values.push(query.label); }
  }

  const predicate = where.join(" AND ");
  const total = db.prepare("SELECT COUNT(*) AS count FROM mcr_read_records WHERE epoch = ? AND kind = ?").get(epoch, kind).count;
  const matching = db.prepare(`SELECT COUNT(*) AS count FROM mcr_read_records WHERE ${predicate}`).get(...values).count;
  const pages = Math.ceil(matching / query.size);
  const page = pages ? Math.min(query.page, pages) : 1;
  const offset = (page - 1) * query.size;
  const sortColumn = SORT_COLUMNS[query.sort] ?? "at_ms";
  const direction = query.direction === "asc" ? "ASC" : "DESC";
  const versionPart = index => `json_extract(payload, '$.version[${index}]')`;
  const ordering = query.sort === "version" && VERSIONED.has(kind)
    ? [`${versionPart(0)} IS NULL ASC`, ...[0, 1, 2].map(index => `${versionPart(index)} ${direction}`),
      `${versionPart(3)} IS NULL ${direction}`, `${versionPart(3)} ${direction}`].join(", ")
    : `${sortColumn} ${direction}`;
  const rows = db.prepare(`SELECT id,number,status,title,at,category,actor,source,payload FROM mcr_read_records WHERE ${predicate} ORDER BY ${ordering}, id ASC LIMIT ? OFFSET ?`)
    .all(...values, query.size, offset);
  const { q, sort, direction: order, ...filters } = query;
  return {
    matching,
    total,
    pages,
    page,
    size: query.size,
    query: { q, sort, direction: order, ...filters },
    items: rows.map(project),
  };
}
