import { paginator, pagingPreferences } from "../lib/list-paging.js";
import { historyCoverageSummary, renderHistoryCoverage } from "../lib/history-coverage.js";
// Activity (R-51-17): the log page by page, newest first, with filters by agent and issue; a click opens the message.
// Filter and page live in `ui`; a new revision reloads the current page, so the list follows the log without jumping
// back to page 1. A response that arrives after a newer request is dropped.
import { fetchLogPage } from "../lib/api.js";
import { el, keepScroll, selectChip, setText } from "../lib/dom.js";
import { giteaLink } from "../lib/gitea.js";
import { formatNumber, formatTime } from "../lib/format.js";

const AGENT_LABELS = { human: "Human", claude: "Claude", codex: "Codex", agy: "agy (Gemini)", ollama: "Local AI", other: "Other" };

function entryButton(entry) {
  const originNote = entry.role === "gpu-dispatch" && entry.event === "prompt" && !entry.parent_request
    ? "Starting request not recorded" : entry.role === "gpu-development" ? "GPU run metadata" : null;
  const issue = entry.issue ? `#${entry.issue}${entry.issue_via === "pr" ? " (via PR)" : ""}` : "no issue";
  const sessionSpan = entry.event === "session" && entry.started_at && entry.ended_at
    ? `${formatTime(entry.started_at, true)}–${formatTime(entry.ended_at, true)}`
    : null;
  const sessionTokens = entry.event === "session" && entry.tokens
    ? `${formatNumber(entry.tokens.total ?? 0)} tokens${Number.isFinite(entry.tokens.cache_read) ? ` · ${formatNumber(entry.tokens.cache_read)} cached` : ""}`
    : null;
  return el(entry.metadata_only ? "div" : "button", { className: `log-entry ${entry.agent ?? "other"}${entry.metadata_only ? " metadata-only" : ""}`, attrs: entry.metadata_only ? { "data-key": entry.id } : { type: "button", "data-log-id": entry.id, "data-key": entry.id, "aria-haspopup": "dialog" } }, [
    el("span", { className: "log-time mono", text: formatTime(entry.time, true) }),
    el("span", { className: "log-route" }, [el("span", { className: `tag agent-tag agent-${entry.agent ?? "other"}`, text: AGENT_LABELS[entry.agent] ?? "Other" }), el("strong", { text: ` ${entry.sender} → ${entry.recipient}` })]),
    el("span", { className: "log-event", text: [entry.event ?? "no event", entry.role ? `role ${entry.role}` : null, entry.verdict ?? null, entry.conversation?.relation, originNote].filter(Boolean).join(" · ") }),
    el("span", { className: "log-meta", text: [sessionSpan, issue, entry.model ?? "model unknown", sessionTokens, entry.metadata_only ? null : entry.file].filter(Boolean).join(" · ") }),
  ]);
}

function pageJump(page, id, label, outsideFilter = false) {
  return el("button", { className: "button", text: label, attrs: {
    type: "button", "data-conversation-page": page, "data-conversation-target": id, "data-key": `jump-${id}`,
    ...(outsideFilter ? { "data-clear-log-filters": "" } : {}),
  } });
}

function disclosure(key, label, content, collapsed) {
  const box = el("details", { className: "log-branch" });
  box.open = !collapsed.has(key);
  box.append(el("summary", { text: label, attrs: { "data-key": `branch-${key}` } }), content);
  box.addEventListener("toggle", () => {
    if (!box.isConnected) return;
    if (box.open) collapsed.delete(key);
    else collapsed.add(key);
  });
  return box;
}

function logRows(events, repository, conversations, collapsed) {
  const nodes = new Map();
  const linked = [];
  const standalone = [];
  for (const entry of events) {
    const row = el("li");
    const header = conversations ? el("div", { className: "log-tree-row" }) : row;
    if (header !== row) row.append(header);
    header.append(entryButton(entry));
    if (Number.isSafeInteger(entry.issue)) {
      header.append(giteaLink(repository, `issues/${entry.issue}`, `Open issue #${entry.issue}`));
    }
    nodes.set(entry.id, { row, header, children: [] });
  }
  for (const entry of events) {
    nodes.get(entry.conversation?.parent_id)?.children.push(nodes.get(entry.id).row);
  }
  for (const entry of events) {
    const { row, header, children } = nodes.get(entry.id);
    const link = entry.conversation;
    const next = link?.next_child;
    if (children.length || next) {
      const list = el("ol", { attrs: { id: `log-children-${entry.id}`, "aria-label": "Related activity" } }, children);
      if (next) list.append(el("li", {}, [pageJump(next.page, next.id, `More related activity on page ${next.page}`)]));
      const toggle = el("button", { className: "log-toggle", attrs: {
        type: "button", "data-key": `branch-${entry.id}`, "aria-controls": list.id,
        "aria-label": `Related activity for ${entry.recipient}`,
      } });
      function show(expanded) {
        list.hidden = !expanded;
        toggle.setAttribute("aria-expanded", String(expanded));
        toggle.textContent = expanded ? "▾" : "▸";
      }
      show(!collapsed.has(entry.id));
      toggle.addEventListener("click", () => {
        if (list.hidden) collapsed.delete(entry.id);
        else collapsed.add(entry.id);
        show(!collapsed.has(entry.id));
      });
      header.prepend(toggle);
      row.append(list);
    }
    if (nodes.has(link?.parent_id)) continue;
    if (link?.parent_page) {
      const label = link.outside_filter ? "Show parent in all events" : `Parent on page ${link.parent_page}`;
      row.prepend(pageJump(link.parent_page, link.parent_id, label, link.outside_filter));
    }
    if (conversations && !children.length && !next && !link?.parent_page) standalone.push(row);
    else linked.push(row);
  }
  if (standalone.length) {
    linked.push(el("li", {}, [disclosure("unlinked", `Events without a visible link (${standalone.length})`, el("ol", {}, standalone), collapsed)]));
  }
  return linked;
}

