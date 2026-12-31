// Workbench view (plan/50-control-room/54-workbench.md, R-54-10, R-54-11): the task form, the state, output, changed
// files and diff of one task, and the task list. Everything comes from /api/tasks; runtime data only as text.
import { cancelTask, fetchQaAccounts, fetchRules, fetchTask, fetchTaskPage, pullTask, startTask } from "../lib/api.js";
import { el, setText } from "../lib/dom.js";
import { formatTime } from "../lib/format.js";
import { giteaLink } from "../lib/gitea.js";
import { mountQueryList } from "../lib/query-list-view.js";
import { stateTag } from "../lib/states.js";
import { renderWorkbenchRules, taskAgainstGuideline } from "./workbench-rules.js";

const POLL_MS = 2000;
const RETRY_MS = [2000, 5000, 10000];
// The guardrails refresh every 3 s while a task runs, otherwise every 15 s, and retry after 5 s on errors.
const RULES_MS = { running: 3000, idle: 15000, retry: 5000 };
const AGENT_LABELS = { ollama: "Ollama", codex: "Codex", claude: "Claude Code" };
const CREDENTIAL_ENVIRONMENTS = {
  "local-native": "Local",
  "local-docker": "Local Docker",
  dev: "Dev",
  stage: "Stage",
};
const CREDENTIAL_SECTION = "Credential references (names only):";

const validCredentialLabel = (label) => typeof label === "string" && label.length > 0 && label.length <= 80 && !/[\r\n\u0000-\u001f\u007f]/.test(label);

export function projectCredentialReferences(accounts) {
  if (!Array.isArray(accounts)) return [];
  const seen = new Set();
  return accounts.slice(0, 64).flatMap((account) => {
    if (!account || typeof account !== "object" || typeof account.id !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(account.id)
      || seen.has(account.id) || !Object.hasOwn(CREDENTIAL_ENVIRONMENTS, account.environment) || !validCredentialLabel(account.label)) return [];
    seen.add(account.id);
    return [{ id: account.id, environment: account.environment, label: account.label }];
  });
}

export function credentialReferencesFromPrompt(prompt) {
  const match = prompt.match(/(?:^|\n\n)Credential references \(names only\):\n((?:- (?:Local|Local Docker|Dev|Stage) — [^\n]*\n?)*)$/);
  if (!match) return [];
  const environmentIds = Object.fromEntries(Object.entries(CREDENTIAL_ENVIRONMENTS).map(([id, label]) => [label, id]));
  return match[1].split("\n").flatMap((line) => {
    const item = /^- (Local|Local Docker|Dev|Stage) — (.+)$/.exec(line);
    if (!item || !validCredentialLabel(item[2])) return [];
    return [{ environment: environmentIds[item[1]], label: item[2] }];
  });
}

// composePrompt joins the form fields into the one prompt the server receives; empty sections are left out.
export function composePrompt({ goal, criteria = "", scope = "", credentialReferences = [] }) {
  const sections = [["Goal", goal], ["Acceptance criteria", criteria], ["Scope", scope]]
    .filter(([, text]) => text.trim())
    .map(([label, text]) => `${label}:\n${text.trim()}`);
  const references = [...new Map(credentialReferences
    .filter((item) => item && Object.hasOwn(CREDENTIAL_ENVIRONMENTS, item.environment) && validCredentialLabel(item.label))
    .map(({ environment, label }) => [`${environment}\0${label}`, `- ${CREDENTIAL_ENVIRONMENTS[environment]} — ${label}`])).values()];
  if (references.length) {
    const goalIndex = sections.findIndex((section) => section.startsWith("Goal:\n"));
    const goalSection = goalIndex < 0 ? null : sections[goalIndex];
    const existing = goalSection && /\n\nCredential references \(names only\):\n((?:- (?:Local|Local Docker|Dev|Stage) — [^\n]*\n?)*)$/.exec(goalSection);
    if (existing) {
      const currentLines = existing[1].split("\n").filter(Boolean);
      const additions = references.filter((reference) => !currentLines.includes(reference));
      if (additions.length) sections[goalIndex] = `${goalSection}\n${additions.join("\n")}`;
    } else sections.push(`${CREDENTIAL_SECTION}\n${references.join("\n")}`);
  }
  return sections.join("\n\n");
}

