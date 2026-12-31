import { paginator, pagingPreferences } from "./list-paging.js";
import { el, keepScroll } from "./dom.js";
import { formatNumber, formatWhen } from "./format.js";
import { giteaLink } from "./gitea.js";
import { createQueryListController } from "./query-list-controller.js";
import { pullStateTag, stateTag } from "./states.js";

const ACTORS = [["all", "All actors"], ["human", "Client"], ["claude", "Claude"], ["codex", "Codex"], ["ollama", "Ollama"], ["gitea", "Gitea"], ["other", "Other"]];
function select(label, values, onChange) {
  const field = el("select", { attrs: { "aria-label": label } }, values.map(([value, name]) => el("option", { text: name, attrs: { value } })));
  field.addEventListener("change", () => onChange(field.value));
  return field;
}

function sourceLink(repository, target) {
  const paths = { issue: `issues/${target?.number}${target?.comment ? `#issuecomment-${target.comment}` : ""}`, pr: `pulls/${target?.number}`,
    run: `actions/runs/${encodeURIComponent(target?.id ?? "")}`, release: `releases/tag/${encodeURIComponent(target?.tag ?? "")}` };
  return paths[target?.kind] ? giteaLink(repository, paths[target.kind], "Gitea ↗") : el("span", { text: target?.kind === "log" ? "ai-log" : target?.kind === "task" ? "Instance-local task" : target?.kind === "retro" ? "Project retrospective" : "Source unavailable" });
}

