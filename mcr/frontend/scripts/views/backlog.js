import { createPlanningLists } from "./planning-lists.js";
export const createBacklogView = () => createPlanningLists("backlog", ["issues", "milestones"]);
