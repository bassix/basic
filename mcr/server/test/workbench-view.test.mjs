// Tests for the workbench view (issue #71, R-54-10): the prompt assembled from the form fields, the form check and the
// revision of an earlier task.
// The DOM part is checked in the browser; these functions run without a document.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { composePrompt, createWorkbench, credentialReferencesFromPrompt, projectCredentialReferences, revisionFields, validateForm } from "../../frontend/scripts/views/workbench.js";

describe("Workbench form (R-54-10)", () => {
  test("the prompt names goal, acceptance criteria and scope and leaves empty sections out", () => {
    assert.equal(composePrompt({ goal: " Fix the hero ", criteria: "- title visible", scope: "" }), "Goal:\nFix the hero\n\nAcceptance criteria:\n- title visible");
  });
  test("credential references add environment and label only, and revisions preserve or merge the existing section", () => {
    const prompt = composePrompt({ goal: "Fix it", credentialReferences: [
      { id: "ignored-id", environment: "stage", label: "QA Admin", username: "private@example.invalid", role: "admin", password: "secret" },
      { environment: "prod", label: "Production" },
    ] });
    assert.equal(prompt, "Goal:\nFix it\n\nCredential references (names only):\n- Stage — QA Admin");
    const noMetadata = composePrompt({ goal: prompt });
    assert.equal(noMetadata, `Goal:\n${prompt}`, "revision without metadata keeps the original credential names");
    const literal = "Goal:\nKeep this literal:\n\nCredential references (names only):\n- Dev — example text";
    assert.equal(composePrompt({ goal: literal }), `Goal:\n${literal}`, "literal goal text is not stripped");
    const revised = composePrompt({ goal: prompt, credentialReferences: [{ environment: "stage", label: "QA Admin" }, { environment: "dev", label: "QA Editor" }] });
    assert.equal((revised.match(/Credential references \(names only\):/g) ?? []).length, 1);
    assert.equal(revised, "Goal:\nGoal:\nFix it\n\nCredential references (names only):\n- Stage — QA Admin\n- Dev — QA Editor");
    assert.equal(prompt.includes("ignored-id"), false);
    assert.equal(prompt.includes("private@example.invalid"), false);
    assert.equal(prompt.includes("admin"), false);
    assert.equal(prompt.includes("secret"), false);
    assert.deepEqual(credentialReferencesFromPrompt(prompt), [{ environment: "stage", label: "QA Admin" }]);
  });
  test("credential metadata projection rejects production and malformed entries and discards extra fields", () => {
    const safe = projectCredentialReferences([
      { id: "safe1", environment: "local-native", label: "Local QA", username: "private@example.invalid", role: "admin", password: "secret" },
      { id: "prod1", environment: "prod", label: "Production" },
      { id: "line1", environment: "dev", label: "Bad\nName" },
      { id: "long1", environment: "stage", label: "x".repeat(81) },
      { id: "badid!", environment: "dev", label: "Bad ID" },
    ]);
    assert.deepEqual(safe, [{ id: "safe1", environment: "local-native", label: "Local QA" }]);
    assert.equal(JSON.stringify(safe).includes("private@example.invalid"), false);
    assert.equal(JSON.stringify(safe).includes("secret"), false);
  });
  test("issue, title and goal are required; Ollama stays the chosen agent", () => {
    const fields = { issue: "71", title: "Hero", goal: "Fix it", criteria: "", scope: "frontend/", agent: "ollama" };
    assert.deepEqual(validateForm(fields).body, { issue: 71, title: "Hero", prompt: "Goal:\nFix it\n\nScope:\nfrontend/", agent: "ollama" });
    for (const broken of [{ issue: "" }, { issue: "7a" }, { issue: "0" }, { title: " " }, { goal: "" }]) assert.ok(validateForm({ ...fields, ...broken }).error, JSON.stringify(broken));
    assert.deepEqual(validateForm({ ...fields, credentialReferences: [{ environment: "dev", label: "QA User" }] }).body,
      { issue: 71, title: "Hero", prompt: "Goal:\nFix it\n\nScope:\nfrontend/\n\nCredential references (names only):\n- Dev — QA User", agent: "ollama" });
  });

  test("a revision fills the form with the earlier prompt and starts a new task with it", () => {
    const earlier = { id: "abcd1234", issue: 71, title: "Hero", prompt: "Goal:\nFix it\n\nScope:\nfrontend/" };
    const fields = revisionFields(earlier);
    assert.deepEqual(fields, { issue: "71", title: "Hero", goal: earlier.prompt, criteria: "", scope: "", note: "Revision of abcd1234" });
    assert.equal(validateForm({ ...fields, agent: "ollama" }).body.prompt, `Goal:\n${earlier.prompt}`);
    assert.equal(earlier.prompt, "Goal:\nFix it\n\nScope:\nfrontend/", "the earlier task stays unchanged");
  });
});

