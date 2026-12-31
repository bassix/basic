import { dataList, el, setText } from "../lib/dom.js";
import { formatNumber, shortSha } from "../lib/format.js";
import { giteaLink } from "../lib/gitea.js";
import { mountQueryList } from "../lib/query-list-view.js";

export function createEntryView({ onSelect }) {
  let active = false, latest = null;
  const repository = () => latest?.summary?.repository;
  const signals = mountQueryList(document.getElementById("entry-signals"), { kind: "signals", repository, onSelect });
  const pulls = mountQueryList(document.getElementById("entry-pulls"), { kind: "pulls", repository, onSelect, initial: { state: ["open"] } });
  const work = document.getElementById("entry-work-details");
  work.open = globalThis.matchMedia?.("(min-width: 1151px)").matches ?? false;
  work.addEventListener("toggle", () => { if (active && latest?.summary && work.open) void pulls.activate(); else pulls.deactivate(); });
  const label = (value) => value === null || value === undefined ? "Not established" : formatNumber(value);

  function render(state) {
    latest = state;
    const summary = state.summary;
    if (!summary) return;
    const sprint = summary.sprint;
    setText("entry-sprint", sprint.release ?? "Not established");
    setText("entry-sprint-detail", sprint.reason ?? sprint.label ?? "No active release in the plan.");
    setText("entry-release", sprint.release ?? "Not established");
    setText("entry-release-detail", sprint.goal ?? sprint.reason ?? "Release scope from the active Gitea milestone.");
    setText("entry-open-pulls", label(summary.work.known_open_pulls));
    setText("entry-work-count", `${label(summary.work.known_open_pulls)} collected open PRs`);
    setText("entry-attention-count", label(summary.attention.total));
    setText("entry-attention-detail", summary.attention.reason ?? `${summary.attention.items.length} of ${summary.attention.total} current notices; open evidence for the next action.`);
    const items = summary.attention.items.map((item) => {
      const link = item.kind === "source" ? el("button", { className: "text-button", text: "Source diagnostics ↗", attrs: { type: "button", "data-go": "machine" } })
        : giteaLink(repository(), `${item.kind === "decision" ? "issues" : "pulls"}/${item.ref}`, "Evidence ↗");
      return el("li", {}, [el("span", { text: item.text }), link]);
    });
    const attention = document.getElementById("entry-attention");
    const nextText = items.map((item) => item.textContent).join("\n");
    if (attention.dataset.content !== nextText) {
      attention.dataset.content = nextText;
      attention.replaceChildren(...(items.length ? items : [el("li", { className: "muted", text: summary.attention.total === 0 ? "No current blockers." : "Attention evidence unavailable." })]));
    }
    setText("entry-retention", summary.retention.items.map((item) => item.text).join(" · "));
    const local = summary.local, branches = summary.branches;
    dataList(document.getElementById("entry-local"), [
      ["Local checkout", local ? `${local.branch ?? "detached"} · ${shortSha(local.head)}` : "Git source unavailable"],
      ["Working tree", local ? `${label(local.changed_tracked)} tracked changes · ${label(local.untracked)} untracked` : "Not established"],
      ["Local main", shortSha(local?.main)], ["Gitea develop", shortSha(branches.develop.sha)], ["Gitea main", shortSha(branches.main.sha)],
      ["Log metadata", `${label(summary.usage.log_events)} events · ${label(summary.usage.prompts)} prompts · ${label(summary.usage.sessions)} sessions`],
    ]);
    if (active) {
      void (signals.state.active ? signals.refresh() : signals.activate());
      if (work.open) void (pulls.state.active ? pulls.refresh() : pulls.activate());
    }
  }
  return {
    render,
    show(visible) {
      active = visible;
      if (visible && latest?.summary) { void signals.activate(); if (work.open) void pulls.activate(); }
      else { signals.deactivate(); pulls.deactivate(); }
    },
  };
}
