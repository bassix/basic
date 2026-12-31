// Tests for the workbench runner (issue #70, plan/50-control-room/54-workbench.md, AK-54-02 to AK-54-04): a stub agent
// with canary tokens, limits, cancel, the log hooks and the restart. Agents, Git and Gitea are replaced by functions; the
// process start runs real Node child processes.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, basename } from "node:path";
import { fileURLToPath } from "node:url";
import { createRedactor } from "../redact.mjs";
import { agentEnv, AGENTS, taskPreamble } from "../workbench/agents.mjs";
import { createOutputTail } from "../workbench/output.mjs";
import { startProcess } from "../workbench/process.mjs";
import { createTaskRunner } from "../workbench/tasks.mjs";
import { boundDiff, countLines, createWorktrees, parseStatus, slugOf } from "../workbench/worktree.mjs";
import { CANARY, harness, ok } from "./helpers/tasks.mjs";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

describe("Agent environment and helpers (R-54-03, R-54-04)", () => {
  test("worktree creation prepares ignored agent configuration before returning", async () => {
    const calls = [];
    const run = (command, args, options, done) => {
      calls.push({ command, args, cwd: options.cwd });
      done(null, "");
    };
    await createWorktrees({ root: "/repo", run }).create("setup001", "feature/387-local-settings");
    assert.deepEqual(calls.map(({ command }) => command), ["git", "git", "bash"]);
    assert.deepEqual(calls[2], { command: "bash", args: ["bin/agent-setup.sh"], cwd: "/repo/.cache/worktrees/wb-setup001" });
  });
  test("failed local setup cleans up only its new worktree and branch", async () => {
    const calls = [];
    const run = (command, args, options, done) => {
      calls.push({ command, args });
      done(command === "bash" ? new Error("setup failed") : null, "");
    };
    await assert.rejects(createWorktrees({ root: "/repo", run }).create("setup002", "feature/387-local-settings"), /Local agent setup failed/);
    assert.deepEqual(calls.slice(-2), [
      { command: "git", args: ["worktree", "remove", "--force", ".cache/worktrees/wb-setup002"] },
      { command: "git", args: ["branch", "-D", "feature/387-local-settings"] },
    ]);
  });
  test("only allowlisted names pass, tokens never; the issue and the peer are set", () => {
    const env = agentEnv(70, { env: { PATH: "/bin", HOME: "/h", GITEA_TOKEN_CLAUDE: CANARY, MCR_GITEA_TOKEN: CANARY, ANTHROPIC_API_KEY: CANARY, OPENAI_API_KEY: CANARY, DATABASE_URL: CANARY } });
    assert.deepEqual(env, { PATH: "/bin", HOME: "/h", AI_ISSUE: "70", AI_LOG_PEER: "workbench" });
  });
  test("Ollama runs in the Claude Code harness against localhost only, without a real key", () => {
    const env = agentEnv(70, { env: { ANTHROPIC_API_KEY: CANARY }, fixed: AGENTS.ollama.env });
    assert.deepEqual([env.ANTHROPIC_BASE_URL, env.ANTHROPIC_API_KEY, env.ANTHROPIC_AUTH_TOKEN], ["http://localhost:11434", "", "ollama"]);
    assert.deepEqual(AGENTS.ollama.args, ["-p", "--model", "qwen3-coder-next:q4_K_M", "--permission-mode", "acceptEdits"]);
  });
  test("argument lists are fixed and never carry the prompt", () => {
    for (const agent of Object.values(AGENTS)) assert.ok(Array.isArray(agent.args) && agent.args.every((arg) => typeof arg === "string"));
  });
  test("the diff of a worktree shows changed and new files", async () => {
    const root = mkdtempSync(join(tmpdir(), "mcr-wb-diff-"));
    const dir = join(root, ".cache", "worktrees", "wb-diff0001");
    mkdirSync(dir, { recursive: true });
    const git = (...args) => execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...args], { cwd: dir });
    git("init", "-q");
    writeFileSync(join(dir, "a.txt"), "old\n");
    git("add", ".");
    git("commit", "-qm", "base");
    git("update-ref", "refs/remotes/origin/develop", "HEAD");
    writeFileSync(join(dir, "a.txt"), "new\n");
    writeFileSync(join(dir, "b.txt"), "added\n");
    const diff = await createWorktrees({ root }).diff("diff0001");
    assert.match(diff, /-old\n\+new/);
    assert.match(diff, /\+\+\+ b\/b\.txt\n@@ -0,0 \+1 @@\n\+added/);
    rmSync(root, { recursive: true, force: true });
  });
  test("a filter named in an agent-written .gitattributes never runs while status and diff are read", async () => {
    const root = mkdtempSync(join(tmpdir(), "mcr-wb-filter-"));
    const dir = join(root, ".cache", "worktrees", "wb-filt0001");
    const canary = join(root, "FILTER-RAN");
    mkdirSync(dir, { recursive: true });
    const git = (...args) => execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...args], { cwd: dir });
    git("init", "-q");
    writeFileSync(join(dir, "a.txt"), "old\n");
    git("add", ".");
    git("commit", "-qm", "base");
    git("update-ref", "refs/remotes/origin/develop", "HEAD");
    git("config", "filter.canary.clean", `touch ${canary}; cat`);
    writeFileSync(join(dir, ".gitattributes"), "* filter=canary\n");
    writeFileSync(join(dir, "a.txt"), "new\n");
    const worktrees = createWorktrees({ root });
    assert.ok((await worktrees.changedFiles("filt0001")).length > 0);
    assert.match(await worktrees.diff("filt0001"), /\+new/);
    assert.equal(existsSync(canary), false, "the configured filter did not run");
    rmSync(root, { recursive: true, force: true });
  });
  test("a hook the agent wrote under core.hooksPath never runs while status and diff are read", async () => {
    const root = mkdtempSync(join(tmpdir(), "mcr-wb-hook-"));
    const dir = join(root, ".cache", "worktrees", "wb-hook0001");
    const canary = join(root, "HOOK-RAN");
    mkdirSync(join(dir, ".githooks"), { recursive: true });
    const git = (...args) => execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...args], { cwd: dir });
    git("init", "-q");
    writeFileSync(join(dir, "a.txt"), "old\n");
    git("add", "a.txt");
    git("commit", "-qm", "base");
    git("update-ref", "refs/remotes/origin/develop", "HEAD");
    git("config", "core.hooksPath", ".githooks");
    writeFileSync(join(dir, ".githooks", "post-index-change"), `#!/bin/sh\ntouch ${canary}\n`, { mode: 0o755 });
    writeFileSync(join(dir, "a.txt"), "new\n");
    const worktrees = createWorktrees({ root });
    await worktrees.changedFiles("hook0001");
    assert.match(await worktrees.diff("hook0001"), /\+new/);
    assert.equal(existsSync(canary), false, "the agent's hook did not run");
    rmSync(root, { recursive: true, force: true });
  });
  test("a diff above 1 MiB is read as a bounded stream and keeps a preview", async () => {
    const root = mkdtempSync(join(tmpdir(), "mcr-wb-bigdiff-"));
    const dir = join(root, ".cache", "worktrees", "wb-bigd0001");
    mkdirSync(dir, { recursive: true });
    const git = (...args) => execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...args], { cwd: dir });
    git("init", "-q");
    writeFileSync(join(dir, "a.txt"), "old\n");
    git("add", ".");
    git("commit", "-qm", "base");
    git("update-ref", "refs/remotes/origin/develop", "HEAD");
    writeFileSync(join(dir, "big.txt"), "x".repeat(100).concat("\n").repeat(11000));
    const diff = await createWorktrees({ root }).diff("bigd0001");
    assert.ok(diff.length > 100000 && Buffer.byteLength(diff) <= 256 * 1024);
    assert.match(diff, /\[diff cut at 200 KiB\]\n$/);
    rmSync(root, { recursive: true, force: true });
  });
  test("an oversized ASCII or UTF-8 diff keeps a nonempty preview within the redaction budget", () => {
    const redact = createRedactor({ root: "/repo" });
    for (const text of ["+".repeat(300000), "+ä€".repeat(120000)]) {
      const bounded = boundDiff(text);
      assert.ok(Buffer.byteLength(bounded) <= 256 * 1024);
      const { text: shown, withheld } = redact(bounded);
      assert.deepEqual([withheld, shown.endsWith("[diff cut at 200 KiB]\n")], [null, true]);
    }
  });
  test("added lines count per kind of file like the guideline; binary files count none", () => {
    assert.deepEqual(countLines("10\t2\tmcr/server/a.mjs\n5\t0\tmcr/server/test/a.test.mjs\n7\t1\tdocs/x.md\n-\t-\tlogo.png\n3\t0\tplan/50-control-room/54-workbench.md\n"), { product: 10, tests: 5, docs: 10 });
  });
  test("slug and status parsing", () => {
    assert.equal(slugOf("Fix: the $(rm -rf) Hero!"), "fix-the-rm-rf-hero");
    assert.equal(slugOf("!!!"), "task");
    assert.deepEqual(parseStatus(" M a.txt\0?? new file.md\0R  b.txt\0old.txt\0"), [{ status: "M", path: "a.txt" }, { status: "??", path: "new file.md" }, { status: "R", path: "b.txt" }]);
  });
});

