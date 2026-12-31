// Wiring of the workbench (plan/50-control-room/54-workbench.md): the runner with the real issue check (read token
// MCR_GITEA_TOKEN), worktrees, process start and the pull request with the Claude work token.
import { createClient } from "../adapters/gitea.mjs";
import { startProcess } from "./process.mjs";
import { createPullCreator } from "./pull.mjs";
import { createTaskRunner, TaskError } from "./tasks.mjs";
import { createWorktrees } from "./worktree.mjs";

// issueChecker answers "open", "closed" (also a pull request, which is no issue) or "missing".
export function issueChecker(gitea, fetchImpl = fetch) {
  if (!gitea.url || !gitea.token) return async () => Promise.reject(new TaskError(503, "Gitea is not configured; tasks need an issue check"));
  const get = createClient({ ...gitea, token: gitea.token, fetchImpl });
  return async (number) => {
    try {
      const issue = await get(`/issues/${number}`);
      return issue.state === "open" && !issue.pull_request ? "open" : "closed";
    } catch (error) {
      if (error.code === "NOT_FOUND") return "missing";
      throw new TaskError(503, "Gitea is not reachable for the issue check");
    }
  };
}

export function createWorkbench({ config, store, redact }) {
  return createTaskRunner({
    store,
    root: config.projectRoot,
    issueState: issueChecker(config.gitea),
    worktrees: createWorktrees({ root: config.projectRoot }),
    startProcess,
    redact,
    // Without the work token or Gitea a pull request is refused with 503; tasks still run.
    pullRequest: config.workbench.pullToken && config.gitea.url ? createPullCreator({ root: config.projectRoot, gitea: config.gitea, token: config.workbench.pullToken }) : null,
  });
}
