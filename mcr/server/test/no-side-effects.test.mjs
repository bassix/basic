// Tests for freedom from side effects and secrets (AK-51-10, AK-51-09): a cycle does not change the observed project,
// starts only allowed processes and stores neither tokens nor absolute paths in storage or the snapshot.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { processLog } from "../adapters/run-fixed.mjs";
import { loadConfig } from "../config.mjs";
import { createService } from "../main.mjs";

const CANARY_TOKEN = "CANARY-TOKEN-91";
const CANARY_MCR = "CANARY-MCR-92";
const CANARY_BODY = "PROMPT-BODY-CANARY-93";
const SCRIPT_ROLE = "<script>alert(1)</script>";
const UNICODE_FILE = "20261024-130000 äöü 日本 test.md";

let tempBase;
let repo;
let dataDir;
let checksumBefore;
let service;
let config;

const gitEnv = {
  ...process.env,
  GIT_AUTHOR_NAME: "Test",
  GIT_AUTHOR_EMAIL: "test@example.test",
  GIT_COMMITTER_NAME: "Test",
  GIT_COMMITTER_EMAIL: "test@example.test",
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_SYSTEM: "/dev/null",
};

function git(...args) {
  // Git's background maintenance after a commit would still change .git while the first checksum is taken.
  return execFileSync("git", ["-c", "commit.gpgsign=false", "-c", "maintenance.auto=false", "-c", "core.hooksPath=/dev/null", ...args], { cwd: repo, env: gitEnv, stdio: ["ignore", "pipe", "pipe"] }).toString();
}

function write(relative, text) {
  const file = join(repo, relative);
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, text);
}

function logEntry(header, yaml, body = `Text ${CANARY_BODY}`) {
  return `# ${header}\n\n\`\`\`yaml\n${yaml}\n\`\`\`\n\n${body}\n`;
}

// checksum: paths, size, modification time and content of all files and directories, without exception (including .git).
function checksum(root) {
  const lines = [];
  const walk = (dir, rel) => {
    for (const name of readdirSync(dir).sort()) {
      const path = join(dir, name);
      const info = lstatSync(path);
      const here = `${rel}/${name}`;
      if (info.isDirectory()) {
        lines.push(`D ${here} ${info.mtimeMs}`);
        walk(path, here);
      } else if (info.isSymbolicLink()) {
        lines.push(`L ${here} ${readlinkSync(path)}`);
      } else {
        lines.push(`F ${here} ${info.size} ${info.mtimeMs} ${createHash("sha256").update(readFileSync(path)).digest("hex")}`);
      }
    }
  };
  walk(root, "");
  return createHash("sha256").update(lines.join("\n")).digest("hex");
}

function readAll(root) {
  const parts = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      const info = lstatSync(path);
      if (info.isDirectory()) walk(path);
      else if (info.isFile()) parts.push(readFileSync(path, "utf8"));
    }
  };
  walk(root);
  return parts.join("\n");
}

const sourceOf = (id) => service.collector.view().freshness.sources.find((source) => source.id === id);

before(async () => {
  tempBase = realpathSync(mkdtempSync(join(tmpdir(), "mcr-side-")));
  repo = join(tempBase, "repo with space");
  dataDir = join(tempBase, "data");
  mkdirSync(repo);
  git("init", "-q", "-b", "main");
  write("ai-log/20261024-120000-adam-claude-code.md", logEntry("2026-10-24 12:00:00 CEST · adam → claude-code (opus)", "session: s-1\nturn: 1\nissue: 12\nevent: prompt\nrole: developer"));
  write("ai-log/20261024-120500-claude-code-adam.md", logEntry("2026-10-24 12:05:00 CEST · claude-code (opus) → adam", "session: s-1\nturn: 1\nissue: 12\nevent: answer\ntokens:\n  input: 10\n  output: 20"));
  write("plan/README.md", "# Plan\n\n## Sprints\n\n| Sprint | Goal | Backlog |\n|---|---|---|\n| 1 | **Website visible.** Start | `10-x/11-y.md` |\n\nReleases follow Git Flow: `v0.1.0` after sprint 1 (visible website).\n");
  write("plan/10-x/11-y.md", "# 11\n\n- **AK-11-01** Something.\n");
  write("plan/01-lessons.md", "# Lessons\n\n## From this project\n\n| Date | Source | Lesson |\n| --- | --- | --- |\n| 2026-10-24 | docs/retro/1.md | Test |\n");
  write("docs/retro/1.md", "# Retrospective 1\n\n- Result: OPEN\n- Lesson: done\n");
  write("README.md", "# Test\n");
  git("add", "-A");
  git("commit", "-q", "--no-verify", "-m", "Baseline");
  // These files are added only after the commit and stay untracked (git status must see them without writing the index).
  write(".env", `GITEA_TOKEN=${CANARY_TOKEN}\nMCR_GITEA_TOKEN=${CANARY_MCR}\nGITEA_URL=https://git.example.test\n`);
  write("ai-log/20261024-125500-adam-claude-code.md", logEntry("2026-10-24 12:55:00 CEST · adam → claude-code (opus)", `session: s-2\nturn: 1\nissue: 12\nevent: prompt\nrole: ${SCRIPT_ROLE}`));
  write(`ai-log/${UNICODE_FILE}`, logEntry("2026-10-24 13:00:00 CEST · adam → codex (gpt)", "session: s-3\nturn: 1\nissue: 13\nevent: prompt\nrole: reviewer"));
  write("ai-log/altprotokoll.md", "# Old log without YAML\n\nText\n");

  config = loadConfig({ env: { MCR_PROJECT_ROOT: repo, MCR_DATA_DIR: dataDir } });
  processLog.length = 0;
  checksumBefore = checksum(repo);
  service = createService(config);
  await service.collector.runCycle("start");
  await service.collector.whenIdle();
  await service.collector.runCycle("manual");
  await service.collector.whenIdle();
});

