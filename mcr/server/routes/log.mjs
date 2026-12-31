// Log routes (R-51-17): the log page by page and one message by its event ID. Transport, host check and security
// headers stay in http.mjs; this module only decides what a request returns. The file of a message always comes from
// the listed event, never from the request.

import { agentOf } from "../metrics/usage.mjs";
import { conversationOrder } from "../log-conversations.mjs";

import { logPageSize } from "../log-page-size.mjs";
export { LOG_PAGE_SIZE } from "../log-page-size.mjs";
const AGENTS = new Set(["all", "human", "claude", "codex", "agy", "ollama", "other"]);
const MESSAGE_PATH = /^\/api\/log\/([0-9a-f]{24})$/;

const PUBLIC_TOKEN_KEYS = ["input", "output", "cache_read", "cache_creation", "cached_input", "reasoning_output", "total"];

function publicTokens(tokens) {
  if (!tokens || typeof tokens !== "object") return null;
  const out = {};
  for (const key of PUBLIC_TOKEN_KEYS) {
    if (Number.isFinite(tokens[key])) out[key] = tokens[key];
  }
  return Object.keys(out).length > 0 ? out : null;
}

function publicConversation(link) {
  if (!link || typeof link !== "object") return undefined;
  const out = {
    depth: Number.isInteger(link.depth) ? link.depth : 0,
    parent_id: typeof link.parent_id === "string" ? link.parent_id : null,
    relation: typeof link.relation === "string" ? link.relation : null,
  };
  if (Number.isInteger(link.parent_page)) out.parent_page = link.parent_page;
  if (link.outside_filter === true) out.outside_filter = true;
  if (link.next_child && typeof link.next_child === "object") {
    out.next_child = {
      id: typeof link.next_child.id === "string" ? link.next_child.id : null,
      page: Number.isInteger(link.next_child.page) ? link.next_child.page : null,
    };
  }
  return out;
}

// publicEvent: explicit allowlist of log/session fields the browser gets; `file` keeps only the name, never a
// directory, and internal generation identifiers (request_id, cascade_id, step) or arbitrary properties never pass.
export function publicEvent(event) {
  const out = {
    id: event.id ?? null,
    file: typeof event.file === "string" ? event.file.split("/").pop() : null,
    time: event.time ?? null,
    sender: event.sender ?? null,
    recipient: event.recipient ?? null,
    model: event.model ?? null,
    event: event.event ?? null,
    issue: event.issue ?? null,
    role: event.role ?? null,
    tokens: publicTokens(event.tokens),
  };
  if (event.agent !== undefined) out.agent = event.agent;
  if (event.time_known !== undefined) out.time_known = Boolean(event.time_known);
  if (event.issue_via !== undefined) out.issue_via = event.issue_via;
  if (event.started_at !== undefined) out.started_at = event.started_at;
  if (event.ended_at !== undefined) out.ended_at = event.ended_at;
  if (event.metadata_only !== undefined) out.metadata_only = Boolean(event.metadata_only);
  if (event.session !== undefined) out.session = event.session;
  if (event.turn !== undefined) out.turn = event.turn;
  if (event.seq !== undefined) out.seq = event.seq;
  if (event.thread !== undefined) out.thread = event.thread;
  if (event.pr !== undefined) out.pr = event.pr;
  if (event.head_sha !== undefined) out.head_sha = event.head_sha;
  if (event.verdict !== undefined) out.verdict = event.verdict;
  if (event.reviewed_at !== undefined) out.reviewed_at = event.reviewed_at;
  if (event.answers !== undefined) out.answers = event.answers;
  if (event.parent_request !== undefined) out.parent_request = event.parent_request;
  if (event.parent_session !== undefined) out.parent_session = event.parent_session;
  if (event.child_thread !== undefined) out.child_thread = event.child_thread;
  if (event.conversation !== undefined) out.conversation = publicConversation(event.conversation);
  return out;
}

const newestFirst = (events) =>
  events
    .slice()
    .reverse()
    // Entries without a known time belong at the end, not at the beginning.
    .sort((a, b) => Number(Boolean(b.time)) - Number(Boolean(a.time)));

