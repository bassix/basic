// Server-side Git in a task worktree (54-workbench.md, security): attributes only from the commit the task branched
// from, the merge base with origin/develop, which no agent can move, and no hooks (the repository sets
// core.hooksPath=.githooks). Neither a .gitattributes nor a hook the agent wrote or committed can make the server run a
// command outside the agent's sandbox.
export const NO_HOOKS = ["-c", "core.hooksPath=/dev/null"];
// The index was written on the host; in the container every file has another inode and owner, and without this Git reads the content of all files on every status or diff.
const STAT_CONFIG = ["-c", "core.checkStat=minimal", "-c", "core.trustctime=false"];

// safeArgs: the options in front of every Git call in a task worktree, for the trusted base commit.
export const safeArgs = (base) => [`--attr-source=${base}`, ...NO_HOOKS, ...STAT_CONFIG];

// baseOf finds the trusted base of a worktree; `git(args, cwd)` resolves with the standard output.
export async function baseOf(git, cwd) {
  const sha = (await git([...NO_HOOKS, "merge-base", "HEAD", "refs/remotes/origin/develop"], cwd)).trim();
  if (!/^[0-9a-f]{40}$/.test(sha)) throw Object.assign(new Error("No base commit for the task worktree"), { code: "GIT", expose: true });
  return sha;
}
