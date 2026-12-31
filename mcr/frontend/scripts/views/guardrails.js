import { el, setText } from "../lib/dom.js";
import { giteaLink } from "../lib/gitea.js";
import { createDiagnosticLists } from "./diagnostic-lists.js";

export function renderGuardrails(state) {
  const metric = state.snapshot?.metrics?.["K-43"], items = metric?.value;
  setText("guardrails-summary", Array.isArray(items) ? items.length + " current notices · source failures, current-head CI/review and unanswered decisions" : metric?.unknown_reason ?? "Current guardrail evidence unavailable");
  const root = document.getElementById("guardrails-attention");
  const signature = JSON.stringify(items);
  if (root.dataset.content === signature) return;
  root.dataset.content = signature;
  root.replaceChildren(...(items?.length ? items.slice(0, 5).map(item => el("li", { className: "query-record diagnostic-notice" }, [el("span", { text: item.text }), item.kind === "source"
    ? el("button", { className: "text-button", text: "Source diagnosis ↗", attrs: { type: "button", "data-go": "machine" } })
    : giteaLink(state.snapshot?.objects?.gitea, (item.kind === "decision" ? "issues/" : "pulls/") + item.ref, "Evidence ↗")]))
    : [el("li", { className: "query-record muted", text: Array.isArray(items) ? "No current blocker recorded." : "Current blocker evidence unavailable." })]));
  if (items?.length > 5) root.append(el("li", { className: "query-record muted", text: (items.length - 5) + " further notices; use Decisions below or Evidence for the full current lists." }));
}

export const createGuardrailsView = () => createDiagnosticLists({
  lists: [{ kind: "decisions", node: "guardrails-decisions", initial: { sort: "number" }, stateOptions: ["waiting", "unclear", "decided", "unknown", "closed", "approved", "not_approved"] }, { kind: "effort", node: "guardrails-effort", disclosure: "effort-details", stateOptions: [], initial: { sort: "number" } }],
  onRender: renderGuardrails,
});
