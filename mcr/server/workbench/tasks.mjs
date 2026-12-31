// Task runner of the workbench (plan/50-control-room/54-workbench.md, R-54-02 to R-54-09): a task names an open
// issue, gets its own worktree and branch, runs one agent at a time and uses the shared private SQLite store.
// I/O comes in as functions (issue check, worktrees, process start), so the rules are testable without agents, Git or
// Gitea. The agents log prompt and answer themselves through their hooks (agents.mjs).
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { agentEnv, AGENTS, taskPreamble } from "./agents.mjs";
import { slugOf, worktreeOf } from "./worktree.mjs";

export const TASK_LIMITS = Object.freeze({ timeoutMs: 30 * 60 * 1000, maxBytes: 1024 * 1024, tailBytes: 64 * 1024 });
// While a task runs, its added lines are counted every 15 s, so the guardrails see a running task grow (R-54-15).
const SAMPLE_MS = 15000;
const FINALIZATION_DELAYS = [0, 100, 500, 1500];
const FINALIZING_REASON = "Result awaiting storage; retry starting a task or restart the service";
const MEMORY_ONLY_REASON = "Result awaiting storage in memory only; repair storage and retry Start. Do not restart yet.";
const ID = /^[a-z0-9]{8}$/;
// Fields the API shows (positive list); prompt and diff only in the detail, output and diff always redacted (R-54-07).
const PUBLIC_FIELDS = ["id", "issue", "title", "agent", "state", "reason", "exit", "created_at", "ended_at", "branch", "worktree", "changed", "lines", "pull"];

export class TaskError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const newId = () => [...randomBytes(8)].map((byte) => "abcdefghijklmnopqrstuvwxyz0123456789"[byte % 36]).join("");