// validateForm returns the request body or an error text; the server validates again (R-54-01).
export function validateForm({ issue, title, goal, criteria, scope, agent, credentialReferences = [] }) {
  const number = Number(issue);
  if (!Number.isInteger(number) || number < 1) return { error: "Name the number of an open issue." };
  if (!title.trim()) return { error: "The task needs a title." };
  if (!goal.trim()) return { error: "The task needs a goal." };
  return { body: { issue: number, title: title.trim(), prompt: composePrompt({ goal, criteria, scope, credentialReferences }), agent } };
}

// revisionFields fills the form from an earlier task: same issue and title, its whole prompt as the goal. Starting it
// creates a new task; the earlier task and its prompt stay unchanged.
export function revisionFields(task) {
  return { issue: String(task.issue), title: task.title, goal: task.prompt, criteria: "", scope: "", note: `Revision of ${task.id}` };
}

export function createWorkbench({
  navigate = () => {},
  doc = globalThis.document,
  api: apiOverrides = {},
  mountList = mountQueryList,
  renderRules = renderWorkbenchRules,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
} = {}) {
  const api = { cancelTask, fetchQaAccounts, fetchRules, fetchTask, fetchTaskPage, pullTask, startTask, ...apiOverrides };
  const $ = (id) => doc?.getElementById?.(id) ?? null;
  const setNodeText = (id, text) => {
    if (doc === globalThis.document) return setText(id, text);
    const node = $(id);
    if (node) node.textContent = text;
  };
  let selected = null;
  let timer = null;
  let visible = false;
  let currentPage = null;
  let failures = 0;
  // Every new selection (open, start) raises the generation; a late answer for an earlier selection is dropped.
  let generation = 0;
  let rulesTimer = null;
  let rulesVisible = false;
  let latestRules = null;
  let gitea = null;
  let credentialReferences = [];
  let retainedCredentialReferences = [];
  let credentialRequest = null;
  // "unknown" until the first GET /api/workbench/rules check; "disabled" on 404 stops all workbench requests.
  let workbenchState = "unknown";
  let stateProbe = null;

  const selectTask = target => void open(target.id).catch(error => setNodeText("task-error", error.message));
  const taskDetails = task => {
    const rated = latestRules ? taskAgainstGuideline({ ...task, created_at: task.at }, latestRules.guideline) : null;
    return [["Task identity", task.id], ["Started", formatTime(task.at)], ["Ended", task.ended_at ? formatTime(task.ended_at) : "Not recorded"], ["Branch", task.branch],
      ["Product / test / documentation lines", [task.lines?.product, task.lines?.tests, task.lines?.docs].map(value => value ?? "Unknown").join(" / ")],
      ["Former runner comparison (historical)", rated ? `${rated.minutes ?? "Unknown"} minutes (${rated.minutesState}); ${rated.lines ?? "Unknown"} lines (${rated.linesState}); thresholds ${latestRules.guideline.hours} hours / ${latestRules.guideline.lines} lines. Not current PR limits.` : "Runner comparison thresholds unavailable"],
      ["Saved prompt and result", "Select the task title to read the original and create an independent new revision. No predecessor is inferred."]];
  };
  let historyList = null;
  let runnerHistory = null;
  const ensureHistoryList = () => {
    if (!historyList) {
      const node = $("tasks-tasks");
      if (node) historyList = mountList(node, { kind: "tasks", repository: () => gitea, onSelect: selectTask, detailsFor: taskDetails });
    }
    return historyList;
  };
  const ensureRunnerHistory = () => {
    if (!runnerHistory) {
      const node = $("runner-task-list");
      if (node) runnerHistory = mountList(node, { kind: "tasks", repository: () => gitea, onSelect: selectTask, detailsFor: taskDetails });
    }
    return runnerHistory;
  };
  const runnerDisclosure = $("runner-history-details");
  const syncHistory = () => {
    if (workbenchState !== "enabled") {
      historyList?.deactivate();
      runnerHistory?.deactivate();
      return;
    }
    if (currentPage === "tasks") {
      const list = ensureHistoryList();
      if (list) void (list.state.active ? list.refresh() : list.activate());
    } else historyList?.deactivate();
    if (rulesVisible && runnerDisclosure?.open) {
      const list = ensureRunnerHistory();
      if (list) void (list.state.active ? list.refresh() : list.activate());
    } else runnerHistory?.deactivate();
  };
  runnerDisclosure?.addEventListener("toggle", syncHistory);

  function syncVisibility(errorMessage = "") {
    for (const id of ["workbench-disabled", "tasks-disabled", "runner-history-disabled"]) {
      const node = $(id);
      if (node) node.hidden = workbenchState !== "disabled";
    }
    for (const id of ["workbench-content", "tasks-tasks", "runner-task-list"]) {
      const node = $(id);
      if (node) node.hidden = workbenchState !== "enabled";
    }
    const errorBox = $("workbench-error");
    const showErrorBox = workbenchState === "unknown" && Boolean(errorMessage);
    if (errorBox) errorBox.hidden = !showErrorBox;
    setNodeText("workbench-error-text", showErrorBox ? errorMessage : "");
  }
  syncVisibility();

  function setEnabled() {
    workbenchState = "enabled";
    syncVisibility();
  }

  function setDisabled() {
    workbenchState = "disabled";
    clearTimer(timer);
    clearTimer(rulesTimer);
    credentialRequest?.abort();
    historyList?.deactivate();
    runnerHistory?.deactivate();
    historyList = null;
    runnerHistory = null;
    $("tasks-tasks")?.replaceChildren();
    $("runner-task-list")?.replaceChildren();
    syncVisibility();
    setNodeText("task-error", "");
  }

  function probeRules() {
    if (stateProbe) return stateProbe;
    stateProbe = api.fetchRules().then(
      (rules) => {
        const first = workbenchState !== "enabled";
        setEnabled();
        latestRules = rules;
        if (first) {
          syncHistory();
          if (currentPage === "workbench") void refreshCredentialReferences();
        }
        return rules;
      },
      (error) => {
        if (error?.status === 404) {
          setDisabled();
          return null;
        }
        throw error;
      },
    ).finally(() => { stateProbe = null; });
    return stateProbe;
  }

  const value = (id) => $(id)?.value ?? "";
  const agentOf = () => doc?.querySelector?.("#task-form input[name=agent]:checked")?.value ?? "ollama";

  function renderCredentialReferences(accounts, message) {
    const options = $("task-credential-options");
    if (!options) return;
    const selectedIds = new Set([...options.querySelectorAll("input[data-credential-reference]:checked")].map((input) => input.value));
    credentialReferences = accounts;
    options.replaceChildren(...accounts.map((account) => {
      const input = el("input", { attrs: { type: "checkbox", value: account.id, "data-credential-reference": "" } });
      input.checked = selectedIds.has(account.id) || retainedCredentialReferences.some((reference) => reference.environment === account.environment && reference.label === account.label);
      return el("label", { className: "agent-choice" }, [input, el("span", { text: `${CREDENTIAL_ENVIRONMENTS[account.environment]} — ${account.label}` })]);
    }));
    setNodeText("task-credential-status", message);
  }

  async function refreshCredentialReferences() {
    credentialRequest?.abort();
    const controller = new AbortController();
    credentialRequest = controller;
    setNodeText("task-credential-status", "Loading available QA account names…");
    try {
      const result = await api.fetchQaAccounts(controller.signal);
      if (credentialRequest !== controller) return;
      const accounts = projectCredentialReferences(result?.accounts);
      renderCredentialReferences(accounts, accounts.length ? "Select account names to include in the prompt." : "No QA account names are configured.");
    } catch {
      if (credentialRequest === controller && !controller.signal.aborted) renderCredentialReferences([], "QA account names are unavailable; you can still start a task.");
    } finally {
      if (credentialRequest === controller) credentialRequest = null;
    }
  }

  function selectedCredentialReferences() {
    const selectedIds = new Set([...(doc?.querySelectorAll?.("#task-credential-options input[data-credential-reference]:checked") ?? [])].map((input) => input.value));
    const selected = credentialReferences.filter((account) => selectedIds.has(account.id)).map(({ environment, label }) => ({ environment, label }));
    const represented = new Set(credentialReferences.map(({ environment, label }) => `${environment}\0${label}`));
    const unmatchedRetained = retainedCredentialReferences.filter((reference) => !represented.has(`${reference.environment}\0${reference.label}`));
    const combined = [...unmatchedRetained, ...selected];
    return [...new Map(combined.map((reference) => [`${reference.environment}\0${reference.label}`, reference])).values()];
  }

  function showTask(task) {
    selected = task;
    setNodeText("task-current-title", task ? `${task.title} · #${task.issue}` : "No task selected");
    setNodeText("task-current-meta", task ? `${AGENT_LABELS[task.agent] ?? task.agent} · ${task.branch} · started ${formatTime(task.created_at)}${task.ended_at ? ` · ended ${formatTime(task.ended_at)}` : ""}${task.reason ? ` · ${task.reason}` : ""}` : 'Start a task or open one under "Tasks & revisions".');
    $("task-current-state")?.replaceChildren(...(task ? [stateTag(task.state)] : []));
    setNodeText("task-output", task?.output || (task ? "No output yet." : ""));
    setNodeText("task-saved-prompt", task?.prompt ?? "No saved prompt selected.");
    setNodeText("task-output-summary", "Output · " + (task?.output?.length ?? 0) + " characters");
    $("task-files")?.replaceChildren(...(task?.changed ?? []).map((file) => el("li", { className: "mono", text: `${file.status} ${file.path}` })));
    if (task && !task.changed?.length) $("task-files").replaceChildren(el("li", { className: "muted", text: task.state === "running" ? "Known when the run ends." : "No changes." }));
    $("task-diff-box").hidden = !task?.diff;
    setNodeText("task-diff", task?.diff ?? "");
    $("task-cancel").hidden = task?.state !== "running";
    $("task-revise").hidden = !task?.prompt;
    // A finished task with changes offers its one pull request; afterwards the result links it (R-54-12).
    const canPull = Boolean(task && !["running", "finalizing"].includes(task.state) && task.changed?.length > 0 && !task.pull);
    $("task-pull-start").hidden = !canPull;
    $("task-pull").hidden = !task?.pull;
    if (task?.pull) $("task-pull").replaceChildren(doc.createTextNode("Pull request "), giteaLink(gitea, `pulls/${task.pull.number}`, `#${task.pull.number}`), doc.createTextNode(` to develop from ${task.branch}; review and merge follow the usual process.`));
  }

  // refresh reads bounded running metadata and the selected visible task; it polls every 2 s during runs, otherwise 10 s. A
  // failed request is retried after 2, 5 and then every 10 s as long as the page stays visible.
  async function refresh() {
    clearTimer(timer);
    if (workbenchState === "disabled") return;
    let readingDetail = false;
    try {
      const asked = generation;
      const wasUnknown = workbenchState === "unknown";
      let runningPage;
      let rules;
      if (wasUnknown) {
        rules = await probeRules();
        if (workbenchState !== "enabled") return;
        runningPage = await api.fetchTaskPage({ state: ["running", "finalizing"], size: 1 });
      } else {
        [runningPage, rules] = await Promise.all([
          api.fetchTaskPage({ state: ["running", "finalizing"], size: 1 }),
          api.fetchRules().catch((error) => {
            if (error?.status === 404) { setDisabled(); return null; }
            return null;
          }),
        ]);
        if (workbenchState !== "enabled") return;
      }
      latestRules = rules;
      if (currentPage === "tasks" && !wasUnknown) void historyList?.refresh();
      const id = selected?.id ?? runningPage.items[0]?.id;
      readingDetail = true;
      const detail = currentPage === "workbench" && id ? (await api.fetchTask(id)).task : null;
      readingDetail = false;
      if (detail && asked === generation) showTask(detail);
      failures = 0;
      setNodeText("task-error", "");
      if (visible) {
        clearTimer(timer);
        timer = setTimer(refresh, runningPage.matching > 0 ? POLL_MS : 10000);
      }
    } catch (error) {
      if (!readingDetail && error?.status === 404) { setDisabled(); return; }
      const message = `Workbench API: ${error.message} · retrying`;
      if (workbenchState === "enabled") setNodeText("task-error", message);
      else syncVisibility(message);
      if (visible) {
        clearTimer(timer);
        timer = setTimer(refresh, RETRY_MS[Math.min(failures++, RETRY_MS.length - 1)]);
      }
    }
  }

  // refreshRules shows the rules and the tasks of the runner on the guardrails page and keeps them current while the
  // page is visible, so a running task's time, state and lines move (R-54-15).
  async function refreshRules() {
    clearTimer(rulesTimer);
    if (workbenchState === "disabled") return;
    let next = RULES_MS.retry;
    try {
      const wasUnknown = workbenchState === "unknown";
      const rules = wasUnknown ? await probeRules() : await api.fetchRules();
      if (workbenchState !== "enabled") {
        renderRules({ rules: null, tasks: null });
        return;
      }
      const page = await api.fetchTaskPage({ state: ["running"], size: 50 });
      latestRules = rules;
      renderRules({ rules, tasks: page.items, runningTotal: page.matching });
      if (runnerHistory?.state.active && !wasUnknown) void runnerHistory.refresh();
      next = page.matching > 0 ? RULES_MS.running : RULES_MS.idle;
    } catch (error) {
      if (error?.status === 404) {
        setDisabled();
        renderRules({ rules: null, tasks: null });
        return;
      }
      renderRules({ rules: null, tasks: null });
    }
    if (rulesVisible) {
      clearTimer(rulesTimer);
      rulesTimer = setTimer(refreshRules, next);
    }
  }

  // open shows a task from the list on the workbench page, where its result and revision live.
  async function open(id) {
    if (workbenchState !== "enabled") return;
    const asked = ++generation;
    const detail = (await api.fetchTask(id)).task;
    if (asked !== generation) return;
    showTask(detail);
    navigate("workbench");
    requestAnimationFrame(() => { $("task-current").scrollIntoView({ block: "start" }); $("task-current-title").focus({ preventScroll: true }); });
  }

  async function submit(event) {
    event.preventDefault();
    if (workbenchState !== "enabled") return;
    const { body, error } = validateForm({ issue: value("task-issue"), title: value("task-title"), goal: value("task-goal"), criteria: value("task-criteria"), scope: value("task-scope"), agent: agentOf(), credentialReferences: selectedCredentialReferences() });
    setNodeText("task-error", error ?? "");
    if (error) return;
    const startButton = $("task-start");
    if (startButton) startButton.disabled = true;
    try {
      generation += 1;
      showTask((await api.startTask(body)).task);
      const revision = $("task-revision");
      if (revision) revision.hidden = true;
      refresh();
    } catch (failure) {
      setNodeText("task-error", failure.message);
    } finally {
      if (startButton) startButton.disabled = false;
    }
  }

  // revise puts the earlier prompt into the form; starting it creates a new task, the old one stays unchanged.
  function revise() {
    if (workbenchState !== "enabled" || !selected?.prompt) return;
    retainedCredentialReferences = credentialReferencesFromPrompt(selected.prompt);
    const fields = revisionFields(selected);
    for (const name of ["issue", "title", "goal", "criteria", "scope"]) $(`task-${name}`).value = fields[name];
    $("task-revision").hidden = false;
    setNodeText("task-revision", fields.note);
    $("task-title").focus();
  }

  $("task-form")?.addEventListener("submit", submit);
  $("task-revise")?.addEventListener("click", revise);
  $("task-pull-start")?.addEventListener("click", async () => {
    if (workbenchState !== "enabled" || !selected) return;
    $("task-pull-start").disabled = true;
    try {
      showTask((await api.pullTask(selected.id)).task);
      setNodeText("task-error", "");
    } catch (error) {
      setNodeText("task-error", `Pull request: ${error.message}`);
    } finally {
      $("task-pull-start").disabled = false;
    }
  });
  $("task-cancel")?.addEventListener("click", async () => {
    if (workbenchState !== "enabled" || !selected) return;
    await api.cancelTask(selected.id).catch((error) => setNodeText("task-error", error.message));
    refresh();
  });
  doc?.addEventListener?.("click", (event) => {
    const button = event.target?.closest?.("[data-task]");
    if (button) open(button.dataset.task).catch((error) => setNodeText("task-error", error.message));
  });

  return {
    // show is called on every workbench route; polling runs only while a workbench page is visible.
    show(name) {
      currentPage = name;
      visible = name === "workbench" || name === "tasks";
      if (visible && workbenchState !== "disabled") refresh();
      else clearTimer(timer);
      if (name === "workbench" && workbenchState === "enabled") void refreshCredentialReferences();
      else credentialRequest?.abort();
      rulesVisible = name === "guardrails";
      if (rulesVisible && workbenchState !== "disabled") refreshRules();
      else clearTimer(rulesTimer);
      syncHistory();
    },
    // render offers the open issues of the snapshot as suggestions for the issue field.
    render(state) {
      gitea = state.snapshot?.objects?.gitea ?? null;
      const issues = (state.snapshot?.objects?.gitea?.issues ?? []).filter((issue) => issue.state === "open" && !issue.pull_request);
      $("task-issues")?.replaceChildren(...issues.map((issue) => el("option", { attrs: { value: String(issue.number), label: `#${issue.number} ${issue.title}` } })));
    },
  };
}
