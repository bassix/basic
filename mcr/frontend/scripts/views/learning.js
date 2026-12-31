import { el, setText } from "../lib/dom.js";
import { fetchRetrospective } from "../lib/api.js";
import { parseMarkdown, renderMarkdown } from "../lib/markdown.js";
import { createDiagnosticLists } from "./diagnostic-lists.js";

export function createLearningView({ openDetail, updateDetail }) {
  async function open(target) {
    if (target.kind !== "retro") return;
    const title = "Retrospective #" + target.number;
    const opening = openDetail(title, [el("p", { text: "Loading project retrospective…" })], { wide: true });
    try {
      const result = await fetchRetrospective(target.number);
      if (result.number !== target.number || typeof result.markdown !== "string" || result.markdown.length > 131072) throw new Error("Invalid retrospective response");
      const nodes = result.withheld ? [el("p", { className: "warning-text", text: "Retrospective withheld: " + result.withheld })]
        : [el("div", { className: "markdown" }, renderMarkdown(parseMarkdown(result.markdown)))];
      if (result.truncated) nodes.push(el("p", { className: "warning-text", text: "Only complete lines within the first 128 KiB are shown." }));
      updateDetail(opening, title, nodes, { wide: true });
    } catch { updateDetail(opening, title, [el("p", { className: "warning-text", text: "Retrospective unavailable. The collected file may have changed or been removed." })]); }
  }
  return createDiagnosticLists({
    lists: [{ kind: "retros", node: "learning-retros", stateOptions: ["complete", "incomplete"], initial: { sort: "number" } }, { kind: "lessons", node: "learning-lessons", stateOptions: [], initial: { sort: "number" } }],
    onSelect: target => void open(target),
    onRender(state) {
      const source = state.snapshot?.objects?.retro;
      setText("learning-summary", source ? source.retros.length + " collected retrospectives · " + (source.lessons?.length ?? "Unknown") + " lessons" : "Retrospective source unavailable");
      setText("lesson-summary", source?.lessons ? source.lessons.length + " lessons in plan/01-lessons.md · From this project" : "Lesson section unavailable; missing records are not zero.");
    },
  });
}
