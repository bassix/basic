// Cockpit controller: view switching inside the cockpit area and the shared detail dialog. The views render
// themselves from the snapshot (views/); there are no sample records here.
import { el } from "./lib/dom.js";

export function initializeCockpit(navigate) {
  function setView(view) {
    document.querySelectorAll("#cockpit-area .view").forEach((node) => {
      node.hidden = node.id !== `view-${view}`;
    });
  }
  const dialog = document.getElementById("detail-dialog");
  // Every opening and every closing starts a new generation; a late answer may only update its own generation.
  let generation = 0;
  function fill(title, nodes, wide) {
    document.getElementById("detail-body").replaceChildren(el("h2", { text: title, attrs: { id: "detail-title" } }), ...nodes);
    dialog.classList.toggle("wide", wide);
  }
  // openDetail shows nodes built by the caller (DOM construction with textContent only); `wide` for log messages.
  // Returns the generation of this opening for updateDetail.
  function openDetail(title, nodes, { wide = false } = {}) {
    generation += 1;
    fill(title, nodes, wide);
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
    return generation;
  }
  // updateDetail replaces the content only while the dialog still shows that opening; false otherwise.
  function updateDetail(id, title, nodes, { wide = false } = {}) {
    if (id !== generation || !dialog.open) return false;
    fill(title, nodes, wide);
    return true;
  }
  dialog.addEventListener("close", () => {
    generation += 1;
  });
  document.getElementById("close-cockpit-dialog").addEventListener("click", () => dialog.close());
  document.addEventListener("keydown", (event) => {
    if (event.key === "1" && !event.metaKey && !event.ctrlKey && !event.altKey && !["INPUT", "SELECT", "TEXTAREA"].includes(document.activeElement.tagName) && !document.querySelector("dialog[open]")) navigate("dashboard");
  });
  return { show: setView, openDetail, updateDetail };
}
