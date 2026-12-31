// Workbench controller: page switching inside the workbench area. The pages render themselves (views/workbench.js
// for tasks, views/learning.js and views/guardrails.js from the snapshot); there are no sample records here.
export function initializeWorkbench() {
  return {
    show(name) {
      document.querySelectorAll("#workbench-area .page").forEach((page) => {
        page.hidden = page.id !== `page-${name}`;
      });
    },
  };
}