describe("Workbench availability states (#2302)", () => {
  const DISABLED_TEXT = "The workbench is switched off. This control room is read-only. An operator switches it on with MCR_WORKBENCH=1 (see mcr/README.md).";

  function mountWorkbench(fetchRules) {
    const nodes = new Map();
    const makeNode = (id, props = {}) => {
      const listeners = new Map();
      const node = {
        id,
        hidden: false,
        disabled: false,
        value: "",
        textContent: "",
        open: false,
        listeners,
        addEventListener: (type, fn) => listeners.set(type, fn),
        querySelectorAll: () => [],
        replaceChildren: (...items) => { node.textContent = items.map((item) => item?.textContent ?? String(item)).join(""); },
        ...props,
      };
      nodes.set(id, node);
      return node;
    };
    makeNode("workbench-disabled", { hidden: true, textContent: DISABLED_TEXT });
    makeNode("workbench-error", { hidden: true });
    makeNode("workbench-error-text");
    makeNode("workbench-content", { hidden: true });
    makeNode("tasks-disabled", { hidden: true, textContent: DISABLED_TEXT });
    makeNode("tasks-tasks", { hidden: true });
    makeNode("runner-history-disabled", { hidden: true, textContent: DISABLED_TEXT });
    makeNode("runner-task-list", { hidden: true });
    makeNode("task-form");
    makeNode("task-issue", { value: "71" });
    makeNode("task-title", { value: "Hero" });
    makeNode("task-goal", { value: "Fix it" });
    makeNode("task-criteria");
    makeNode("task-scope");
    makeNode("task-error");
    makeNode("task-start");
    makeNode("task-revision", { hidden: true });
    makeNode("task-revise");
    makeNode("task-pull-start");
    makeNode("task-cancel");
    makeNode("task-credential-status");
    makeNode("task-credential-options");
    makeNode("runner-history-details");
    const doc = {
      getElementById: (id) => nodes.get(id) ?? null,
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener: () => {},
    };
    const calls = { rules: 0, taskPages: 0, qaAccounts: 0, started: [], mounted: [] };
    const timers = new Map();
    let nextTimer = 1;
    const stubList = (node) => {
      calls.mounted.push(node?.id ?? null);
      if (node) node.textContent = "Loading list…";
      const state = { active: false };
      return {
        state,
        activate: () => { state.active = true; return Promise.resolve(); },
        deactivate: () => { state.active = false; },
        refresh: () => Promise.resolve(),
      };
    };
    const view = createWorkbench({
      doc,
      mountList: stubList,
      renderRules: () => {},
      setTimer: (fn, ms) => { const id = nextTimer++; timers.set(id, { fn, ms }); return id; },
      clearTimer: (id) => { timers.delete(id); },
      api: {
        fetchRules: () => { calls.rules += 1; return fetchRules(); },
        fetchTaskPage: async () => { calls.taskPages += 1; return { items: [], matching: 0 }; },
        fetchQaAccounts: async () => { calls.qaAccounts += 1; return { accounts: [] }; },
        startTask: async (body) => { calls.started.push(body); throw new Error("stub stop"); },
      },
    });
    const submitForm = async () => {
      let prevented = false;
      const handler = nodes.get("task-form").listeners.get("submit");
      assert.ok(handler);
      await handler({ preventDefault: () => { prevented = true; } });
      return prevented;
    };
    const flush = async () => {
      for (let i = 0; i < 10; i++) await Promise.resolve();
    };
    return { view, nodes, calls, timers, submitForm, flush };
  }

  test("guardrail rows and the disabled workbench explanation use panel insets", () => {
    const block = name => readFileSync(new URL(`../../frontend/blocks/${name}.html`, import.meta.url), "utf8");
    assert.match(block("guardrails"), /<div class="query-list">\s*<ul class="query-records" id="guardrails-attention"/);
    assert.match(block("workbench"), /id="workbench-disabled"[^>]*>\s*<p class="muted panel-note">/);
  });

  test("markup hides the forms, history lists, hints and error panel until the state is known", () => {
    const blocks = [
      ["../../frontend/blocks/workbench.html", ["workbench-disabled", "workbench-error", "workbench-content"], "workbench-disabled"],
      ["../../frontend/blocks/tasks.html", ["tasks-disabled", "tasks-tasks"], "tasks-disabled"],
      ["../../frontend/blocks/guardrails.html", ["runner-history-disabled", "runner-task-list"], "runner-history-disabled"],
    ];
    for (const [path, ids, disabledId] of blocks) {
      const html = readFileSync(new URL(path, import.meta.url), "utf8");
      for (const id of ids) {
        assert.match(html, new RegExp(`<[^>]+\\bhidden\\b[^>]*\\bid="${id}"|<[^>]+\\bid="${id}"[^>]*\\bhidden\\b`), `${id} starts hidden`);
      }
      assert.ok(html.includes(DISABLED_TEXT), `${disabledId} shows the shared disabled explanation`);
    }
  });

  test("pending probe hides forms and hint and blocks submit, then 200 reveals the forms and allows submit", async () => {
    let resolveRules;
    const probe = new Promise((resolve) => { resolveRules = resolve; });
    const { view, nodes, calls, submitForm, flush } = mountWorkbench(() => probe);

    view.show("workbench");
    await flush();
    assert.equal(calls.rules, 1);
    assert.equal(calls.taskPages, 0);
    assert.equal(calls.qaAccounts, 0);
    assert.equal(nodes.get("workbench-content").hidden, true);
    assert.equal(nodes.get("workbench-disabled").hidden, true);
    assert.equal(nodes.get("workbench-error").hidden, true);
    assert.equal(await submitForm(), true);
    assert.deepEqual(calls.started, []);

    resolveRules({ agents: [], limits: { minutes: 30, output_mib: 1, concurrency: 1 }, guideline: { lines: 300, hours: 2 } });
    await flush();
    assert.equal(nodes.get("workbench-content").hidden, false);
    assert.equal(nodes.get("workbench-disabled").hidden, true);
    assert.equal(nodes.get("workbench-error").hidden, true);
    assert.equal(calls.taskPages, 1);
    assert.equal(calls.qaAccounts, 1);
    assert.equal(await submitForm(), true);
    assert.deepEqual(calls.started, [{ issue: 71, title: "Hero", prompt: "Goal:\nFix it", agent: "ollama" }]);
  });

  test("404 shows the disabled hint, hides the forms and makes no further requests", async () => {
    const { view, nodes, calls, timers, submitForm, flush } = mountWorkbench(async () => {
      throw Object.assign(new Error("Unknown endpoint"), { status: 404 });
    });

    view.show("workbench");
    await flush();
    assert.equal(calls.rules, 1);
    assert.equal(calls.taskPages, 0);
    assert.equal(calls.qaAccounts, 0);
    assert.equal(timers.size, 0);
    assert.equal(nodes.get("workbench-disabled").hidden, false);
    assert.equal(nodes.get("workbench-content").hidden, true);
    assert.equal(nodes.get("workbench-error").hidden, true);

    view.show("tasks");
    view.show("guardrails");
    view.show("workbench");
    assert.equal(await submitForm(), true);
    await flush();
    assert.equal(calls.rules, 1);
    assert.equal(calls.taskPages, 0);
    assert.equal(calls.qaAccounts, 0);
    assert.deepEqual(calls.started, []);
    assert.equal(timers.size, 0);
  });

  test("500 or network error shows the error state instead of the forms or hint and keeps submit blocked", async () => {
    let attempt = 0;
    const { view, nodes, calls, timers, submitForm, flush } = mountWorkbench(async () => {
      attempt += 1;
      if (attempt === 1) throw Object.assign(new Error("Internal Server Error"), { status: 500 });
      throw new TypeError("Failed to fetch");
    });

    view.show("workbench");
    await flush();
    assert.equal(calls.rules, 1);
    assert.equal(calls.taskPages, 0);
    assert.equal(calls.qaAccounts, 0);
    assert.equal(nodes.get("workbench-content").hidden, true);
    assert.equal(nodes.get("workbench-disabled").hidden, true);
    assert.equal(nodes.get("workbench-error").hidden, false);
    assert.match(nodes.get("workbench-error-text").textContent, /Workbench API: Internal Server Error · retrying/);
    assert.equal(await submitForm(), true);
    assert.deepEqual(calls.started, []);
    assert.equal(timers.size, 1);

    const [retry] = [...timers.values()];
    retry.fn();
    await flush();
    assert.equal(calls.rules, 2);
    assert.equal(nodes.get("workbench-content").hidden, true);
    assert.equal(nodes.get("workbench-disabled").hidden, true);
    assert.equal(nodes.get("workbench-error").hidden, false);
    assert.match(nodes.get("workbench-error-text").textContent, /Workbench API: Failed to fetch · retrying/);
    assert.equal(await submitForm(), true);
    assert.deepEqual(calls.started, []);
  });

  test("404 shows the disabled explanation and no loading state in Tasks & revisions and Guardrails runner history", async () => {
    const tasksRun = mountWorkbench(async () => {
      throw Object.assign(new Error("Unknown endpoint"), { status: 404 });
    });
    tasksRun.view.show("tasks");
    await tasksRun.flush();
    assert.equal(tasksRun.calls.rules, 1);
    assert.equal(tasksRun.calls.taskPages, 0);
    assert.deepEqual(tasksRun.calls.mounted, []);
    assert.equal(tasksRun.nodes.get("tasks-disabled").hidden, false);
    assert.equal(tasksRun.nodes.get("tasks-disabled").textContent, DISABLED_TEXT);
    assert.equal(tasksRun.nodes.get("tasks-tasks").hidden, true);
    assert.doesNotMatch(tasksRun.nodes.get("tasks-tasks").textContent, /Loading list/);
    assert.equal(tasksRun.timers.size, 0);

    const guardrailsRun = mountWorkbench(async () => {
      throw Object.assign(new Error("Unknown endpoint"), { status: 404 });
    });
    guardrailsRun.view.show("guardrails");
    await guardrailsRun.flush();
    const disclosure = guardrailsRun.nodes.get("runner-history-details");
    disclosure.open = true;
    disclosure.listeners.get("toggle")?.();
    await guardrailsRun.flush();
    assert.equal(guardrailsRun.calls.rules, 1);
    assert.equal(guardrailsRun.calls.taskPages, 0);
    assert.deepEqual(guardrailsRun.calls.mounted, []);
    assert.equal(guardrailsRun.nodes.get("runner-history-disabled").hidden, false);
    assert.equal(guardrailsRun.nodes.get("runner-history-disabled").textContent, DISABLED_TEXT);
    assert.equal(guardrailsRun.nodes.get("runner-task-list").hidden, true);
    assert.doesNotMatch(guardrailsRun.nodes.get("runner-task-list").textContent, /Loading list/);
    assert.equal(guardrailsRun.timers.size, 0);

    let off = false;
    const switchedOff = mountWorkbench(async () => {
      if (off) throw Object.assign(new Error("Unknown endpoint"), { status: 404 });
      return { agents: [], limits: { minutes: 30, output_mib: 1, concurrency: 1 }, guideline: { lines: 300, hours: 2 } };
    });
    switchedOff.view.show("tasks");
    await switchedOff.flush();
    assert.deepEqual(switchedOff.calls.mounted, ["tasks-tasks"]);
    assert.equal(switchedOff.nodes.get("tasks-tasks").hidden, false);
    assert.equal(switchedOff.nodes.get("tasks-disabled").hidden, true);
    switchedOff.view.show("guardrails");
    const details = switchedOff.nodes.get("runner-history-details");
    details.open = true;
    details.listeners.get("toggle")?.();
    await switchedOff.flush();
    assert.deepEqual(switchedOff.calls.mounted, ["tasks-tasks", "runner-task-list"]);
    assert.equal(switchedOff.nodes.get("runner-task-list").hidden, false);
    assert.equal(switchedOff.nodes.get("runner-history-disabled").hidden, true);
    assert.equal(switchedOff.timers.size, 1);

    off = true;
    const [poll] = [...switchedOff.timers.values()];
    poll.fn();
    await switchedOff.flush();
    assert.equal(switchedOff.nodes.get("tasks-disabled").hidden, false);
    assert.equal(switchedOff.nodes.get("tasks-tasks").hidden, true);
    assert.doesNotMatch(switchedOff.nodes.get("tasks-tasks").textContent, /Loading list/);
    assert.equal(switchedOff.nodes.get("runner-history-disabled").hidden, false);
    assert.equal(switchedOff.nodes.get("runner-task-list").hidden, true);
    assert.doesNotMatch(switchedOff.nodes.get("runner-task-list").textContent, /Loading list/);
    assert.equal(switchedOff.timers.size, 0);
  });
});