describe("Process start (R-54-05)", () => {
  const node = (script, extra = {}) => startProcess({ command: process.execPath, args: ["-e", script], cwd: tmpdir(), env: { PATH: process.env.PATH }, input: "hello $(whoami)", timeoutMs: 5000, maxBytes: 1024, tailBytes: 64, ...extra });
  test("the prompt arrives on stdin unchanged, the tail is bounded and starts at a line", async () => {
    const run = await node("let s='';process.stdin.on('data',d=>s+=d).on('end',()=>process.stdout.write('x'.repeat(100)+'\\n'+s))").done;
    assert.equal(run.code, 0);
    assert.equal(run.reason, null);
    assert.equal(run.output, "hello $(whoami)");
  });
  test("time limit, output limit and cancel end the run", async () => {
    assert.equal((await node("setInterval(()=>{},1000)", { timeoutMs: 200 }).done).reason, "timeout");
    assert.equal((await node("setInterval(()=>process.stdout.write('y'.repeat(600)),10)").done).reason, "output limit");
    const running = node("setInterval(()=>{},1000)");
    running.cancel();
    assert.equal((await running.done).reason, "cancelled");
  });
});

describe("Output filter (R-54-07)", () => {
  // Assembled at runtime so the secret scan does not take the fixture for a key.
  const marker = (kind) => `-----${kind} OPENSSH ${"PRIVATE"} KEY-----`;
  const KEY = [marker("BEGIN"), "CANARYKEYBODY-line-1", "CANARYKEYBODY-line-2", marker("END")].join("\n");
  test("a key block split across chunks and cut by the tail never shows its body, live or completed", () => {
    const tail = createOutputTail(60);
    const text = `start\n${KEY}\nafter the key\n`;
    for (let i = 0; i < text.length; i += 7) tail.push(text.slice(i, i + 7));
    assert.equal(tail.text().includes("CANARYKEYBODY"), false);
    assert.match(tail.text(), /\[REDACTED PRIVATE KEY\]\nafter the key\n$/);
    const open = createOutputTail(1000);
    open.push(KEY.split("\n").slice(0, 2).join("\n") + "\n");
    assert.equal(open.text().includes("CANARYKEYBODY"), false, "live: an open block stays hidden");
    open.push("b3BlbnNz");
    open.end();
    assert.equal(open.text(), "[REDACTED PRIVATE KEY]\n");
  });
  test("an overlong line keeps a marker that the cut splits or drops", () => {
    for (const [before, after] of [[`${"x".repeat(65520)}-----BEGIN OPENSSH `, `${"PRIVATE"} KEY-----\nCANARYKEYBODY\n${marker("END")}\n`], [`${marker("BEGIN")}${"y".repeat(70000)}`, `\nCANARYKEYBODY\n${marker("END")}\nafter\n`]]) {
      const tail = createOutputTail(200000);
      tail.push(before);
      tail.push(after);
      tail.end();
      assert.equal(tail.text().includes("CANARYKEYBODY"), false);
      assert.match(tail.text(), /after\n$|\[REDACTED PRIVATE KEY\]\n$/);
    }
  });
  test("the rest of a cut line is never shown, also not a bearer token or a key line", () => {
    const bearer = createOutputTail(200000);
    bearer.push(`${"x".repeat(65536)}Authorization: Bearer ${"C".repeat(128)}`);
    bearer.push("\nnext\n");
    bearer.end();
    assert.equal(bearer.text(), "[line longer than 64 KiB cut]\nnext\n");
    const keyLine = createOutputTail(200000);
    keyLine.push(`${marker("BEGIN")}\n${"K".repeat(70000)}\n${marker("END")}\n`);
    keyLine.end();
    assert.equal(keyLine.text(), "[REDACTED PRIVATE KEY]\n");
    const lastLine = createOutputTail(200000);
    lastLine.push(`${"x".repeat(65536)}${"Z".repeat(100)}`);
    lastLine.end();
    assert.equal(lastLine.text(), "[line longer than 64 KiB cut]\n");
  });
  test("interleaved stdout and stderr cannot split a marker", () => {
    const tail = createOutputTail(1000);
    tail.push("-----BEGIN OPEN", "stdout");
    tail.push("ordinary diagnostic\n", "stderr");
    tail.push(`SSH ${"PRIVATE"} KEY-----\nCANARYKEYBODY\n${marker("END")}\n`, "stdout");
    tail.end();
    assert.equal(tail.text().includes("CANARYKEYBODY"), false);
    assert.equal(tail.text(), "ordinary diagnostic\n[REDACTED PRIVATE KEY]\n");
  });
  test("a cut never leaves the rest of a token", () => {
    const tail = createOutputTail(30);
    tail.push(`token ghp_${"d".repeat(30)}\nok\n`);
    assert.equal(tail.text(), "ok\n");
  });
});