// logPage pages the log newest first: `page` from 1, filters `agent` and `issue` (all, none or a number); invalid
// filters fall back to all instead of failing, the page is clamped to the last one.
export function logPage(events, params) {
  const size = logPageSize(params);
  if (!events) return { available: false, total: null, page: 1, pages: 0, size, events: [] };
  const agent = AGENTS.has(params.get("agent")) ? params.get("agent") : "all";
  const rawIssue = params.get("issue") ?? "all";
  const issue = rawIssue === "none" || /^\d{1,9}$/.test(rawIssue) ? rawIssue : "all";
  const issues = [...new Set(events.map((e) => e.issue ?? "none"))].sort((a, b) => (a === "none" ? 1 : b === "none" ? -1 : b - a));
  const conversations = params.get("scope") === "conversations";
  const matchesAgent = (e) => agent === "all" || e.agent === agent ||
    (conversations && ["prompt", "subagent-prompt"].includes(e.event) && agentOf(e.recipient, e.model, e.sender) === agent);
  const all = newestFirst(events);
  // Resolve links against the whole window. A filter must never turn two possible parents into one.
  const source = conversations ? conversationOrder(all) : all;
  const ordered = source.filter((event) =>
    matchesAgent(event) && (issue === "all" || String(event.issue ?? "none") === issue));
  const pages = Math.max(1, Math.ceil(ordered.length / size));
  const page = Math.min(Math.max(Number.parseInt(params.get("page") ?? "1", 10) || 1, 1), pages);
  const visible = ordered.slice((page - 1) * size, page * size).map(publicEvent);
  if (conversations) {
    const positions = new Map(ordered.map((entry, index) => [entry.id, Math.floor(index / size) + 1]));
    const onPage = new Map(visible.map((entry) => [entry.id, entry]));
    const externalParents = new Map();
    for (const entry of visible) {
      const link = entry.conversation;
      const parentPage = positions.get(link.parent_id);
      if (link.parent_id && !parentPage) {
        entry.conversation = {
          depth: link.depth,
          parent_id: link.parent_id,
          relation: "Parent outside filter",
          outside_filter: true,
        };
        if (!externalParents.has(link.parent_id)) externalParents.set(link.parent_id, []);
        externalParents.get(link.parent_id).push(entry.conversation);
      } else if (parentPage && parentPage !== page) {
        link.parent_page = parentPage;
      }
    }
    if (externalParents.size) source.forEach((entry, index) => {
      for (const link of externalParents.get(entry.id) ?? []) link.parent_page = Math.floor(index / size) + 1;
    });
    for (const entry of ordered) {
      const parent = onPage.get(entry.conversation.parent_id);
      if (!parent || onPage.has(entry.id) || parent.conversation.next_child) continue;
      parent.conversation.next_child = { id: entry.id, page: positions.get(entry.id) };
    }
  }
  return { available: true, total: events.length, matching: ordered.length, page, pages, size, agent, issue, issues, events: visible };
}

// createLogRoutes binds the event source, the message reader and the redaction (required with a reader). `handle` returns { status, body } for
// a log path and null for any other path.
export function createLogRoutes({ events, historyPage = null, readMessage = null, redact = null }) {
  // A reader without redaction would deliver secrets and host paths: refuse the combination instead of a silent pass.
  if (readMessage && typeof redact !== "function") throw new TypeError("A log message reader needs a redaction");
  async function message(id) {
    const event = events()?.find((entry) => entry.id === id);
    if (!event || !event.file || !readMessage) return { status: 404, body: { error: "Log entry unknown" } };
    try {
      const { markdown, truncated, bytes } = await readMessage(event.file);
      // Fail-closed: a message the redaction cannot finish is withheld, never delivered raw.
      const { text, withheld } = redact(markdown);
      return { status: 200, body: { event: publicEvent(event), markdown: text, withheld, truncated, bytes } };
    } catch (error) {
      return error.code === "ENOENT" ? { status: 404, body: { error: "Log entry no longer present" } } : { status: 422, body: { error: "Log entry not readable" } };
    }
  }
  return {
    async handle(path, params) {
      if (path === "/api/log") {
        if (params.get("scope") === "history" && historyPage) {
          const page = historyPage(params);
          return {
            status: 200,
            body: page && typeof page === "object"
              ? { ...page, events: Array.isArray(page.events) ? page.events.map(publicEvent) : [] }
              : page,
          };
        }
        return { status: 200, body: logPage(events(), params) };
      }
      const match = MESSAGE_PATH.exec(path);
      return match ? message(match[1]) : null;
    },
  };
}
