import { fetchSnapshot } from "../lib/api.js";
import { mountQueryList } from "../lib/query-list-view.js";
import { detailEntries, planningRecords } from "../lib/planning-records.js";
import { setText } from "../lib/dom.js";

export function createPlanningLists(view, kinds, { onSelect } = {}) {
  let latest = null, active = false;
  let detailRequest, detailRevision;
  const repository = () => latest?.snapshot?.objects?.gitea ?? latest?.summary?.repository;
  async function detailsFor(kind, item) {
    let snapshot = latest?.snapshot;
    if (!snapshot && view === "backlog") {
      const revision = latest?.revision;
      if (!detailRequest || detailRevision !== revision) {
        detailRevision = revision;
        const request = fetchSnapshot();
        detailRequest = request;
        request.catch(() => { if (detailRequest === request) detailRequest = null; });
      }
      snapshot = (await detailRequest).snapshot;
    }
    if (!snapshot) return null;
    let entries;
    if (kind === "issues") {
      const issue = snapshot.objects?.gitea?.issues?.find(value => value.number === item.number);
      if (!issue) return null;
      entries = [["Title", issue.title], ["Kind", issue.kind], ["Labels", (issue.labels ?? []).join(" · ")], ["Milestone", issue.milestone?.title], ["State", issue.state], ["Pull request", issue.pull ? "#" + issue.pull.number + " · " + issue.pull.state + (issue.pull.link === "refs" ? " (reference only)" : " (closing link)") : "None recorded"], ["Updated", issue.updated_at]];
    } else {
      const record = [...planningRecords(snapshot, kind)].find(value => value.id === item.id);
      if (!record) return null;
      entries = detailEntries(record);
    }
    return [["Evidence revision", "Details from collected snapshot " + snapshot.revision + "; the list updates separately."], ...entries];
  }
  const lists = kinds.map(kind => mountQueryList(document.getElementById(view + "-" + kind), {
    kind, repository, onSelect,
    ...(kind !== "pulls" ? { detailsFor: item => detailsFor(kind, item) } : {}),
    initial: kind === "issues" ? { state: ["open"] } : ["releases", "sprints", "milestones"].includes(kind) ? { sort: "version", direction: "desc" } : {},
  }));
  function updateLists() {
    // A cold Backlog can request its two bounded lists while the repository summary is loading.
    if (!active || (latest?.revision == null && view !== "backlog")) return;
    const revision = latest?.revision;
    for (const list of lists) {
      const state = list.state;
      const result = state.pending ?? state.result;
      const current = result?.available && result.revision === revision && !result.outdated && !state.error;
      if (!state.active) void list.activate({ reuse: current });
      else if (!current && revision != null) void list.refresh(revision);
      list.syncRepository();
    }
  }
  return {
    show(visible) {
      if (visible === active) return;
      active = visible;
      if (active) updateLists();
      else for (const list of lists) list.deactivate();
    },
    render(state) {
      latest = state;
      const snapshot = state.snapshot;
      const sprint = snapshot?.metrics?.["K-01"];
      const activeRelease = snapshot?.metrics?.["K-05"]?.value?.find?.((m) => m.number === sprint?.value?.value);
      const summary = view === "releases" ? (activeRelease ? `${activeRelease.label}: ${activeRelease.open} open and ${activeRelease.closed} closed issues. Goal: ${activeRelease.goal}` : sprint?.unknown_reason ?? sprint?.value?.reason ?? "Active release evidence unavailable")
        : view === "evidence" ? "Head CI, local reports and reviews are independent observations. Incomplete collection is named on each list."
        : "Search and filter the current collected issues and milestones.";
      setText(view + "-summary", summary);
      updateLists();
    },
  };
}