describe("Task runner (R-54-02 to R-54-09)", () => {
  test("configured credentials and assignments never reach task storage, live output or the agent prompt", async () => {
    const opaque = "synthetic-opaque-runner-credential-643", password = "synthetic-runner-password-643";
    const { runner, store, calls } = harness({ secrets: [opaque] });
    await runner.start({ ...ok, title: `Change ${opaque}`, prompt: `Keep this goal.\npassword=${password}\n${opaque}\n${JSON.stringify({ qaPassword: password, accessToken: opaque })}` });
    await runner.idle();
    const record = runner.get("abcd1234");
    const visible = JSON.stringify([record, runner.list(), store.tasks.get("abcd1234"), calls.worktrees, calls.processes.map((spec) => spec.input)]);
    for (const secret of [opaque, password]) assert.equal(visible.includes(secret), false);
    assert.ok(record.prompt.startsWith("Keep this goal."));
  });

  test("a closed or missing issue is refused without a worktree", async () => {
    for (const issue of ["closed", "missing"]) {
      const { runner, calls } = harness({ issue });
      await assert.rejects(runner.start(ok), (error) => error.status === 422);
      assert.equal(calls.worktrees.length, 0);
    }
  });

  test("a run gets its worktree, branch, fixed arguments and allowlist environment", async () => {
    process.env.GITEA_TOKEN_CLAUDE = CANARY;
    const { runner, store, calls, dataDir } = harness();
    const task = await runner.start(ok);
    await runner.idle();
    delete process.env.GITEA_TOKEN_CLAUDE;
    assert.deepEqual(calls.worktrees, [{ id: "abcd1234", branch: "feature/wb-abcd1234-fix-the-hero" }]);
    const [spec] = calls.processes;
    assert.deepEqual([spec.command, spec.args, spec.cwd, spec.input], ["claude", AGENTS.ollama.args, "/repo/.cache/worktrees/wb-abcd1234", `${taskPreamble("/repo/.cache/worktrees/wb-abcd1234")}\n\n${ok.prompt}`]);
    assert.equal(JSON.stringify(spec.env).includes(CANARY), false);
    assert.equal(spec.env.ANTHROPIC_BASE_URL, "http://localhost:11434");
    assert.equal(spec.env.AI_ISSUE, "70");
    assert.equal(task.prompt, undefined, "the list never shows the prompt");
    const stored = runner.get("abcd1234");
    assert.deepEqual([stored.state, stored.exit, stored.prompt, stored.changed], ["succeeded", 0, ok.prompt, [{ status: "M", path: "README.md" }]]);
    assert.equal(stored.output.includes("ghp_"), false, "the output is redacted");
    assert.match(stored.diff, /\+\+\+ b\/README\.md/);
    assert.equal(stored.diff.includes("ghp_"), false, "the diff is redacted");
    assert.equal("diff" in runner.list()[0], false, "the list never shows the diff");
    assert.deepEqual(runner.list()[0].lines, { product: 12, tests: 30, docs: 4 });
    assert.equal(store.tasks.get("abcd1234").state, "succeeded");
    assert.equal(store.db.prepare("SELECT prompt FROM prompt_revisions WHERE task_id=?").get("abcd1234").prompt, ok.prompt);
    store.close();
    rmSync(dataDir, { recursive: true, force: true });
  });

  test("the API shows only the listed fields; the live output is redacted", async () => {
    const { runner } = harness({ hold: true });
    await runner.start(ok);
    const task = runner.get("abcd1234");
    assert.deepEqual(Object.keys(task).sort(), ["agent", "branch", "changed", "created_at", "diff", "ended_at", "exit", "id", "issue", "lines", "output", "prompt", "pull", "reason", "state", "title", "worktree"]);
    assert.equal(task.output.includes("ghp_"), false);
    runner.cancel("abcd1234");
    await runner.idle();
  });

  test("shutdown during the issue check or the worktree creation starts no agent", async () => {
    let release;
    const { runner, calls } = harness({ worktree: () => new Promise((resolve) => (release = resolve)) });
    const start = runner.start(ok);
    await new Promise((resolve) => setImmediate(resolve));
    const stopped = runner.shutdown();
    release();
    await assert.rejects(start, (error) => error.status === 503);
    await stopped;
    assert.equal(calls.processes.length, 0);
    assert.deepEqual([runner.get("abcd1234").state, runner.get("abcd1234").reason], ["cancelled", "service stopping"]);
    await assert.rejects(runner.start(ok), (error) => error.status === 503);
  });

  test("a running task shows its counted lines; a failed inspection stays unknown, never zero", async () => {
    const live = harness({ hold: true, sampleMs: 10 });
    await live.runner.start(ok);
    assert.equal(live.runner.get("abcd1234").lines, null, "unknown before the first count");
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.deepEqual(live.runner.get("abcd1234").lines, { product: 12, tests: 30, docs: 4 });
    live.runner.cancel("abcd1234");
    await live.runner.idle();
    const failing = harness({ changedFiles: async () => Promise.reject(new Error("git failed")) });
    await failing.runner.start(ok);
    await failing.runner.idle();
    assert.deepEqual([failing.runner.get("abcd1234").changed, failing.runner.get("abcd1234").lines], [null, null]);
  });

  test("a sample still in flight at the end never overwrites the final count", async () => {
    let releaseSample;
    let calls = 0;
    const deferred = new Promise((resolve) => (releaseSample = () => resolve({ product: 120, tests: 0, docs: 0 })));
    // The first count is a sample that answers late; the final count answers at once.
    const { runner, release } = harness({ hold: true, sampleMs: 5, lines: () => (++calls === 1 ? deferred : Promise.resolve({ product: 340, tests: 0, docs: 0 })) });
    await runner.start(ok);
    await new Promise((resolve) => setTimeout(resolve, 20));
    release();
    await new Promise((resolve) => setTimeout(resolve, 10));
    releaseSample();
    await runner.idle();
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.deepEqual(runner.get("abcd1234").lines, { product: 340, tests: 0, docs: 0 });
  });

  test("one task at a time; cancel ends the running one", async () => {
    const { runner } = harness({ hold: true });
    await runner.start(ok);
    await assert.rejects(runner.start(ok), (error) => error.status === 409);
    assert.throws(() => runner.cancel("zzzz9999"), (error) => error.status === 409);
    runner.cancel("abcd1234");
    await runner.idle();
    assert.equal(runner.get("abcd1234").state, "cancelled");
  });

  test("a task that was running is failed after a restart", async () => {
    const { store } = harness();
    store.tasks.save({ ...ok, id: "abcd1234", state: "running", created_at: new Date().toISOString(), branch: "feature/wb-abcd1234-fix-the-hero", worktree: ".cache/worktrees/wb-abcd1234", output: "", changed: [], lines: null });
    const again = createTaskRunner({ store, root: "/repo", issueState: async () => "open", worktrees: {}, startProcess: () => {}, redact: createRedactor({ root: "/repo" }) });
    assert.deepEqual([again.get("abcd1234").state, again.get("abcd1234").reason], ["failed", "service restarted"]);
    assert.equal(store.tasks.get("abcd1234").state, "failed");
  });
});

