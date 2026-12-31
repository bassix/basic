import { createServer } from "node:http";
import { mkdtemp, rm, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ListReadModel } from "../../list-read-model.mjs";
import { LogHistoryStore } from "../../log-history-store.mjs";
import { LogHistory } from "../../log-history.mjs";
import { SnapshotStore } from "../../store.mjs";
import { buildContent, hashOf } from "../../snapshot.mjs";
import { createHandler, guarded } from "../../http.mjs";
import { createTaskRoutes } from "../../routes/tasks.mjs";
import { readRetrospective } from "../../retro-reader.mjs";
import { createStoragePolicy } from "../../storage-secrets.mjs";

const FRONTEND = fileURLToPath(new URL("../../../frontend/", import.meta.url));
const IDS = ["git", "ailog", "plan", "retro", "stats", "gitea"];

const timeAt = (date, offset = 0) => new Date(date.getTime() + offset).toISOString();
const eventId = (number) => number.toString(16).padStart(24, "0");

function previewData(now, diagnostics = false) {
  const stamp = now.toISOString();
  const plan = {
    sprints: [{ number: 13, sprint: "13", goal: "Deliver the synthetic v1.1 preview", backlog: "", refs: [], release: "v1.1.0", state: "active", documents: [] }],
    releases: [{ release: "v1.1.0", after_sprint: 13, note: "Preview release" }], releases_unknown_reason: null,
  };
  const milestone = { id: 11, title: "v1.1.0", state: "open", open_issues: 70, closed_issues: 10, due_on: null, closed_at: null };
  const issues = Array.from({ length: 80 }, (_, index) => {
    const number = index + 1;
    const decision = index < (diagnostics ? 35 : 2);
    const closed = index >= 70;
    return {
      number, title: decision ? `Preview decision ${number}` : `Preview work package ${number}`,
      state: closed ? "closed" : "open", labels: [decision ? "type:decision" : index % 3 === 0 ? "type:bug" : "type:feature", `sprint:${index < 40 ? 1 : 2}`],
      milestone: { id: 11, title: "v1.1.0" }, author: index % 2 ? "developer" : "product-owner",
      created_at: timeAt(now, -(80 - index) * 86400000), updated_at: timeAt(now, -index * 60000), closed_at: closed ? stamp : null,
      comment_count: decision ? 1 : 0, comments_current: true,
      comments: decision ? [{ id: 900 + number, author: "product-owner", created_at: stamp, approver: true, decision: index === 0, relay: false, approval: null }] : [],
      kind: decision ? "decision" : index % 3 === 0 ? "bug" : "feature", checklist: { done: index % 3, total: 3 },
    };
  });
  const pulls = Array.from({ length: 60 }, (_, index) => {
    const number = index + 100;
    const state = index < 40 ? "open" : index < 55 ? "merged" : "closed";
    const head = `${(index + 1).toString(16).padStart(8, "0")}`.padEnd(40, "a");
    const reviews = [{ id: 2000 + number, reviewer: "reviewer", state: index === 0 ? "REQUEST_CHANGES" : "APPROVED", commit: head, at: stamp, dismissed: false, stale: false }];
    const status = { state: index === 1 ? "red" : "present_green_required_unknown", contexts: [{ context: "synthetic CI", state: index === 1 ? "failure" : "success" }] };
    return {
      number, title: `Synthetic preview change ${number}`, state, author: "developer", head_sha: head,
      head_ref: `feature/preview-${number}`, base_ref: "develop", created_at: timeAt(now, -index * 3600000), updated_at: stamp,
      merged_at: state === "merged" ? stamp : null, merge_sha: state === "merged" ? head : null,
      merged_by: state === "merged" ? "reviewer" : null, closed_at: state === "closed" ? stamp : null,
      closes: [number - 99], refs: [number - 98], checklist: { done: 2, total: 3 }, reported_check: { state: "green", sha: head, command: "make check" },
      reviews, reviews_current: true, reviews_reason: null, status: state === "open" ? status : null,
      status_outdated: false, status_reason: null, size_current: true,
      size: { files: 3, complete: true, product: { added: 18 + index, removed: 2 }, tests: { added: 12, removed: 0 }, docs: { added: 3, removed: 0 } },
    };
  });
  const branches = { main: { sha: "1".repeat(40), at: stamp }, develop: { sha: "2".repeat(40), at: stamp } };
  const gitea = {
    base_url: "https://git.example.test", repository: "demo/basic", version: "1.0-preview",
    branches, issues, pulls, milestones: [milestone], releases: [{ tag: "v1.0.0", name: "Previous synthetic release", draft: false, prerelease: false, published_at: timeAt(now, -86400000) }],
    tags: [{ name: "v1.0.0", sha: "3".repeat(40) }],
    runs: Array.from({ length: 12 }, (_, i) => ({ id: 300 + i, title: `Preview workflow ${i + 1}`, workflow: ".gitea/workflows/ci.yml", event: "push", status: "completed", conclusion: i % 4 ? "success" : "failure", head_sha: branches.develop.sha, branch: "develop", started_at: timeAt(now, -3600000), completed_at: timeAt(now, -3500000) })),
    parts_failed: {}, truncated: [], pending: { status: 0, reviews: 0, comments: 0, files: 0 }, requests: 0, approvers_configured: true,
  };
  const events = Array.from({ length: 400 }, (_, index) => ({
    id: eventId(index + 1), time: timeAt(now, -(400 - index) * 60000), sender: index % 3 === 0 ? "claude-code" : "codex",
    recipient: "human", event: index % 4 === 0 ? "prompt" : "answer", role: index % 10 === 0 ? "review-pr" : null,
    issue: (index % 80) + 1, pr: index % 60 === 0 ? 100 : null, head_sha: null, model: null,
    tokens: { input: 800 + index, output: 120 + index }, thread: `thread-${Math.floor(index / 2)}`, file: `synthetic/log-${index + 1}.md`,
  }));
  const ailog = { events, signature: "synthetic-preview", quality: {
    files: 400, legacy: 0, malformed: 0, truncated: 0, truncated_files: 0, duplicates: 0, superseded: 0,
    unresolved_supersedes: 0, ambiguous: 0, unknown_time: 0, removed_since_last: 0,
  } };
  const data = {
    git: { head: "4".repeat(40), branch: "feature/640-preview", local_main: "1".repeat(40), changed_tracked: 2, untracked: 1, changes_unknown_reason: null },
    ailog, plan, retro: { retros: [{ issue: 639, file: "639.md", open_fields: 2 }], lessons: [{ date: "2026-11-01", source: "Synthetic preview lesson" }] },
    stats: { lines: ["Synthetic statistics preview", "No host-specific measurements"], truncated: false }, gitea,
  };
  if (diagnostics) {
    data.retro.retros = Array.from({ length: 45 }, (_, i) => ({ issue: i + 1, file: `docs/retro/${i + 1}.md`, open_fields: i % 2 }));
    data.retro.lessons = Array.from({ length: 45 }, (_, i) => ({ date: "2026-11-08", source: `Synthetic lesson ${i + 1}: preserve source evidence and the complete operator journey.` }));
  }
  const states = new Map(IDS.map((id) => [id, {
    id, data: data[id],
    contentView: () => ({ id, status: data[id].truncated?.length ? "partial" : "fresh", error: null, reason: null, notes: [] }),
    publicView: () => ({ id, status: data[id].truncated?.length ? "partial" : "fresh", last_success_at: stamp, observed_at: stamp, age_s: 0, failures: 0, error: null, unavailable_reason: null, notes: [], restored_from: null }),
  }]));
  return { states, events };
}

