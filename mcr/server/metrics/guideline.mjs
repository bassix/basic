// Work package against the guideline values of version 3 of the way of working (K-64, issue #46; replaces the token
// budget of version 2): product lines of the PR against 300, agent time from the log against two hours, review rounds
// and tokens as information. Pure functions without I/O; a value without a source is unknown, never "within".

import { pullOfIssue } from "./project.mjs";

export const GUIDELINE_LINES = 300;
export const GUIDELINE_MINUTES = 120;
const EXCLUDED_KINDS = new Set(["release", "decision", "lesson"]);

// limitState: above the limit is "above"; within it only with complete data ("at_least" otherwise); no value "unknown".
export const limitState = (value, limit, complete = true) => (value === null ? "unknown" : value > limit ? "above" : complete ? "within" : "at_least");

// reviewsOf counts the submitted reviews by others than the author; null while the reviews are not fetched.
const reviewsOf = (pull) => (Array.isArray(pull?.reviews) ? pull.reviews.filter((r) => r.reviewer && r.reviewer !== pull.author && r.state !== "PENDING").length : null);
const linesOf = (part) => (part ? part.added + part.removed : null);

// guideline returns one row per work package: the issues in Gitea (without release, decision and lesson issues) plus
// log issues that Gitea does not know (`in_gitea: false`, for example numbers from before the repository rebuild),
// newest first.
export function guideline(byIssue, gitea) {
  if (!byIssue && !gitea) return null;
  const issues = gitea?.issues ?? [];
  const pulls = gitea?.pulls ?? [];
  const issuesComplete = Boolean(gitea) && !gitea.truncated?.includes("issues");
  const fromLog = Object.keys(byIssue ?? {}).filter((key) => key !== "none").map(Number);
  const fromGitea = issues.filter((i) => !EXCLUDED_KINDS.has(i.kind)).map((i) => i.number);
  const numbers = [...new Set([...fromGitea, ...fromLog])].sort((a, b) => b - a);
  return numbers.map((number) => {
    const issue = issues.find((i) => i.number === number) ?? null;
    const usage = byIssue?.[String(number)] ?? null;
    const { pull, link } = pullOfIssue(pulls, number);
    // A size from before the latest change of the PR is not the current diff: unknown, never "within".
    const size = pull?.size_current ? pull.size : null;
    const lines = linesOf(size?.product);
    const minutes = usage?.active_minutes ?? null;
    return {
      issue: number,
      title: issue?.title ?? null,
      state: issue?.state ?? null,
      in_gitea: issue ? true : issuesComplete ? false : null,
      pull: pull ? { number: pull.number, state: pull.state, link } : null,
      lines,
      lines_tests: linesOf(size?.tests),
      lines_docs: linesOf(size?.docs),
      lines_state: limitState(lines, GUIDELINE_LINES, size?.complete !== false),
      minutes,
      minutes_state: limitState(minutes, GUIDELINE_MINUTES),
      reviews: reviewsOf(pull),
      review_runs: usage?.review_threads ?? null,
      tokens: usage ? Object.fromEntries(["claude", "codex", "ollama"].map((agent) => [agent, usage.agents[agent]?.tokens ?? null])) : null,
    };
  });
}