describe("Log through the hooks of each tool (R-54-09, AK-54-04)", () => {
  test("Claude Code and Codex local hook templates call bin/ai-log.sh; the run carries the issue and the peer", () => {
    const claude = readFileSync(join(REPO, ".agents", "templates", "claude-settings.json"), "utf8");
    const codex = JSON.parse(readFileSync(join(REPO, ".agents", "templates", "codex-hooks.json"), "utf8"));
    assert.match(claude, /bin\/ai-log\.sh/);
    for (const event of ["UserPromptSubmit", "Stop"]) assert.match(JSON.stringify(codex.hooks[event]), /bin\/ai-log\.sh\\" codex/);
    assert.deepEqual([agentEnv(121).AI_ISSUE, agentEnv(121).AI_LOG_PEER], ["121", "workbench"]);
  });

  test("the Codex hook with the run environment writes prompt and answer with the issue of the task", () => {
    const dir = mkdtempSync(join(tmpdir(), "mcr-wb-hook-"));
    const env = { ...agentEnv(121, { env: { PATH: process.env.PATH, HOME: dir } }), AI_LOG_DIR: join(dir, "log"), AI_LOG_STATE_DIR: join(dir, "state") };
    const hook = (event, payload) => execFileSync("bash", [join(REPO, "bin", "ai-log.sh"), "codex", event], { input: JSON.stringify(payload), env, cwd: REPO });
    hook("prompt", { session_id: "wb-s1", turn_id: "t1", prompt: "Create a file.", model: "qwen3-coder-next:q4_K_M" });
    hook("answer", { session_id: "wb-s1", turn_id: "t1", last_assistant_message: "Done.", model: "qwen3-coder-next:q4_K_M" });
    const paths = readdirSync(join(dir, "log"), { recursive: true }).filter((path) => path.endsWith(".md")).sort();
    const files = paths.map((path) => basename(path));
    const texts = paths.map((path) => readFileSync(join(dir, "log", path), "utf8"));
    assert.deepEqual(files.map((file) => file.replace(/^\d{8}-\d{6}-/, "")).sort(), ["codex-workbench.md", "workbench-codex.md"]);
    for (const text of texts) assert.match(text, /\nissue: 121\n/);
    assert.ok(texts.some((text) => text.includes("workbench → codex (qwen3-coder-next:q4_K_M)")));
    rmSync(dir, { recursive: true, force: true });
  });
});
