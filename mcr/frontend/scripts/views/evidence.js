import { createPlanningLists } from "./planning-lists.js";
export const createEvidenceView = ({ openPull }) => createPlanningLists("evidence", ["pulls", "runs"], { onSelect: target => openPull(target.number) });