export function mountQueryList(node, { kind, repository, onSelect, initial = {}, detailsFor = null, stateOptions = null }) {
  let drawn = null, drawnRepository;
  const preferences = pagingPreferences(node.id || kind);
  const paging = paginator(`${kind} pages`, patch => void controller.setQuery(patch));
  const list = el("ul", { className: "query-records", attrs: { tabindex: "0", "aria-label": kind === "signals" ? "Signal stream" : "Work packages" } });
  const status = el("p", { className: "query-status muted", attrs: { role: "status", "aria-live": "polite" } });
  const update = el("button", { className: "button soft", text: "No updates", attrs: { type: "button" } });
  const qualityItems = el("ul", { className: "query-quality-list" });
  const qualityLabel = el("summary");
  const quality = el("details", { className: "query-quality" }, [qualityLabel, qualityItems]);
  const filters = el("p", { className: "query-active-filters muted" });
  const search = el("input", { className: "query-search", attrs: { type: "search", maxlength: "120", "aria-label": `Search ${kind}`, placeholder: "Search title or #number" } });
  const extraControls = [];
  const primaryControls = [search];
  const controller = createQueryListController({ kind, notify: draw });
  search.addEventListener("input", () => void controller.setQuery({ q: search.value }, { debounce: true }));
  if (kind === "signals") {
    primaryControls.push(select("Category", [["all", "All signals"], ["conversation", "Conversation"], ["review", "Reviews and releases"], ["ci", "CI"], ["issue", "Issues"]], (category) => void controller.setQuery({ category })));
    extraControls.push(select("Actor", ACTORS, (actor) => void controller.setQuery({ actor })));
    extraControls.push(select("Source", [["all", "All sources"], ["gitea", "Gitea"], ["ailog", "ai-log"]], (source) => void controller.setQuery({ source })));
  } else {
    const states = stateOptions ?? (kind === "sprints" ? ["active", "planned", "completed", "open", "conflict"] : kind === "releases" ? ["published", "unpublished", "draft", "prerelease"] : kind === "runs" ? ["success", "failure", "cancelled", "running", "queued", "waiting", "skipped", "unknown"] : kind === "tasks" ? ["queued", "running", "finalizing", "succeeded", "failed", "cancelled", "timeout"] : ["open", "closed", ...(kind === "pulls" ? ["merged"] : [])]);
    const state = select(`State of ${kind}`, [["", "All states"], ...states.map(value => [value, value])], (value) => void controller.setQuery({ state: value ? [value] : [] }));
    state.value = initial.state?.[0] ?? "";
    if (states.length) primaryControls.push(state);
  }
  if (kind === "tasks") primaryControls.push(select("Agent of tasks", [["all", "All agents"], ["claude", "Claude"], ["codex", "Codex"], ["ollama", "Ollama"]], agent => void controller.setQuery({ agent })));
  if (kind === "issues") for (const key of ["milestone", "label"]) {
    const field = el("input", { attrs: { type: "search", maxlength: "120", "aria-label": `Filter by ${key}`, placeholder: `Exact ${key} name` } });
    field.addEventListener("input", () => void controller.setQuery({ [key]: field.value }, { debounce: true }));
    extraControls.push(field);
  }
  const dated = !["usage", "retros", "lessons", "decisions", "effort"].includes(kind);
  const sort = select(`Sort ${kind}`, [...(dated ? [["updated", kind === "tasks" ? "Created time" : kind === "lessons" ? "Lesson date" : "Newest activity"]] : []), ["title", "Title"], ...(kind === "signals" ? [] : [["number", "Number"]]), ...(["sprints", "milestones", "releases"].includes(kind) ? [["version", "Version"]] : [])], (sort) => void controller.setQuery({ sort }));
  const direction = select(`Direction of ${kind}`, [["desc", "Descending"], ["asc", "Ascending"]], (direction) => void controller.setQuery({ direction }));
  sort.value = initial.sort ?? "updated";
  direction.value = initial.direction ?? "desc";
  extraControls.push(sort, direction);
  const moreFilters = el("details", { className: "query-more-filters" }, [el("summary", { text: "Filters and sort" }), el("div", { className: "query-controls" }, extraControls)]);
  node.replaceChildren(el("div", { className: "query-controls" }, primaryControls), moreFilters,
    el("div", { className: "query-status-row" }, [status, update]), filters, quality, list,
    paging.node);
  update.addEventListener("click", () => {
    if (controller.applyPending()) list.focus({ preventScroll: true });
  });

  function record(item) {
    const target = item.target, stamp = formatWhen(item.at);
    const title = ["log", "pr", "task", "retro"].includes(target?.kind)
      ? el("button", { className: "text-button query-record-title", text: item.title, attrs: { type: "button", "data-key": item.id } })
      : target ? giteaLink(repository(), target.kind === "issue" ? `issues/${target.number}` : target.kind === "run" ? `actions/runs/${encodeURIComponent(target.id)}` : `releases/tag/${encodeURIComponent(target.tag ?? "")}`, item.title) : el("span", { text: item.title });
    title.classList.add("query-record-title");
    title.dataset.key = item.id;
    if (title.tagName === "BUTTON") title.addEventListener("click", () => void onSelect(target));
    const actor = ACTORS.some(([name]) => name === item.actor && name !== "all") ? item.actor : "other";
    const metadata = kind === "signals"
      ? [el("span", { className: `tag agent-tag agent-${actor}`, text: actor }), el("span", { text: `${item.source} · ${item.category}${item.truncated ? " · excerpt" : ""}` })]
      : kind === "pulls" ? [el("span", { text: `PR #${item.number}` }), pullStateTag(item.state), stateTag(item.review ?? "unknown", { label: item.review ? undefined : "reviews pending", title: item.review_reason ?? "" }), stateTag(item.check ?? "unknown", { label: item.check ? undefined : "checks pending", title: item.check_reason ?? "" }), stateTag(item.reported_check ?? "unknown", { label: `Local checks (reported): ${item.reported_check ?? "not reported"}` })]
      : [stateTag(item.state), ...(kind === "tasks" ? [el("span", { text: `#${item.issue} · ${item.agent} · ${item.branch}` })] : kind === "issues" ? [el("span", { text: `#${item.number} · ${item.milestone ?? "No milestone"} · ${(item.labels ?? []).join(", ")}` }), ...(item.pull ? [sourceLink(repository(), { kind: "pr", number: item.pull.number })] : [])] : [el("span", { text: item.progress ?? "" })])];
    const detail = detailsFor ? el("details", { className: "query-record-details" }, [el("summary", { text: "Details" })]) : null;
    if (detail) detail.addEventListener("toggle", async () => {
      if (!detail.open || detail.dataset.loaded) return;
      detail.dataset.loaded = "true";
      let entries;
      try {
        entries = await detailsFor(item) ?? [["Source", "Record no longer in the latest collected snapshot"]];
      } catch {
        delete detail.dataset.loaded;
        detail.querySelector("dl")?.remove();
        detail.append(el("dl", {}, [el("dt", { text: "Source" }), el("dd", { text: "Could not load details. Close and reopen to retry." })]));
        return;
      }
      detail.querySelector("dl")?.remove();
      detail.append(el("dl", { className: "query-detail-fields" }, entries.flatMap(([key, value]) => [el("dt", { text: key }), el("dd", { text: String(value ?? "Not recorded") })])));
    });
    return el("li", { className: "query-record" }, [
      el("div", { className: "query-record-heading" }, [title, el("time", { text: stamp.age, attrs: item.at ? { datetime: item.at, title: stamp.date } : {} })]),
      ...(item.description ? [el("p", { className: "query-record-description", text: item.description })] : []),
      ...(item.warning ? [el("p", { className: "query-record-description", text: `Conflict: ${item.warning}` })] : []),
      el("div", { className: "query-record-meta muted" }, [...metadata, ...(!target && detailsFor ? [el("span", { text: "Sources in Details" })] : [sourceLink(repository(), target)])]),
      ...(detail ? [detail] : []),
    ]);
  }

  function draw(state) {
    const result = state.result;
    paging.sync(state.query, result);
    if (result?.available && !state.busy && !state.error && result.page === state.query.page && result.size === state.query.size) preferences.remember(result);
    update.disabled = !state.pending;
    update.textContent = state.pending ? "Update list" : "No updates";
    const active = Object.entries(state.query).filter(([key, value]) => !["page", "size", "direction", "sort"].includes(key) && value !== "all" && value !== "" && (!Array.isArray(value) || value.length));
    filters.textContent = active.length ? active.map(([key, value]) => `${key}: ${Array.isArray(value) ? value.join(", ") : value}`).join(" · ") : "No active filters";
    status.textContent = state.error ?? (!result ? "Loading list…" : !result.available ? result.cause : `${result.items.length} shown · ${formatNumber(result.matching)} matching / ${formatNumber(result.total)} known${state.busy ? " · checking…" : ""}`);
    const repo = repository();
    const repoKey = repo ? repo.base_url + "/" + repo.repository : "";
    if (result === drawn && repoKey === drawnRepository) return;
    drawnRepository = repoKey;
    drawn = result;
    const causes = [...(result?.quality?.causes ?? []), ...(result?.cause ? [result.cause] : []), ...(result?.outdated ? [`Snapshot ${result.latest_revision} is being indexed; displaying revision ${result.revision}`] : [])];
    quality.hidden = causes.length === 0;
    qualityLabel.textContent = `Incomplete data · ${causes.length} ${causes.length === 1 ? "cause" : "causes"}`;
    qualityItems.replaceChildren(...causes.map((cause) => el("li", { text: cause })));
    keepScroll(list, () => list.replaceChildren(...(result?.items?.length ? result.items.map(record) : [el("li", { className: "empty", text: !result ? "Waiting for data…" : result.available && result.quality.complete ? "No matching records." : "No matching collected records; source data is incomplete." })])));
  }
  void controller.setQuery({ ...initial, ...preferences.value });
  draw(controller.state);
  return { ...controller, syncRepository: () => draw(controller.state) };
}