function syncIssueOptions(select, issues, selected) {
  const wanted = ["all", ...issues.map(String)];
  if (wanted.join() === [...select.options].map((option) => option.value).join()) return;
  select.replaceChildren(el("option", { text: "All issues", attrs: { value: "all" } }), ...issues.map((issue) => el("option", { text: issue === "none" ? "no issue" : `#${issue}`, attrs: { value: String(issue) } })));
  select.value = wanted.includes(selected) ? selected : "all";
}

export function createActivityView({ openMessage }) {
  let preferences = pagingPreferences("activity.conversations");
  const ui = { agent: "all", issue: "all", scope: "conversations", ...preferences.value };
  const paging = paginator("Log pages", patch => {
    if (patch.page === ui.page || patch.size === ui.size) return;
    Object.assign(ui, { page: 1 }, patch);
    void load();
  });
  document.getElementById("log-paging-fields").replaceChildren(paging.node);
  paging.sync(ui);
  const collapsed = new Set();
  let page = null;
  let repository;
  let lastRevision;
  let latest = null;

  async function load(focusId) {
    const request = (latest = fetchLogPage(ui));
    try {
      const body = await request;
      if (request !== latest) return;
      page = body;
      if (body.available) {
        ui.page = body.page;
        preferences.remember(body);
      }
      paging.sync(ui, body);
      draw();
      if (focusId) {
        const node = document.getElementById("log-list")?.querySelector(`[data-log-id="${CSS.escape(focusId)}"]`);
        if (node) {
          for (let parent = node.closest("ol[hidden]"); parent; parent = node.closest("ol[hidden]")) {
            document.querySelector(`[aria-controls="${CSS.escape(parent.id)}"]`).click();
          }
          for (let box = node.closest("details"); box; box = box.parentElement?.closest("details")) box.open = true;
          node.focus();
        } else setText("log-meta", "The collection changed. The linked event is no longer on this page.");
      }
    } catch (error) {
      if (request === latest) setText("log-meta", `Log not loaded: ${error.message}`);
    }
  }

  function draw() {
    const list = document.getElementById("log-list");
    if (!list) return;
    const select = document.getElementById("log-issue");
    if (select) syncIssueOptions(select, page.issues ?? [], ui.issue);
    const scopeNote = page.scope === "history"
      ? `archived metadata events; no message bodies · recorded issue only; unknown attribution retained · ${historyCoverageSummary(page.coverage)}${page.issue_options_truncated ? " · issue picker limited to 200 options" : ""}`
      : ui.scope === "conversations" ? "recent conversation events · recorded request and delegation links · newest conversation first"
      : "recent events · bounded collector window; historical usage is retained separately";
    setText("log-meta", page.available ? `${formatNumber(page.matching)} of ${formatNumber(page.total)} ${scopeNote} · ${formatNumber(page.size)} per page` : page.scope === "history" ? page.coverage?.note ?? "Historical metadata archive unavailable" : "Source ai-log unavailable");
    renderHistoryCoverage(document.getElementById("log-coverage"), page.scope === "history" ? page.coverage : null);
    keepScroll(list, () => {
      if (page.events.length === 0) return list.replaceChildren(el("li", { className: "empty", text: page.total ? "No event matches this filter." : "No log events available." }));
      list.replaceChildren(...logRows(page.events, repository, ui.scope === "conversations", collapsed));
    });
  }

  document.getElementById("log-filter")?.addEventListener("click", (event) => {
    const chip = event.target.closest("[data-agent]");
    if (!chip) return;
    Object.assign(ui, { agent: chip.dataset.agent, page: 1 });
    selectChip(event.currentTarget.querySelectorAll("[data-agent]"), chip);
    load();
  });
  document.getElementById("log-issue")?.addEventListener("change", (event) => {
    Object.assign(ui, { issue: event.target.value, page: 1 });
    load();
  });
  document.getElementById("log-scope")?.addEventListener("change", (event) => {
    ui.scope = ["history", "conversations"].includes(event.target.value) ? event.target.value : "recent";
    preferences = pagingPreferences("activity." + ui.scope);
    Object.assign(ui, preferences.value);
    load();
  });
  document.addEventListener("click", (event) => {
    const jump = event.target.closest("[data-conversation-page]");
    if (jump && page) {
      if (jump.hasAttribute("data-clear-log-filters")) {
        Object.assign(ui, { agent: "all", issue: "all" });
        selectChip(document.querySelectorAll("#log-filter [data-agent]"), document.querySelector('#log-filter [data-agent="all"]'));
      }
      ui.page = Number(jump.dataset.conversationPage);
      load(jump.dataset.conversationTarget);
      return;
    }
    const entry = event.target.closest("[data-log-id]");
    if (entry) openMessage(entry.dataset.logId, page?.events.find((e) => e.id === entry.dataset.logId));
  });

  return {
    render(state) {
      if (state.revision === lastRevision && page) return;
      repository = state.snapshot?.objects?.gitea;
      lastRevision = state.revision;
      load();
    },
  };
}
