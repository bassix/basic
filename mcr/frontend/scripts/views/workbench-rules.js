// Workbench guardrails (plan/50-control-room/54-workbench.md, R-54-14 to R-54-16): the permissions per agent, the
// limits and approvals from GET /api/workbench/rules, and every task against the guideline. Runtime data as text only.
import { dataList, el, setText } from "../lib/dom.js";
import { stateTag } from "../lib/states.js";


// taskAgainstGuideline rates one task: run time in minutes (until now while it runs) against the hours and added
// product lines against the lines of the guideline; unknown stays unknown.
export function taskAgainstGuideline(task, guideline, now = Date.now()) {
  const start = Date.parse(task.created_at);
  const end = task.ended_at ? Date.parse(task.ended_at) : now;
  const minutes = Number.isFinite(start) && Number.isFinite(end) ? Math.max(0, Math.round((end - start) / 60000)) : null;
  const lines = task.lines?.product ?? null;
  return {
    minutes,
    minutesState: minutes === null ? "unknown" : minutes <= guideline.hours * 60 ? "within" : "above",
    lines,
    linesState: lines === null ? "unknown" : lines < guideline.lines ? "within" : "above",
  };
}

export function renderWorkbenchRules({ rules, tasks, runningTotal = tasks?.length ?? null }) {
  setText("runner-summary", rules ? rules.limits.minutes + " minutes per run · " + rules.limits.output_mib + " MiB output · concurrency " + rules.limits.concurrency + " · " + (runningTotal ?? "Unknown") + " running" : "Runner permissions and limits unavailable");
  const root = document.getElementById("agent-rules-table");
  const signature = JSON.stringify(rules?.agents);
  if (root.dataset.content !== signature) {
    root.dataset.content = signature;
    root.replaceChildren(...(rules?.agents?.length ? rules.agents.map(agent => {
      const detail = el("dl", { className: "data-list" });
      dataList(detail, [["Model", agent.model], ["Sandbox", agent.sandbox], ["Reads", agent.read], ["Network", agent.network], ["May write", agent.write ? "Yes" : "No"], ["May push", agent.push ? "Yes" : "No"]]);
      return el("details", { className: "diagnostic-card" }, [el("summary", {}, [el("strong", { text: agent.label + (agent.default ? " (default)" : "") }), stateTag("recorded", { label: agent.write ? "may write" : "read only" })]), detail]);
    }) : [el("p", { className: "muted", text: rules ? "No runner agents configured." : "Runner permissions unavailable." })]));
  }
  const limits = document.getElementById("limit-table");
  dataList(limits, rules ? [["Run time per task", rules.limits.minutes + " minutes, then the process group ends"], ["Output per task", rules.limits.output_mib + " MiB, then the process group ends"], ["Concurrent tasks", rules.limits.concurrency], ...rules.approvals.map(text => ["Approval", text])]
    : [["Limits", "Runner limits unavailable"]]);
}
