# MCR handoff

## Tokens and costs (#2417)

The chart width follows its card. The Git reader supplies the earliest reachable root commit, with an optional Berlin calendar date override via `MCR_PROJECT_START`. The same calendar drives daily usage, costs, week rows and issue attribution. Coverage gives the excluded entry count. If neither source supplies a date, the existing archive stays accessible as recorded history.

The chart, series and history runtime test files passed 45 of 47 tests. Both failures also reproduced on the unchanged runtime (startup notification count and recent footer zero versus null). The sandboxed full suite stalled. Next, run the suite with fixture tools available and verify the last day at 1440 px and in the narrow view for all four chips. Chrome aborted before rendering in the sandbox.

## agy usage (#2376)

The first scan retries databases with only old diagnostics. Files with legacy daily usage keep their existing figures. Other files retain one row per generation across replacements and partial reads. Check `invalid_counter` for rejected records or omitted unsafe aggregate groups.

## Retained source history (#800/#812)

Bounded Gitea restart sweeps keep normalized checkpoint membership until successful completion, with explicit retained/pending/failed evidence and existing caps. Log rename provenance is a private filename disposition backed by an unchanged file fingerprint plus absent prior name; old redirects never independently activate an event, and filename supersedes follow the redirect chain. Copies/rotation/ambiguous or unobserved moves remain historical evidence. No schema change or source-log mutation is required. Verification and final-head gates belong on #800; live activation remains a PO/delegate task.

## Final diagnosis/history refactor (#642)

Machine, Learning and Guardrails use the existing current-snapshot SQLite list pattern; task history pages canonical task metadata directly. Current anomalies and runner permissions/limits precede historical comparisons, and long values open on demand. Task IDs/immutable prompts and existing launch/cancel/PR/revise actions remain; selected tasks show their saved prompt/result, while list polling does not return those values. A numeric collected-retrospective route reads bounded project text through the existing configured credential policy and observed path redactor without storing bodies. The shared native dialog host is outside both routed areas. Activity keeps the #640 clock and #781 archive paging. No credential-policy or persistent-schema change is part of this package.

Verification and exact-head gates belong on #642. Manual MCR review ownership must be recorded before Ready for review so the automatic dispatcher does not start a duplicate process (#641/23609). The PO approves/merges and the delegate activates; authors never mutate the shared stack or real account file.

## Planning lists (#641)

