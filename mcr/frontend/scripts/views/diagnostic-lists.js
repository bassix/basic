import { mountQueryList } from "../lib/query-list-view.js";
import { diagnosticDetails } from "../lib/diagnostic-records.js";

export function createDiagnosticLists({ lists, onRender, onSelect, onTick = null }) {
  let latest = null, visible = false;
  const entries = lists.map(({ kind, node, disclosure, ...options }) => {
    const details = disclosure ? document.getElementById(disclosure) : null;
    const controller = mountQueryList(document.getElementById(node), {
      kind, repository: () => latest?.snapshot?.objects?.gitea, onSelect,
      detailsFor: item => diagnosticDetails(latest?.snapshot, kind, item), ...options,
    });
    const sync = (refresh = false) => {
      if (!visible || !latest?.snapshot || details && !details.open) controller.deactivate();
      else if (!controller.state.active) void controller.activate();
      else if (refresh) void controller.refresh();
    };
    details?.addEventListener("toggle", () => sync());
    return { sync };
  });
  return {
    render(state) { latest = state; onRender?.(state); for (const entry of entries) entry.sync(true); },
    show(active) { visible = active; for (const entry of entries) entry.sync(); },
    tick(state) { onTick?.(state); },
  };
}
