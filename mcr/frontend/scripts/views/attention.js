// Dashboard attention uses current blockers; retention remains informational.
import { el } from "../lib/dom.js";

export function renderAttention(id, state, empty) {
  const list = document.getElementById(id);
  if (!list) return;
  const blockers = state.snapshot?.metrics?.["K-43"]?.value ?? [];
  const notices = state.snapshot?.notices ?? [];
  const items = [...blockers.map((b) => el("li", { className: "tag tone-danger", text: b.text })), ...notices.map((n) => el("li", { className: "muted", text: n.text }))];
  list.replaceChildren(...(items.length ? items : [el("li", { className: "muted", text: empty })]));
}