Phases, Evidence and Project use the shared SQLite list projection and mounted query controls. New kinds: sprints, releases, milestones and runs; issue filters include exact milestone and label, release sorting is numeric, and full details open on demand with a separate snapshot-revision note. Current progress/conflicts remain in sprint summaries; publication absence stays unknown when collection is incomplete. Explicit reported failures now outrank passed/skipped words without altering CI evidence (#624). The shared wordmark/navigation, QA accounts and task storage are unchanged. Checks and exact-head review/activation evidence belong on #641; no shared activation is performed by the developer.

Implementation baseline: 2026-10-25, packages 51 to 53 on `develop`, overhaul of issue #46 (dashboard, state tags, log reader, usage rule, guideline). Current architecture decision: issue #495, 2026-11-04. Plan: `plan/50-control-room/`; metrics: `DATA-CATALOG.md`.

## Sprint/release mapping and current runtime (#476, #477, #495)

The unique active plan row supplies the plan sprint number and release. Release-scoped `sprint:n` labels supply its sub-sprint: choose the lowest number with open issues and count all labels used in that milestone (#602 comment 18785). The display keeps both levels distinct: "Sprint 6 · v0.5.0 · sprint 1 of 2". Annotated states such as `active, sprint 1 of 2` and `done, released …` are parsed into canonical active/completed states with the original explanation retained. A stale active plan row remains a visible conflict when Gitea has published its release or closed its milestone. Incomplete label lists cannot establish a current sub-sprint. Historical sprint milestones, version containers and backlog remain separate rows. MCR is an autonomous operator tool (#477), outside product sprints (#581).

Partial issue history preserves the independently verified plan-sprint/release identity (#664). Dashboard and Overview name sub-sprint evidence as pending; they show neither the release's percentage as current sub-sprint progress nor all release issues as the current sub-sprint's issues. Completion restores the label/count automatically; a new unrelated issue can make that evidence pending again without hiding the identity. Missing publication evidence and plan/milestone conflicts remain unavailable. The bounded adapter → metric → view regression is in `server/test/project-metrics.test.mjs`; activation still follows review/merge through the delegate.

Release publication, tags, milestone state and changelog dates are independent evidence. The adapter follows bounded list pagination, retains known IDs when new records shift page boundaries, removes absent records only after a complete resweep, including server-capped pages, and accepts tag commits as strings, commit.id or commit.sha. An absent publication is never inferred from incomplete or failed API pages. PR descriptions with a check command but no stated outcome say so; check-fast keeps its own name. Status and reviews of open PRs refresh independently of PR updated_at. The log reader continues to accept bounded wrapper arrays; its file, header and time limits are unchanged.

Issue #495 rolls back the independent Angular/app/image direction. The current runtime is the original `mcr/frontend/` HTML/CSS/JavaScript dashboard served by `mcr/server/`, either through the existing Docker stack or as a native Node process. The Docker MCR remains part of the project stack and stops with `make down`. The dashboard and configuration-driven environment/services directory were delivered under #502; missing configuration and unchecked services remain explicit, with no invented URLs. The independent Angular runtime, MCR image, and separate Compose lifecycle are not part of the target.

Verification: `node --test mcr/server/test/sprint-mapping.test.mjs mcr/server/test/ailog.test.mjs mcr/server/test/project-metrics.test.mjs mcr/server/test/plan-retro.test.mjs` covers plan maintenance, missing/conflicting mappings, historical compatibility and wrapper array ingestion. Run the complete MCR suite and the design checks before integration.

## Source audit (#602)

The LAN follow-up #644 separates native listening (`MCR_BIND`) from Docker host publication (`MCR_PUBLISH_BIND`) and requires explicit LAN hosts. Since #680 the Local, Local Docker, Dev and Stage accounts stay available on a network the operator trusts. Preserve unknown Host=421, exact POST Origin/header, private-file validation, production rejection and secret clearing. Verify with the LAN/config/QA HTTP tests and synthetic browser regression, including plain-HTTP Copy. Delegate activation follows merge; the author never reads the real account source or changes the shared stack.

| Routes | Source and outcome |
| --- | --- |
| `#phases` | Gitea milestones, release-scoped labels and planning comments are joined with the active plan row; conflicting sources are named rather than silently resolved. Publication, tag, milestone and changelog are independent columns. Pending or failed list pages cannot establish absence. |
| `#dashboard`, `#overview` | Same sprint selection as Phases. Gitea terminal Actions statuses feed CI rates; partial lists stay named. Issue lead time requires a merged closing PR. Branch endpoint failures name their cause. |
| `#project` | Issues, labels, milestones and PR links use the same bounded Gitea history, including backlog and non-numbered releases. |
| `#evidence`, PR dialog | PR description commands retain their actual name and distinguish missing reports from unspecified results; no outcome or SHA is invented. Review/status failures carry endpoint causes. Expiring observations catch CI reruns and review changes without a PR timestamp change. |
| `#activity`, `#machine` | Log headers/messages, statistics and collection state remain their sources. Missing usage is not zero; host telemetry, model state, attempts and billing remain unavailable for the catalogued reasons. |
| `#services` | Configuration and bounded probes remain authoritative. Routine payloads never reveal QA passwords; the guarded explicit POST is unchanged. |
| `#workbench`, `#history` | Task API and runner state remain authoritative; no synthetic project progress is substituted. |
| `#learning`, `#boundaries` | Retrospective/lesson files and Gitea decision comments remain authoritative. Incomplete comment history cannot establish decisions or approvals. The former 300-line comparison is explicitly historical after #576. Runner limits remain sourced from the runner. |

Release rows sort numerically by version, so the current ladder ends with v1.6.0 rather than mixing future milestones with recent publication dates. A tag or changelog entry cannot establish a Gitea publication. The Product Owner repaired missing historical publication records separately while #602 was in progress; the live read adapter reflects those records without manual dashboard data. Required CI contexts are not collected by the read adapter; the UI names that collection gap rather than inventing a permission response.

Polling observation times and request counts remain in source persistence for cache expiry and restart recovery. The shared Gitea projection excludes them from objects and metrics, so unchanged polling cannot consume snapshot retention; real evidence or availability changes still create revisions. The collector/store regression in `project-metrics.test.mjs` verifies preserved history, periodic refresh and restart recovery together.

Security: API and comment contents are untrusted input. Collection remains GET-only with the dedicated token, fixed same-repository paths, request/body/page bounds, a 16 MiB list-history cache budget and text rendering; external pagination URLs are never followed. `project-metrics.test.mjs` uses only synthetic fixtures and checks token isolation, source failures, history bounds and absence of HTML sinks. Redaction, the jail and private QA routes are unchanged.

Verification commands: complete MCR Node tests, design structure check and its tests, JavaScript syntax checks, MCR Markdown lint and `make check-fast`. Browser acceptance uses an isolated branch server on a checked free loopback port, observes the real project sources and compares all twelve routes with their source APIs. The private account route is disabled in that preview and intercepted in the browser; no real account file, passwords, screenshots or traces enter the evidence. Synthetic fixtures cover malformed/failed sources, capped and repeated list records, cache budgets, stale observations, sub-sprint advancement, numeric release ordering and text-only rendering. Final check counts and the per-view source comparison belong to the PR evidence. Activation after merge belongs to the delegate: fast-forward the main copy and recreate only MCR.

## Missing observed checkout (#486)

Configuration and HTTP startup tolerate an absent or file-valued `MCR_PROJECT_ROOT`. The tool installation and writable state must remain separate from the observed input; source readers continue to enforce their existing path boundaries and retry rules. Canonical project-path redaction is resolved on use, including when a checkout appears or its symlink target changes after startup. The service creates no observed checkout. `source-loss.test.mjs` starts the real entry point and checks availability and collection recovery; `observed-redactor.test.mjs` covers late path resolution and unchanged redaction budgets. These suites and configuration/log-route tests run in the required CI Tooling job.

## Service groups and preview input (#496)

Repository and project links are grouped under Gitea, outside the five environment sections. The services API keeps its legacy flat list and adds checked `serviceGroups` alongside `environments`. A preview may install code from a worktree while observing the actual main checkout: use separate read-only code and project mounts. Otherwise ignored logs and an out-of-mount linked Git directory make log/Git/statistics fail legitimately. Verify positive `last_success_at` values after correcting the observed input; `unknown` alone is no recovery proof.

The directory now renders compact service rows and native collapsible groups with green/red reachability badges. Mobile opens Local Docker initially; desktop opens every group, and Expand all/Collapse all stays available. Check now retains disclosure state and summary focus. All configured HTTP destinations are checked, including previously unprobed repository, style guide and MCR links. Native MCR probes preserve the loopback Host header when the transport uses the Docker host alias. Invalid credential-bearing Gitea URLs are rejected before publication or probing.

## Private QA account API (#506)

Project-root `.accounts.json` is optional, private and excluded from Git and Docker builds. The guarded account API lists only metadata and reveals one non-production password by explicit POST. Invalid or missing files disable only this feature. Backend hardening is merged in #528; decision #546 (comment 17386) accepts the residual same-host/container trust risk for local QA data. See `qa-accounts.md` for the schema and full boundary. The classic Show/Copy UI in #526 is merged, including expiry and lifecycle clearing; its original activation evidence is #423 comment 18153.

Verify with `node --test mcr/server/test/qa-accounts*.test.mjs` and `bash bin/tests/qa-accounts-ignore.test.sh`. Never use real credentials in tests or captured browser evidence.

## Local agent configuration (issue #387)

`.claude/` and `.codex/` are ignored local directories. Workbench creation prepares missing defaults with `bin/agent-setup.sh` before starting an agent; existing local files are preserved. Hook contract tests read the portable templates under `.agents/templates/`.

## SQLite storage and historical log archive (#639/#643/#781)

Keep one control room container per data volume. Writer PIDs are meaningful only in the same PID namespace. Startup clears leases with the current PID or a PID confirmed gone. After a normal stop expect zero leases and after restart expect one. See [SQLite storage and recovery](README.md#sqlite-storage-and-recovery-439639643).

The private database is schema 3: evidence snapshots/events/source state/history and MCR-owned tasks use separate tables. `TaskStore` shares the existing store connection/transactions and keeps one immutable prompt keyed by the task ID. No predecessor/revision relation is inferred. Workbench HTTP shapes and live actions stay unchanged; interrupted runs recover as failed on service startup. Schema 3 adds a separate archive of normalized log-header metadata and daily-agent rollups; message bodies are never persisted.

Schema 3 stores archive state, per-file fingerprints/aliases, normalized events and daily-agent rollups in separate tables. The archive survives rotation of the live collector window. Alias and event identities make imports idempotent, corrected files replace prior contributions, and supersede references retract their target even across batches. Task import creates a sanitized private backup before any task row, protects its filename manifest, commits at most 100 rows with an atomic cursor and resumes after interruption. Originals remain untouched and completed imports never reapply old JSON. One private policy handles configured credentials and labelled assignments in property names, nested values, JSON text, backups and new agent prompt forwarding; private names redact their complete entry and key collisions fail before writing. The workbench adds optional environment/account-name references from non-secret QA metadata without calling Reveal or adding task API fields; no real account source is involved. `db-tool` verifies complete task/prompt pairs, backs up consistently and restores supported older schema versions; those backups upgrade on restart. A 16 MiB retained-WAL limit and best-effort startup checkpoint release idle import journals without promising a hard cap during active reads/writes.

Verification: task migration coverage includes immutable prompts, stable IDs/relations, 205-record interrupted import, manifest corruption, backup-first failure/retry, private canaries, unsafe files, old-schema restore and process crash. History coverage is in `log-history-store.test.mjs`, `log-history-import.test.mjs` (>5,000-file range and resume), and `log-history-runtime.test.mjs` (archive metrics, baseline compatibility and lifecycle). The operator history CLI backs up an existing database before `backfill` or `rescan`; manually retain the instance backup and keep the source logs unchanged. The isolated-copy benchmark/browser evidence for the original #781 feature was completed on its reviewed head (PR #809), followed by the recorded delegate activation. Those historical gates do not approve later source changes; current checks and activation receipts belong on the current work issue.

## History reconciliation report cost (#857)

Background import/reconciliation no longer evaluates a full quality report for every chunk when no progress observer is attached. Explicit callbacks remain awaited with committed cursors, including rejection/resume. Full quality scans are cached by data generation/lifecycle; cursor/total and in-progress wording remain current without invalidating unchanged quality. Tests count real full-report SQL preparations, verify skip invalidation and preserve the existing import/rotation/resume contract. No schema, dependency, credential/QA/LAN or shared runtime change.

The integrated100k measurement for #805 exposed this cost; baseline and intermediate failures are retained outside Git. Final import is60.86s versus321.20s, with100,000events/0skips and concurrent rescan retained. Summary/signals p95 are1.5–1.6ms; deep archive page1000 is20.093ms, strictly above the declared20ms target. That residual is tracked as859, with budgets_met:false preserved; no lucky rerun or target relaxation is claimed. The final report, numeric budget checks, exact source manifest and required full checks are posted on857/its PR. This section does not claim shared activation or replace the fresh exact-head independent review/human approval. PR851 owns separate rename-proof/report classification changes; preserve both at integration.

## State

### Historical log import and view coverage (#781)

Before importing an existing instance, stop/coordinate its writer and take an operator backup. Then use the local CLI:

```sh
node mcr/server/history-tool.mjs report <data-dir>
node mcr/server/history-tool.mjs backfill <data-dir> <project-root>
node mcr/server/history-tool.mjs rescan <data-dir> <project-root>
```

`report` is read-only. `backfill` and `rescan` create a consistent `before-history-<timestamp>.db` copy when the database exists before they write. Backfill scans all `.md` filenames in batches of 100, reads no more than 8 KiB per candidate header and saves a cursor after each batch; an interrupted import resumes, and a completed repeat does not scan or write. `rescan` is an intentional refresh and also backs up first. The CLI is local-only: it does not call Gitea, read QA accounts, start agents or modify source logs. Keep an independent backup and do not remove or alter source logs as part of import.

Before the first schema-3 upgrade/import, the delegate takes a consistent volume backup. Stop MCR, run the backup-first history CLI, then restart (or run the CLI before the first new-version start). Ordinary startup never begins the first full scan; it resumes an already begun checkpoint and reconciles an existing archive. Before an operator begins import the report states that history has not been imported. At runtime, a watcher and five-minute metadata reconciliation find new/changed files, including old-dated files outside the recent live window. Reconciliation checks bounded headers and skips unchanged fingerprints. A temporary unreadable/non-regular file retains its prior event metadata while recording the skip; other rejected inputs appear in `skip_reasons`. `complete` means filename scanning completed, not that every file was parsed. Each stored filename record gets one disposition: its parse/read reason, duplicate alias, superseded event, or no issue. The report exposes `processed_files`, `source_files`, `events`, `skipped_files`, reason counts, `retained_files`, `legacy_normalized`, `ambiguous_entries`, and timestamp-derived first/last days. `retained_files` separately counts previous good metadata retained after failed reads. Legacy files that lack stable identity metadata remain ambiguous; usage is not inferred for them. The earliest day comes from actual event timestamps: the private copy used during implementation had legacy metadata dated 2026-10-23, but this is not a configured start date.

| View | Log-window dependence |
| --- | --- |
| Dashboard | K-08 uses all recorded archive days once complete; import/fallback provenance, gaps and missing token usage are shown. |
| Overview | K-51/K-52/K-60/K-62 use the archive when complete. K-07 then uses event timestamps from the chosen revision baseline through now; without a complete archive it falls back to compatible snapshot-counter deltas, suppressing usage fields across a recent-window/archive basis switch. Its signal feed remains recent. |
| Activity | Recent scope pages the bounded message list; Recorded metadata history pages archive rows, 20 per page by default, up to 100 with agent/issue filters, a coverage report, and at most 200 issue-picker options. Archived rows are metadata-only and have no message-body action. |
| Machine | K-60/K-62 use the durable archive when complete and the recent collector window while incomplete; the view labels the active basis. Recent-reader quality and archive skip/ambiguity report remain separate. |
| Evidence | Gitea review/check records remain independent; aborted-review K-25 uses archived log metadata when complete. |
| Guardrails | K-64 uses archive-backed K-60 when complete; Gitea and runner evidence retain their existing sources. |
| Phases, Project | Gitea and plan sources; unaffected by the ai-log window. |
| Learning loops | Retrospective and lesson files; unaffected by the ai-log window. |
| Workbench, Tasks & revisions | Instance-local runner/task API; unaffected by the ai-log window. |
| Signal stream | Intentionally recent snapshot feed, including bounded recent log events; not a historical log browser. |

Metrics are based on accepted dated header metadata. Missing usage fields remain unknown or partial, and skipped/ambiguous records are not estimated. The completed original #781 benchmark/browser and activation evidence is recorded on #781/PR #809. A later private replay is implementation evidence only and does not inherit that exact-head acceptance.

- Service `node mcr/server/main.mjs`: original `mcr/frontend/` dashboard, read API, collection at a fixed 30 s interval, shared state for all browsers, storage under `mcr/var/` (revisions only for changed content, no reuse after restart, SQLite `seen` against duplicate events and `history` for deltas). Docker runs it as part of the existing stack; native mode runs the same process directly.
- Reachable on loopback by default; native `MCR_BIND` and Docker `MCR_PUBLISH_BIND` control external access. LAN access requires explicit `MCR_HOSTS` names/IPs; unknown hosts get 421 and interfaces never extend the list. QA accounts are available on a trusted LAN (#680); passwords require explicit Show/Copy. No login: existing explicit workbench actions can launch agents, so only trusted local operators may access it. Source collection and routine views remain read-only; tokens never leave the server (`README.md`, section "Access from the LAN").
- Connected sources: `git`, `ailog`, `plan`, `retro`, `stats` and `gitea` (dedicated read account `mcr`, token `MCR_GITEA_TOKEN`, scopes `read:repository` and `read:issue`).
- Metrics: every entry of the catalog is connected. "Unknown" remains with a cause where data objectively is missing: host resources, model state, agent attempts, cost in euros, acceptance-to-approval time (no such step in version 3), required status contexts (not collected by the read adapter).
- Views: dashboard, overview, phases, project, evidence, activity and machine use the shared snapshot; workbench and task history use the task API, learning uses working-copy files, and guardrails combine Gitea evidence with runner metadata. Every state uses the common tone map. Sample project data is removed; historical guideline comparisons are labelled as historical.
- The configuration-driven environment/services overview is delivered under #502: it covers native local, local Docker, remote development, stage, and production, with repository/project links grouped under Gitea. Links come from configuration; missing values are unknown/not configured and unverified endpoints remain marked unverified.

## Checks

The Services view's private QA controls (#526, API prerequisite #506) use explicit Show/Copy actions and clear plaintext after 60 seconds or when the view becomes inactive. Optional account failures leave service monitoring usable. Unchanged automatic metadata polling preserves a displayed password; manual refresh clears it. Changed metadata clears plaintext before refreshing account rows; failed metadata clears both rows and plaintext. Decision #546 (comment 17386) accepts the residual local-container trust risk; `qa-accounts.md` documents the boundary. The synthetic browser regression runs with `MCR_PLAYWRIGHT_PACKAGE=/path/to/@playwright/test/package.json node mcr/tools/qa-accounts-browser.mjs`; it owns its temporary project/server and never reads the actual private account file. Changes still require exact-head review and CI; shared-stack activation remains a delegate operation.

```sh
node --test mcr/server/test/*.test.mjs
node mcr/tools/check-design.mjs
node --test mcr/tools/check-design.test.mjs
```

CI's required Tests · Tooling job runs the sprint mapping, log ingestion, project metric and plan-adapter suites plus the design checks. Local `make check-fast` does not include them; run the affected suites and `markdownlint-cli2 'mcr/**/*.md'` explicitly for MCR changes. The full MCR suite also needs Git 2.42+ and process-list access; a sandbox that denies `pgrep` cannot verify its process-shutdown cases.

## Reporting views (#2223)

Release versions and milestones open newest first. Sprint velocity shows recent verified delivery and keeps older periods available. Backlog reads bounded lists alongside the summary, fetches full details on demand, and reuses a list until its revision changes. Page and size are local browser preferences; Activity keeps separate settings per scope. The synthetic planning and activity journeys exercise keyboard, themes, responsive layouts and paging. The release work item remains separate; exact-head checks and activation evidence belong on #2223.

## Open points

- Bounded history collection (#602) uses two rotating list-continuation slots per cycle. Pending pages remain partial; the cap is 100 pages / 5000 records. First pages refresh each cycle, while older pages refresh over multiple cycles.
- Open-head status refreshes after 30 seconds and open-PR reviews after 60 seconds even when updated_at stays unchanged; oldest observations get priority. Missing or failed evidence retains its endpoint cause.
- An existing `mcr/var/` gets a one-time burst of Gitea events (merges, reviews, closed issues) on the first successful Gitea fetch; only an empty storage counts as the baseline.
- The logs contain real ambiguities (entries without `turn` and `seq`); "Machine" shows them as a quality finding.
- The issue assignment in the log comes from the branch of the working copy whose hooks write the entry (`CLAUDE_PROJECT_DIR`). Sessions started in the main working copy on `develop` log `issue: null` even when they work in `.cache/worktrees/<n>`, so agent time and tokens of current packages are mostly unattributed; review runs are attributed through their `pr`. Remedy outside the MCR: set `AI_ISSUE` in such sessions or let `current_issue` read the branch of the current directory. Issue numbers #2 to #12 in the log are from before the repository rebuild and are marked "not in Gitea".
- `bin/ai-log-stats.sh` (Q-STATS, cross-check in "Machine") still counts Codex `input` including `cached_input`; the MCR rule (K-60) subtracts it.
- Workbench and task history read the runner API; no task state establishes product release acceptance.

## Origin

Click dummy from an earlier prototype (#7); collection from #12; Gitea, metrics and LAN access since 2026-10-25.

## Existing evidence and identity guard (#643)

Source/event identity normalization fails visibly before writes when masking changes a key; legacy evidence backups preflight those identities as well. Unsafe existing SQLite evidence is quarantined by refusal (`EVIDENCE_UNSAFE`), without rewriting old immutable records or copying them into a new backup/restore. The operator keeps the original private input and repairs an isolated copy. The completed audit is keyed to policy/schema/configured credentials; an interrupted audit restarts. First use requires the previous writer stopped and can take tens of seconds on a large store, while later matching-policy starts/backups reuse the completed check. CLI and internal callers must use the same runtime credential policy. Backup compacts a consistent snapshot with `VACUUM INTO` in a built-in worker, then force-audits that exact staged file’s rows and configured/shared credential bytes, checks integrity, fsyncs and atomically publishes it. It holds no outer VACUUM transaction or long live-writer reservation. Rejected staging is removed, and restore checks rows plus raw bytes before replacement. JavaScript callers await backup. Legacy JSONL is framed first and masked record by record, preserving adjacent evidence even after malformed credential assignments. Task-finalization retry/recovery remains follow-up #788. Existing private original artifacts are not retroactively sanitized.

The replacement is merged in PR #738. Its exact-head checks, reviews and accepted content-fidelity limitation (#796) are recorded on #643/#738; later work does not inherit an approval from that head.

The final #792 correction rejects duplicate decoded JSON properties at every depth before using parsed results, canonicalizes every recognized JSON structure and invalidates the evidence policy stamp. Ordinary non-JSON prose remains intact. Deterministic generated variants cover the same class across forwarding, persistence, legacy import, backup and restore. Stakeholder scope cap and delivery gates: #439/23049, #643/23063 and #439/23066; no separate private preflight, no further broad hardening.

## Operational entry and current-list queries (#640)

Overview uses the bounded summary API and the shared SQLite query/list pattern; Dashboard keeps its route. Current snapshot membership, not the historical upsert cache, determines list membership. The private TEMP index uses the existing connection, yields between100-row chunks, switches complete generations atomically and does not change the persistent schema/backup/retention contract. Query pages default to20/max100; selected PR/log evidence is fetched separately. Source quality and previous-generation causes stay explicit. Full source titles remain searchable when displayed as bounded excerpts.

Only the active view renders and polls its data store. Overview requests summary/list data, keeps controls and open sections mounted and buffers changed list results until Update list. All12routes and live actions remain. Navigation retains the existing styled wordmark; Activity uses a clock glyph. Decision provenance follows #439/22257 and #640/20724, with configured exact-prefix relays, explicit approver records and honest terminal closures. Retention is informational.

Verification commands are in README, including the synthetic entry browser journey. Current-source results and exact-head handoffs belong on #640; historical checks do not approve an integrated head. Runtime replay measurements remain distinct from live-provider checks. Budgets follow #439/22276. #767 requires the delegate's operator-journey UI look before merge; code review and CI do not replace it. Product admin/website credentials under #770 are not used by the autonomous synthetic MCR preview.

## Hermetic fixture entry (#801)

`node mcr/tools/test.mjs` is the standard MCR fixture entry, with optional Node test arguments for focused selections. Its child receives a private empty observed project, HOME and temp directory and a positive OS environment; it does not read an operator `.env` or inherit credentials, Git configuration or Node preloads. Explicit configuration tests continue to supply synthetic values. The default runtime loader, backup policy and live-writer guards are unchanged. A synthetic linked `.env` reproduced the previous WRITER_RUNNING failure; the new entry passes the same SQLite fixtures, the explicit configuration suite and an inherited-credential canary probe. Full final checks/evidence are posted on the PR. The existing #759 CI-suite coverage item remains separately owned.

Issue #808 investigation: 20 unchanged targeted filter-suite runs passed, as did40 rapid timestamp probes (none had equal old/new mtime or ctime). The historical flake is not reproduced here and is not claimed fixed. No sleep, assertion weakening or speculative Git-reader change was introduced; #808 remains open.

## Operator-list follow-ups (#824, #821, #816, #820, #811, #804, #795)

The #824 bundle gives lessons content identities across buffered prepend/reorder, and an explicit unavailable explanation when a displayed lesson disappears. It overlays only current line samples for running IDs already in a bounded SQLite task page. Reported local checks distinguish hypothetical failure requirements from executed failures and mark conflicting attempts of the same command ambiguous, preserving failure SHA provenance; CI remains separate.

Archive headers are shorter while mounted Coverage disclosures keep the full note, range and every skip reason. Activity explains its metadata-only boundary once and still offers no archived message action. Closed Machine source cards remain compact, Overview notices have a wrapping text/link gap, and README names Overview as the start page. The sidebar already covers the viewport at the document bottom; its reported full-page gap was a capture artifact, so its styling and wordmark are unchanged. A real skip-action defect was found: `#main` was interpreted as Overview instead of moving focus. It now focuses the main landmark while preserving the route, with its existing styling.

Verification: focused metadata/identity/check/chart regressions and synthetic `mcr/tools/operator-browser.mjs` cover 390/1440 light/dark, buffered updates/removal, mounted controls/page, source-card keyboard focus, archive disclosures, notice wrapping, skip-link position/focus/route and scroll-reset captures. Final full-suite/check evidence is recorded on the PR; this section does not grant release acceptance or shared-stack activation. The import/collector 100k integration measurement remains #805, and default test-environment isolation is supplied by merged #801.

## Operator access and fixture coverage (#759)

The development nginx proxy forwards the requested raw hostname with the configured MCR backend port to the existing exact Node allowlist. It translates only an exact page-origin mutation and leaves any other origin absent, preserving the existing rejection. Loopback and explicitly configured trusted LAN access use the same policy; no public/stage/production MCR include or credential policy changes. The isolated `dev-proxy-test.mjs` uses its own synthetic four-environment account file, ports and pinned nginx container; optional SSH proof uses an explicitly configured second host and emits check booleans only. Never point it at the real account file or shared stack.

Copy preserves the exact selected value or reports failure when the browser fallback would normalize line endings. The synthetic account browser covers API success/refusal and real nonsecure-context fallback with CR, CRLF, LF, whitespace and tabs. The service catalog test asserts every expected ID before checking its labels. Existing durability/task suites join the Tooling job through the hermetic fixture entry; required CI contexts, product assertions and design checks stay intact. #734 is already supplied by merged #738, and the bounded #125 recheck reports a provider mismatch before inference rather than claiming model/tool compatibility. Final per-head checks and second-host evidence are recorded on the PR; the delegate owns activation.

## Task completion recovery (#788)

The finalization slice of #788/22981 adds a bounded sanitized private journal before the result save, four fixed retries, a visible `finalizing` state and restart replay without rerunning agents. The original prompt revision and task identity are checked before staging/replay; completed cleanup replays idempotently. A following Start retries a retained result before creating another task. No schema, dependency, QA access or credential-policy change is included. The other four parser/changed-credential items remain open.

SQLite-only backup/restore refuses pending journals or a directly observed pending completion (`TASK_FINALIZATION_PENDING`). Separate-process operations conservatively refuse another live writer with a running task row. Never remove a journal to clear a warning. A staged result can replay from its journal after normal shutdown/restart; a complete stopped-volume recovery copy covers only journaled/committed state. If staging fails, keep the process alive and repair storage in place: restart or a stopped volume cannot preserve the sole memory copy. Retry Start before shutdown; if shutdown was already deferred, repair storage and repeat the normal shutdown signal to retry persistence, then restart only after shutdown succeeds. The complete recovery instructions are in README. In-process running-task backup concurrency and collector-only online backup stay available; external tools wait for an active task to finish/recover or stop. This is process-restart recovery, not a power-loss guarantee. The delegate alone activates the reviewed source on the shared stack after merge. Verification is in `task-finalization.test.mjs`; final checks, browser evidence and exact-head independent verdict belong to the PR.

### Activity conversation tree (#2217)

Activity → Log from ai-log → Agent conversations shows collapsible branches, with navigation to verified relatives on other pages. Unlinked events stay available. The GPU dispatcher accepts a recorded originating request from a successfully identified plan. The isolated browser proof is `mcr/tools/activity-browser.mjs`, and the focused service and dispatch tests are `mcr/server/test/log-conversations.test.mjs` and `bin/tests/local-agent-dispatch.test.sh`. Verify live source coverage after activation. Historical runs without verified parents remain unlinked.
