// Agents of the workbench (plan/50-control-room/54-workbench.md, E-54-2, R-54-04). Every agent has a fixed argument
// list; the prompt goes to stdin, never into an argument or a shell string. `permissions` describes what the runner
// allows, for the guardrails view (R-54-14). Prompt and answer reach ai-log through the hooks of each tool in the
// worktree (.claude/settings.json, .codex/hooks.json) with AI_ISSUE and AI_LOG_PEER from agentEnv (R-54-09).
export const DEFAULT_AGENT = "ollama";
export const OLLAMA_MODEL = "qwen3-coder-next:q4_K_M";

// Ollama runs in the Claude Code harness against the local Anthropic-compatible endpoint of Ollama: the Codex CLI
// offers this model no shell or edit tools (probe of 2026-10-26). Only localhost, no real key; the fixed value
// "ollama" is the placeholder the endpoint expects.
const LOCAL_OLLAMA = { ANTHROPIC_BASE_URL: "http://localhost:11434", ANTHROPIC_AUTH_TOKEN: "ollama", ANTHROPIC_API_KEY: "", CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1" };

// Fixed instruction before every prompt with the absolute worktree path: in a worktree, Claude Code also names the main
// working copy, and a local model wrote there (probe of 2026-10-26); the permission mode refused it, the task failed.
export const taskPreamble = (cwd) => `Your working directory is ${cwd}, a git worktree. Change files only inside this directory; write every file under this absolute path. Do not commit, push or open pull requests; the workbench does that on request.`;

export const AGENTS = Object.freeze({
  ollama: {
    label: "Ollama",
    command: "claude",
    args: ["-p", "--model", OLLAMA_MODEL, "--permission-mode", "acceptEdits"],
    env: LOCAL_OLLAMA,
    model: OLLAMA_MODEL,
    permissions: { sandbox: "permission mode acceptEdits (edits only)", read: "worktree only", network: "local Ollama only", write: true, push: false },
  },
  codex: {
    label: "Codex",
    command: "codex",
    args: ["exec", "--sandbox", "workspace-write", "--color", "never", "-"],
    model: "codex default",
    permissions: { sandbox: "Codex workspace-write", read: "whole file system as the service user", network: "OpenAI API", write: true, push: false },
  },
  claude: {
    label: "Claude Code",
    command: "claude",
    args: ["-p", "--permission-mode", "acceptEdits"],
    model: "claude default",
    permissions: { sandbox: "permission mode acceptEdits (edits only)", read: "worktree only", network: "Anthropic API", write: true, push: false },
  },
});

// Names an agent may read from the service environment; nothing else passes, so no GITEA_TOKEN*, MCR_GITEA_TOKEN or
// other value from .env reaches an agent.
const ENV_ALLOWLIST = ["PATH", "HOME", "USER", "LOGNAME", "LANG", "LC_ALL", "TERM", "TMPDIR", "CODEX_HOME"];

// agentEnv builds the environment of a run: the allowlist, the fixed values of the agent and the issue of the task for
// the log.
export function agentEnv(issue, { env = process.env, fixed = {} } = {}) {
  const result = Object.fromEntries(ENV_ALLOWLIST.filter((name) => typeof env[name] === "string").map((name) => [name, env[name]]));
  return { ...result, ...fixed, AI_ISSUE: String(issue), AI_LOG_PEER: "workbench" };
}

// workbenchRules: the rules that apply, from this configuration and the runner limits, for the guardrails view
// (R-54-14 to R-54-16); never a token or a path.
export function workbenchRules(limits) {
  return {
    agents: Object.entries(AGENTS).map(([id, agent]) => ({ id, label: agent.label, model: agent.model, default: id === DEFAULT_AGENT, ...agent.permissions })),
    limits: { minutes: limits.timeoutMs / 60000, output_mib: limits.maxBytes / (1024 * 1024), concurrency: 1 },
    guideline: { lines: 300, hours: 2 },
    approvals: ["Every task names an open issue; there are no free prompts.", "A pull request only on an explicit click per task.", "A merge never from the MCR; it stays with the review process."],
  };
}