export function createTaskRunner({ store, root, issueState, worktrees, startProcess, redact, pullRequest = null, limits = TASK_LIMITS, sampleMs = SAMPLE_MS, clock = () => new Date(), makeId = newId, wait = pause }) {
  const repository = store.tasks;
  const tasks = new Map();
  const finalizing = new Map();
  repository.observePendingCompletion(() => finalizing.size > 0);
  let busy = null;
  let starting = null;
  let stopping = false;
  let running = null;
  const pulling = new Set();
  const save = (task) => Object.assign(task, repository.save(task));
  const outputOf = (task) => (running?.task === task ? running.process.output() : task.output);
  const sanitizationFailure = (error) => ["CREDENTIAL_KEY_COLLISION", "STORAGE_COMPLEXITY", "TASK_RECORD"].includes(error?.code);
  // Keep credential-bearing keys intact until the recursive policy has made the whole entry private.
  const safeText = (text) => redact(repository.safeText(text ?? "")).text;
  function publicOutput(task) {
    try { return safeText(outputOf(task)); }
    catch (error) {
      if (!sanitizationFailure(error)) throw error;
      return "Output withheld: credential sanitization failed";
    }
  }
  const publicTask = (task, { detail = false } = {}) => ({
    ...Object.fromEntries(PUBLIC_FIELDS.map((field) => [field, task[field] ?? null])),
    output: publicOutput(task),
    ...(detail ? { prompt: task.prompt, diff: task.diff ?? null } : {}),
  });
  const recovered = new Map(repository.pendingFinalizations().map(task => [task.id, task]));
  for (const task of repository.all()) {
    // A run does not survive a restart of the service.
    tasks.set(task.id, task);
    if (recovered.has(task.id)) {
      const result = recovered.get(task.id);
      finalizing.set(task.id, { result, staged: true });
      Object.assign(task, result, { state: "finalizing", reason: FINALIZING_REASON });
      continue;
    }
    if (task.state !== "running") continue;
    Object.assign(task, { state: "failed", reason: "service restarted", ended_at: clock().toISOString() });
    save(task);
  }

  async function persistFinalizations() {
    for (const [id, entry] of finalizing) {
      for (const delay of FINALIZATION_DELAYS) {
        if (delay) await wait(delay);
        try {
          if (!entry.staged) { repository.stageFinalization(entry.result); entry.staged = true; }
          const saved = repository.commitFinalization(entry.result);
          Object.assign(tasks.get(id), saved);
          finalizing.delete(id);
          break;
        } catch {
          // Fixed public status, never the database/path/credential-bearing error text.
          // Keep both the in-memory result and, once staged, the private atomic journal.
          Object.assign(tasks.get(id), { state: "finalizing", reason: entry.staged ? FINALIZING_REASON : MEMORY_ONLY_REASON });
        }
      }
    }
  }
  if (finalizing.size) busy = persistFinalizations().finally(() => { busy = null; });

  async function finish(task, process) {
    // A failed count keeps the last known value; samples never overlap, and once the run ended no sample writes: the
    // final count below waits for a sample in flight and then decides.
    let sample = null;
    const sampler = setInterval(() => {
      if (sample) return;
      sample = worktrees
        .lines(task.id)
        .then((lines) => {
          if (task.state === "running") task.lines = lines;
        }, () => {})
        .finally(() => (sample = null));
    }, sampleMs);
    sampler.unref?.();
    const { code, reason, output } = await process.done.catch(() => ({ code: null, reason: "Agent completion failed", output: "Agent completion failed" }));
    clearInterval(sampler);
    await sample;
    const state = reason === "cancelled" ? "cancelled" : reason === "timeout" ? "timeout" : code === 0 && !reason ? "succeeded" : "failed";
    const changed = await worktrees.changedFiles(task.id).catch(() => null);
    const diff = changed?.length ? await worktrees.diff(task.id).catch(() => null) : "";
    // Unknown stays unknown: a failed inspection is null, zero only for a successful empty result.
    const lines = changed === null ? null : changed.length ? await worktrees.lines(task.id).catch(() => null) : { product: 0, tests: 0, docs: 0 };
    let result;
    try {
      result = repository.safe({ ...task, state, reason, exit: code, ended_at: clock().toISOString(), output: safeText(output), changed, lines, diff: diff === null ? null : safeText(diff) });
    } catch (error) {
      if (!sanitizationFailure(error)) throw error;
      // Keep the previous safe task untouched; an unsafe result is explicitly withheld,
      // never published from the mutable task map or offered for creating a pull request.
      result = { ...task, state: "failed", reason: "credential sanitization failed", exit: code, ended_at: clock().toISOString(), output: "Result withheld: credential sanitization failed", changed: null, lines: null, diff: null };
    }
    finalizing.set(task.id, { result, staged: false });
    Object.assign(task, result, { state: "finalizing", reason: MEMORY_ONLY_REASON });
    running = null;
    await persistFinalizations();
  }

  async function launch({ issue, title, prompt, agent }) {
    const state = await issueState(issue);
    if (state !== "open") throw new TaskError(422, state === "missing" ? `Issue #${issue} does not exist` : `Issue #${issue} is not an open issue`);
    let id = makeId();
    while (tasks.has(id)) id = makeId();
    title = repository.safeText(title);
    prompt = repository.safeText(prompt);
    const task = repository.safe({ id, issue, title, agent, prompt, state: "running", reason: null, exit: null, created_at: clock().toISOString(), ended_at: null, branch: `feature/wb-${id}-${slugOf(title)}`, worktree: worktreeOf(id), output: "", changed: [], lines: null });
    await worktrees.create(id, task.branch);
    tasks.set(id, task);
    if (stopping) {
      Object.assign(task, { state: "cancelled", reason: "service stopping", ended_at: clock().toISOString() });
      save(task);
      throw new TaskError(503, "The service is stopping");
    }
    save(task);
    const spec = AGENTS[agent];
    const cwd = join(root, task.worktree);
    running = { task, process: startProcess({ command: spec.command, args: spec.args, cwd, env: agentEnv(issue, { fixed: spec.env }), input: `${taskPreamble(cwd)}\n\n${prompt}`, ...limits }) };
    busy = finish(task, running.process).catch(async () => {
      // Unexpected producer errors also finish explicitly; never leak an error or reject unobserved.
      if (!finalizing.has(task.id)) {
        const result = { ...task, state: "failed", reason: "Task completion failed", ended_at: clock().toISOString(), output: "Result withheld: task completion failed", changed: null, lines: null, diff: null };
        finalizing.set(task.id, { result, staged: false });
        Object.assign(task, result, { state: "finalizing", reason: MEMORY_ONLY_REASON });
      }
      running = null;
      await persistFinalizations();
    }).finally(() => { busy = null; });
    return publicTask(task);
  }

  return {
    page(params) {
      const page = repository.page(params, { finalizing: [...finalizing.keys()] });
      // Only overlay line samples of already selected running IDs. SQLite remains authoritative
      // for membership, filters, ordering, totals and saved results/prompts.
      return { ...page, items: page.items.map(item => {
        const live = tasks.get(item.id);
        if (item.state !== "running" || live?.state !== "running" || !live.lines) return item;
        return { ...item, lines: Object.fromEntries(["product", "tests", "docs"].map(key =>
          [key, Number.isSafeInteger(live.lines[key]) && live.lines[key] >= 0 ? live.lines[key] : null])) };
      }) };
    },
    list: () => [...tasks.values()].sort((a, b) => b.created_at.localeCompare(a.created_at)).map((task) => publicTask(task)),
    get: (id) => (ID.test(id) && tasks.has(id) ? publicTask(tasks.get(id), { detail: true }) : null),

    // start checks the issue, creates worktree and branch and starts the agent; one task at a time (R-54-05). Once
    // shutdown began, no agent starts any more, also not from a start that was already checking the issue.
    async start(input) {
      if (stopping) throw new TaskError(503, "The service is stopping");
      if (busy) throw new TaskError(409, "A task is already running");
      busy = true;
      starting = (async () => {
        if (finalizing.size) await persistFinalizations();
        if (finalizing.size) throw new TaskError(503, [...finalizing.values()].some(entry => !entry.staged) ? MEMORY_ONLY_REASON : FINALIZING_REASON);
        return launch(input);
      })();
      try {
        return await starting;
      } catch (error) {
        busy = null;
        throw error;
      } finally {
        starting = null;
      }
    },

    // pull opens the one pull request of a finished task with changes, only on an explicit request (R-54-12).
    async pull(id) {
      const task = ID.test(id) ? tasks.get(id) : null;
      if (!task) throw new TaskError(404, "Task unknown");
      if (!pullRequest) throw new TaskError(503, "No work token configured for pull requests");
      if (["running", "finalizing"].includes(task.state)) throw new TaskError(409, "The task is still running or saving its result");
      if (task.pull) throw new TaskError(409, "The task already has a pull request");
      if (!task.changed?.length) throw new TaskError(422, "The task changed no files");
      if (pulling.has(id)) throw new TaskError(409, "A pull request is being created");
      pulling.add(id);
      try {
        task.pull = await pullRequest(task);
        save(task);
        return publicTask(task, { detail: true });
      } finally {
        pulling.delete(id);
      }
    },

    cancel(id) {
      if (!running || running.task.id !== id) throw new TaskError(409, "The task is not running");
      running.process.cancel();
      return publicTask(running.task);
    },

    // idle resolves when no task runs (for tests); shutdown refuses new starts, waits for a start in progress, cancels
    // the running task and waits for its end.
    assertCanStop() {
      if (running || starting || [...finalizing.values()].some(entry => !entry.staged)) throw new TaskError(503, "A task result has no durable copy; restore storage before shutdown");
    },
    idle: () => Promise.resolve(busy === true ? null : busy),
    async shutdown() {
      stopping = true;
      await starting?.catch(() => {});
      running?.process.cancel();
      await (busy === true ? null : busy);
      if (finalizing.size) await persistFinalizations();
      if ([...finalizing.values()].some(entry => !entry.staged)) throw new TaskError(503, "A task result has no durable copy; restore storage before shutdown");
    },
  };
}