function createServices() {
  const checked = new Date().toISOString();
  return { handle: async () => ({ status: 200, body: { checked_at: checked, services: [], serviceGroups: [], environments: [] } }) };
}

function createTasks(store) {
  return createTaskRoutes({ runner: {
    list: () => [], page: params => store.tasks.page(params), get: id => store.tasks.get(id),
    start: async () => { throw new Error("Synthetic fixture never starts agents"); },
    cancel: () => { throw new Error("Synthetic fixture never cancels agents"); },
    pull: async () => { throw new Error("Synthetic fixture never creates PRs"); },
  } });
}

function createQaAccounts() {
  return {
    isQaPath: (path) => path === "/api/qa-accounts" || path.startsWith("/api/qa-accounts/"),
    async handle(method, path) {
      if (method === "GET" && path === "/api/qa-accounts") return { status: 200, body: { accounts: [] } };
      return { status: 403, body: { error: "Synthetic preview does not reveal QA credentials" } };
    },
  };
}

export async function startEntryPreview(port = 0, { diagnostics = false, archive = false, taskRunner = null, activityEvents = null } = {}) {
  const directory = await mkdtemp(join(tmpdir(), "mcr-entry-preview-"));
  const store = new SnapshotStore(join(directory, "data"));
  store.load();
  const readModel = new ListReadModel(store);
  const initial = new Date();
  const fixture = previewData(initial, diagnostics);
  if (activityEvents) fixture.events.splice(0, fixture.events.length, ...activityEvents);
  const archiveStore = archive ? new LogHistoryStore({ db: store.db, write: action => store.write(action) }) : null;
  const logHistory = archive ? new LogHistory({ store: archiveStore, root: directory }) : null;
  if (archiveStore) {
    archiveStore.begin("synthetic-history", 3);
    archiveStore.applyBatch([
      ...fixture.events.slice(0, 2).map((event, index) => ({ name: `synthetic-${index}.md`, fingerprint: String(index), parsed: { kind: "event", legacy: false, event } })),
      { name: "missing-time.md", fingerprint: "skip", parsed: { kind: "skip", reason: "invalid_time" } },
    ], { cursor: 3 });
    archiveStore.finish();
  }
  await mkdir(join(directory, "docs/retro"), { recursive: true });
  for (const retro of fixture.states.get("retro").data.retros) await writeFile(join(directory, "docs/retro", `${retro.issue}.md`), `# Synthetic retrospective ${retro.issue}\n\nPreserve complete source evidence.\n\n<script>literal only</script>\n`);
  if (diagnostics) for (let i = 0; i < 75; i++) {
    const id = i.toString(36).padStart(8, "0");
    store.tasks.save({ id, issue: 642, title: `Fixture task ${i}`, agent: i % 2 ? "codex" : "claude", state: i % 3 ? "succeeded" : "failed",
      prompt: `Immutable synthetic prompt ${i}.\nPreserve the original revision.`, output: `Synthetic result ${i}.`, diff: "Synthetic diff", created_at: initial.toISOString(), ended_at: initial.toISOString(),
      branch: `feature/wb-${id}-fixture`, worktree: `.cache/worktrees/wb-${id}`, changed: [], lines: { product: 10, tests: 20, docs: 0 } });
  }
  let publishCount = 0;
  let closed = false;
  let freshness;

  function refreshFreshness(now) {
    freshness = {
      cycle: 1 + publishCount, checked_at: now.toISOString(), retention: store.retention(), deltas: null,
      sources: [...fixture.states.values()].map((state) => state.publicView(now)),
    };
  }

  async function publish() {
    publishCount += 1;
    const now = new Date(initial.getTime() + publishCount * 1000);
    const event = {
      id: eventId(400 + publishCount), time: now.toISOString(), sender: "codex", recipient: "human", event: "answer",
      issue: 13, model: null, tokens: { input: 1000 + publishCount, output: 200 }, thread: `preview-update-${publishCount}`,
      file: `synthetic/update-${publishCount}.md`,
    };
    fixture.events.push(event);
    const content = buildContent(fixture.states, now, null, logHistory);
    store.publish({ content, contentHash: hashOf(content), publishedAt: now.toISOString() });
    refreshFreshness(now);
    await readModel.offer(store.current);
    return store.current.revision;
  }

  try {
    const firstContent = buildContent(fixture.states, initial, null, logHistory);
    store.publish({ content: firstContent, contentHash: hashOf(firstContent), publishedAt: initial.toISOString() });
    refreshFreshness(initial);
    await readModel.offer(store.current);
    store.baseline = false;
    store.addEvents(fixture.events.map((event) => ({ id: `ailog:${event.id}`, source: "ailog", kind: "log", at: event.time, issue: event.issue, title: `${event.sender} → ${event.recipient}: ${event.event}`, file: event.file })));
    const collector = {
      store,
      readModel,
      view: () => ({ snapshot: store.current, freshness }),
      health: () => ({ ok: true, cycle: freshness.cycle, source_fetches: 0, last_cycle_ms: 0, revision: store.current?.revision ?? null }),
      refresh: () => ({ accepted: true }),
      logEvents: () => fixture.events,
      logHistoryPage: params => archiveStore?.page(params),
    };
    const services = createServices();
    const runner = taskRunner?.(store);
    const tasks = runner ? createTaskRoutes({ runner }) : createTasks(store);
    const qaAccounts = createQaAccounts();
    const server = createServer();
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, "127.0.0.1", resolve);
    });
    const actualPort = server.address().port;
    const markdown = "# Synthetic preview log\n\nThis fixed Markdown body belongs to the preview fixture.\n";
    server.on("request", guarded(createHandler({
      collector, frontendDir: FRONTEND, port: actualPort, services, tasks, qaAccounts,
      readLog: async () => ({ markdown, truncated: false, bytes: Buffer.byteLength(markdown) }),
      readRetro: number => readRetrospective(directory, number),
      sanitizeRetro: createStoragePolicy(),
      redact: (text) => ({ text, withheld: null }),
    })));

    return {
      base: `http://127.0.0.1:${actualPort}`,
      publish,
      async setLessons(lessons) {
        fixture.states.get("retro").data.lessons = lessons;
        return publish();
      },
      taskMetadata: () => ({ tasks: store.db.prepare("SELECT COUNT(*) AS n FROM workbench_tasks").get().n, prompts: store.db.prepare("SELECT COUNT(*) AS n FROM prompt_revisions").get().n }),
      async setIssuePaginationIncomplete(incomplete = true) {
        fixture.states.get("gitea").data.truncated = incomplete ? ["issues"] : [];
        return publish();
      },
      async close() {
        if (closed) return;
        closed = true;
        server.closeAllConnections?.();
        await new Promise((resolve) => server.close(resolve));
        await runner?.shutdown();
        readModel.close();
        store.close();
        await rm(directory, { recursive: true, force: true });
      },
    };
  } catch (error) {
    readModel.close();
    store.close();
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
}
