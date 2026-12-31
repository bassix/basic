// Pull request of a finished task (plan/50-control-room/54-workbench.md, R-54-12, issue #134): the server commits the
// worktree, pushes the branch over the machine's SSH remote and opens a PR to develop with the Claude work token. The
// token goes only into the Authorization header of the Gitea requests, never into process arguments or the response.
// The push skips the local pre-push hook, a convenience per R-10-22; CI checks the pull request. Every stage can be
// repeated: commit only with changes, the push is idempotent, and an existing PR of the branch is found, not doubled.
import { execFile } from "node:child_process";
import { join } from "node:path";
import { baseOf, safeArgs } from "./git-safe.mjs";
import { TaskError } from "./tasks.mjs";

const GIT_ENV_NAMES = ["PATH", "HOME", "SSH_AUTH_SOCK"];

export function createPullCreator({ root, gitea, token, env = process.env, run = execFile, fetchImpl = fetch }) {
  const gitEnv = { ...Object.fromEntries(GIT_ENV_NAMES.filter((name) => env[name]).map((name) => [name, env[name]])), LANG: "C", GIT_TERMINAL_PROMPT: "0" };
  const git = (args, cwd) =>
    new Promise((resolve, reject) => {
      run("git", args, { cwd, env: gitEnv, timeout: 120000, maxBuffer: 1024 * 1024 }, (error, stdout) => (error ? reject(new TaskError(502, `git ${args[0]} failed`)) : resolve(String(stdout ?? ""))));
    });

  const api = `${gitea.url}/api/v1/repos/${encodeURIComponent(gitea.owner)}/${encodeURIComponent(gitea.repo)}/pulls`;
  const request = async (url, init = {}) => {
    try {
      return await fetchImpl(url, { redirect: "error", signal: AbortSignal.timeout(10000), ...init, headers: { Authorization: `token ${token}`, Accept: "application/json", ...init.headers } });
    } catch {
      throw new TaskError(502, "Gitea is not reachable for the pull request");
    }
  };
  const result = (pull) => ({ number: pull.number, url: typeof pull.html_url === "string" && pull.html_url.startsWith(`${gitea.url}/`) ? pull.html_url : null });

  return async function createPull(task) {
    const cwd = join(root, task.worktree);
    // Attributes from the base the task branched from, also on a retry after the task commit (git-safe.mjs).
    const safe = safeArgs(await baseOf(git, cwd));
    await git([...safe, "add", "--all"], cwd);
    if ((await git([...safe, "status", "--porcelain"], cwd)).trim()) await git([...safe, "commit", "--quiet", "--no-verify", "-m", `${task.title} (workbench task ${task.id})`, "-m", `Refs #${task.issue}`], cwd);
    await git([...safe, "push", "--quiet", "--no-verify", "origin", `HEAD:refs/heads/${task.branch}`], cwd);
    // A PR of an earlier attempt whose answer got lost is found by base and head instead of opening a second one; any
    // answer other than "found" or "not found" aborts, so an unclear state never opens a duplicate.
    const lookup = await request(`${api}/develop/${encodeURIComponent(task.branch)}`);
    if (lookup.ok) return result(await lookup.json());
    if (lookup.status !== 404) throw new TaskError(502, `Gitea could not look up the pull request (HTTP ${lookup.status})`);
    const body = [`Workbench task \`${task.id}\` (${task.agent}) for #${task.issue}; prompt and answer are in \`ai-log/\` with the issue.`, "", "Review and merge follow the usual process; the MCR never merges.", "", `Refs #${task.issue}`].join("\n");
    const response = await request(api, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ head: task.branch, base: "develop", title: task.title, body }) });
    if (!response.ok) throw new TaskError(502, `Gitea refused the pull request (HTTP ${response.status})`);
    return result(await response.json());
  };
}