after(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

describe("Project stays unchanged (AK-51-10)", () => {
  test("checksum of all files including .git/index and .git/HEAD is identical after two cycles", () => {
    assert.ok(service.collector.health().cycle >= 2);
    assert.equal(checksum(repo), checksumBefore);
    assert.match(readFileSync(join(repo, ".git", "HEAD"), "utf8"), /refs\/heads\/main/);
  });

  test("git status still sees the same changes (untracked files), storage lies outside the project", () => {
    const status = git("--no-optional-locks", "status", "--porcelain");
    assert.match(status, /\.env/);
    assert.equal(config.dataDir.startsWith(repo), false);
    assert.ok(readdirSync(dataDir).includes("mcr.db"));
    assert.ok(readdirSync(dataDir).includes("tmp"));
  });

  test("the git reader reports head, branch and number of changes", () => {
    const local = service.store.current.local;
    assert.match(local.head, /^[0-9a-f]{40}$/);
    assert.equal(local.branch, "main");
    assert.equal(local.local_main, local.head);
    assert.equal(local.changed_tracked, 0);
    assert.ok(local.untracked >= 3);
    assert.equal(sourceOf("git").status, "fresh");
  });
});

describe("Process allowlist", () => {
  test("only git with --no-optional-locks and rev-parse|symbolic-ref|status|log (bash only for an existing statistics script)", () => {
    assert.ok(processLog.length >= 10, `only ${processLog.length} processes logged`);
    const allowedGit = new Set(["rev-parse", "symbolic-ref", "status", "log"]);
    for (const { command, args } of processLog) {
      if (command === "git") {
        assert.equal(args[0], "--no-optional-locks", `git ${args.join(" ")}`);
        // After that only fixed safety switches `-c key=false` (review #14, round 2), then the subcommand.
        let i = 1;
        // Private Git directory under the MCR storage, the working tree is the project (pre-review #14).
        assert.match(args[i], /^--git-dir=.+\/git-[^/]+$/, `git ${args.join(" ")}`);
        assert.match(args[i + 1], /^--work-tree=/, `git ${args.join(" ")}`);
        i += 2;
        assert.equal(args[i], "--attr-source=4b825dc642cb6eb9a060e54bf8d69288fbee4904", `git ${args.join(" ")}`);
        i += 1;
        while (args[i] === "-c") {
          assert.match(args[i + 1], /^(core\.((fsmonitor|untrackedCache|splitIndex)=false|attributesFile=\/dev\/null|checkStat=minimal|trustctime=false)|log\.showSignature=false|status\.submoduleSummary=false)$/, `git ${args.join(" ")}`);
          i += 2;
        }
        assert.ok(allowedGit.has(args[i]), `git ${args.join(" ")}`);
        for (const arg of args) assert.equal(/^(fetch|pull|push|commit|add|checkout|reset|merge|gc|config|clean)$/.test(arg), false, arg);
      } else if (command === "bash") {
        // Real path of the script within the project root (review #14, round 1).
        assert.ok(args[0].endsWith("/bin/ai-log-stats.sh"), "bash only for the statistics script");
        assert.deepEqual(args.slice(1), ["--no-gitea"]);
      } else {
        assert.fail(`disallowed command ${command}`);
      }
    }
  });

  test("without bin/ai-log-stats.sh bash is never started", () => {
    assert.equal(processLog.some((entry) => entry.command === "bash"), false);
  });

  test("the statistics source is unavailable with reason ai-log-stats.sh", () => {
    const stats = sourceOf("stats");
    assert.equal(stats.status, "unavailable");
    assert.match(stats.unavailable_reason, /ai-log-stats\.sh/);
    assert.equal(service.store.current.objects.stats, null);
  });
});

describe("Secrets and paths (AK-51-09)", () => {
  test("snapshot, freshness and storage contain neither canary tokens nor log text nor absolute paths", () => {
    const api = JSON.stringify(service.collector.view());
    const stored = readAll(dataDir);
    const realTemp = realpathSync(tempBase);
    for (const [label, text] of [["API", api], ["Storage", stored]]) {
      for (const canary of [CANARY_TOKEN, CANARY_MCR, CANARY_BODY]) assert.equal(text.includes(canary), false, `${label}: ${canary}`);
      for (const path of [repo, tempBase, realTemp, dataDir]) {
        assert.equal(text.includes(path), false, `${label}: ${path}`);
      }
      assert.equal(/\/(var|private|tmp|Users|home)\/[\w.-]+\//.test(text.replaceAll("/api/", "")), false, `${label}: absolute path`);
    }
    assert.equal(JSON.stringify(config).includes(CANARY_TOKEN), false);
    assert.equal(JSON.stringify(config).includes(CANARY_MCR), false);
    assert.equal(config.gitea.token, CANARY_MCR, "only MCR_GITEA_TOKEN is read");
  });

  test("a log header with <script> in the role appears literally as a string", () => {
    const events = service.store.current.objects.log_events;
    const event = events.find((entry) => entry.session === "s-2");
    assert.ok(event, "Event s-2 missing");
    assert.equal(event.role, SCRIPT_ROLE);
    assert.equal(typeof event.role, "string");
    const parsed = JSON.parse(JSON.stringify(service.collector.view().snapshot));
    assert.equal(parsed.objects.log_events.find((entry) => entry.session === "s-2").role, SCRIPT_ROLE);
  });

  test("a file with spaces and Unicode in its name is read", () => {
    const events = service.store.current.objects.log_events;
    const event = events.find((entry) => entry.session === "s-3");
    assert.ok(event, "Event s-3 missing");
    assert.equal(event.file, `ai-log/${UNICODE_FILE}`);
    assert.equal(event.issue, 13);
    assert.equal(event.sender, "adam");
    assert.equal(event.recipient, "codex");
  });

  test("legacy logs without YAML do not count as an event, only in quality", () => {
    const snapshot = service.store.current;
    assert.equal(snapshot.objects.log_events.length, 4);
    assert.equal(snapshot.objects.log_quality.legacy, 1);
    assert.equal(snapshot.objects.log_quality.malformed, 0);
    assert.equal(JSON.stringify(snapshot).includes("Old log"), false);
  });

  test("plan and retrospectives are read", () => {
    const snapshot = service.store.current;
    assert.equal(snapshot.objects.plan.sprints.length, 1);
    assert.equal(snapshot.objects.plan.releases[0].release, "v0.1.0");
    assert.deepEqual(snapshot.objects.plan.acceptance["10-x/11-y.md"], [{ id: "AK-11-01", release: false }]);
    assert.equal(snapshot.objects.retro.retros[0].open_fields, 1);
    assert.equal(snapshot.objects.retro.lessons.length, 1);
    for (const id of ["plan", "retro", "ailog"]) assert.equal(sourceOf(id).status, "fresh", id);
  });
});

describe("Restart (AK-51-10)", () => {
  test("a restart generates no log events again, reuses no revision and does not change the project", async () => {
    const revisionBefore = service.store.current.revision;
    const snapshots = service.store.db.prepare("SELECT revision,payload FROM snapshots").all();
    const eventsBefore = service.store.events.length;

    const restarted = createService(loadConfig({ env: { MCR_PROJECT_ROOT: repo, MCR_DATA_DIR: dataDir } }));
    assert.equal(restarted.store.current.revision, revisionBefore, "last stored state is loaded");
    await restarted.collector.runCycle("start");
    await restarted.collector.whenIdle();
    await restarted.collector.runCycle("manual");
    await restarted.collector.whenIdle();

    assert.ok(restarted.store.current.revision >= revisionBefore);
    for (const row of snapshots) assert.equal(restarted.store.db.prepare("SELECT payload FROM snapshots WHERE revision=?").get(row.revision).payload, row.payload);
    for (const row of restarted.store.db.prepare("SELECT revision FROM snapshots WHERE revision > ?").all(revisionBefore)) assert.ok(row.revision > revisionBefore);
    assert.equal(restarted.store.events.filter((event) => event.id.startsWith("ailog:")).length, 0, "no log events generated again");
    assert.ok(restarted.store.events.length >= eventsBefore);
    assert.equal(checksum(repo), checksumBefore);
  });
});
