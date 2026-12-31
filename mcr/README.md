# Main Control Room

Internal development control room of `basic`. A local service collects the project sources on its own (Git, `ai-log`, plan, retrospectives, Gitea) and shows the real state in twelve views; every view carries its classification (`DATA-CATALOG.md`). Workbench and task history read their instance-local task API; learning reads retrospective and lesson files. Merely browsing the views starts no agents.

Read [AGENTS.md](AGENTS.md) and [HANDOFF.md](HANDOFF.md) before making changes. Plan: `plan/50-control-room/`.

## Start

Docker: run `make dev`, then open <https://localhost:10210/mcr/>; the Node service's API is at `/mcr/api/`. Native: run `node mcr/server/main.mjs`; the dashboard and API are served by that process on the configured loopback `MCR_PORT` (default 10290). The original HTML/CSS/JavaScript dashboard in `mcr/frontend/` is the current UI. The development `/mcr/` proxy preserves the requested hostname with the configured backend port, so the same explicit `MCR_HOSTS` allowlist controls native and proxied access. It translates only the exact page origin for mutations; unknown hosts and foreign origins remain denied. The Docker service remains part of the existing project stack and stops with `make down`.

Issue #495 supersedes the Angular extraction and separate MCR image/Compose proposal. The MCR has no independent Angular app or Compose lifecycle. Its dashboard must provide an environment/services overview for native local, local Docker, remote development, stage and production. Links are configuration-driven; missing and unverified values must remain explicit, with no invented URLs or public exposure. Current requirements are in this README and `mcr/DATA-CATALOG.md`.

The dashboard reads the active release from the `Status` column of the `## Releases` table in [the plan](../plan/README.md), joined to the Gitea milestone of the same name (counters, due date, publication). Sprints and `sprint:n` labels are retired (#499): one entry per milestone, and an open `vX.Y.Z` milestone without a table row, a published or closed active release, or a duplicate stays a visible conflict. The goal comes from the table, otherwise from the milestone description. Milestone closure counters describe issue closure, not stakeholder release acceptance.

`MCR_PROJECT_ROOT` is an observed input, not a startup prerequisite. When the checkout is absent or reinitialized, the UI and HTTP API remain available. Readers report source errors, retain their last known data with freshness information, and recover on their existing collection/retry schedule. Docker development persists MCR data in its named volume; native development uses the configured data directory. Credentials are supplied through the MCR runtime environment.

## Environments and services

The Services view gives Gitea and its repository/project links their own block, separate from native local development, local Docker development, remote dev, stage and production. Links remain visible when a probe fails. Each result names its last check time; a failed directory request retains the previous result and marks it as old. HTTP 2xx/3xx counts as reachable; other responses include their status, and timeout/refusal is unreachable. Missing origins are shown as unconfigured, never as a failed deployment.

These read-only probes report HTTP reachability. The existing internal-CA probe does not validate HTTPS certificates; a reachable result is not a TLS/security assessment. Probes send no credentials and follow no redirects.

The directory uses compact rows in collapsible groups. Green Reachable and red Unreachable badges retain their text in both themes; group headers summarize the results even when closed. Mobile initially opens Local Docker, while desktop opens all groups. Expand all/Collapse all and keyboard-operated summaries expose every configured destination. Refresh preserves the user's open groups and focused summary. Unconfigured environments show one reason instead of empty service cards; no Not checked badges are displayed. Known HTTP links, including Gitea, the style guide and MCR, are probed directly.

Local ports come from the existing `NATIVE_*`, `SYMFONY_PORT`, Caddy, mail and database-tool settings. Set `MCR_DEV_BASE_URL`, `MCR_STAGE_BASE_URL` and `MCR_PROD_BASE_URL` to the public environment origins; dev/stage may also use the existing `DEPLOY_BASSLAB_URL_DEV` / `DEPLOY_BASSLAB_URL_STAGE` settings. Optional `MCR_DEV_MAIL_URL` and `MCR_STAGE_MAIL_URL` name the separate mail-catcher web endpoints. Store actual values in ignored local `.env` or the container environment, never credentials or query tokens. Production stays unconfigured until its address is supplied.

## Configuration

Environment before `.env` in the project root (read, never executed):

| Key                   | Default                      | Meaning                                                                                                                               |
| --------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `MCR_PROJECT_START` | first Git commit | Optional runtime environment override in `YYYY-MM-DD` format (Europe/Berlin). Use for shallow or unavailable checkouts. Earlier usage is excluded from charts, totals and Top issues and counted in coverage. |
| `MCR_PROJECT_ROOT`    | repository containing `mcr/` | observed project; from the environment only                                                                                           |
| `MCR_PORT`            | `10290`                      | port                                                                                                                                  |
| `MCR_BIND`            | `127.0.0.1`                  | bind address: `127.0.0.1`, `0.0.0.0`, `::` or one address of this host (IP literals only)                                             |
| `MCR_PUBLISH_BIND`    | `127.0.0.1`                  | Docker host publication; passed unchanged into the container to determine external exposure                                            |
| `MCR_HOSTS`           | –                            | exact names/IPs without ports, comma-separated; required for LAN exposure; no automatic interface addresses or wildcards                 |
| `MCR_WORKBENCH`       | – (off)                      | `1` switches the workbench routes on; empty or unset keeps them off (404); any other value is a configuration error                   |
| `MCR_SOURCE_INTERVAL` | `30`                         | interval between collection cycles in seconds (individual sources such as `stats` may use their own interval, e.g. 300 s); a source counts as stale after two of its intervals plus its time limit without success (or two failures in a row) |
| `MCR_DATA_DIR`        | `mcr/var`                    | private SQLite database, backups and working directory (ignored by version control)                                                                     |
| `MCR_GITEA_TOKEN`     | –                            | dedicated Gitea read token (from package 52); if missing, Gitea is "unavailable"                                                      |
| `GITEA_TOKEN_CLAUDE`  | –                            | the Claude work token, read only for the pull request of a workbench task (#134); without it the action answers 503                   |
| `GITEA_URL`           | –                            | Gitea base address, `https` only                                                                                                      |
| `GITEA_OWNER`         | `bassix`                     | owner of the repository                                                                                                               |
| `GITEA_REPO`          | `basic`                      | name of the repository                                                                                                                |
| `MCR_APPROVERS`       | –                            | logins of the humans for H2/H3 (from package 53)                                                                                      |
| `MCR_DECISION_RELAYS` | `claude-bot` | explicit relay logins for comments starting with `Stakeholder decision`; an explicit empty value disables relays; this grants no write or release approval |
| `MCR_PROBE_HOST`      | `127.0.0.1`                  | host the Services page pings for the health of the other services; the Docker service sets `host.docker.internal`                     |
| `MCR_PROBE_MODE`      | `native`                     | `docker` lets the Services page probe the stack services by their container names on the internal network; the Docker service sets it |
| `DOZZLE_URL`          | –                            | optional link tile of the Services page (http:// or https://)                                                                         |
| `OPEN_WEBUI_URL`      | –                            | optional link tile of the Services page (http:// or https://)                                                                         |

The MCR process makes service health probes. Native mode uses `MCR_PROBE_HOST=127.0.0.1` with the published host ports. The Docker development service sets `MCR_PROBE_HOST=host.docker.internal` and `MCR_PROBE_MODE=docker`; its `extra_hosts` maps that name to the host gateway, so probes from inside the container can reach host services such as native Ollama while stack services use Compose DNS. A preview container needs the same host-gateway mapping for host probes to be meaningful.

When previewing code from a feature worktree, keep the installed MCR code separate from its observed input: mount or configure the actual main checkout as `MCR_PROJECT_ROOT`. Ignored `ai-log/` is absent from a new worktree, and a linked `.git` file may point outside a Docker mount; observing that worktree can therefore leave log, Git and statistics unavailable. For a container preview, mount the worktree for the MCR code and set `MCR_PROJECT_ROOT` to the main checkout independently. Point to the real checkout rather than creating empty sources or returning zero counts.

The MCR never reads `GITEA_TOKEN`, `GITEA_TOKEN_CODEX` or `GITEA_TOKEN_OLLAMA`; `GITEA_TOKEN_CLAUDE` only for workbench pull requests. Example for looking at the main checkout from a worktree: `MCR_PROJECT_ROOT=/path/to/checkout node mcr/server/main.mjs`.

## Retained source history (#800/#812)

A restart restores normalized Gitea list records from the private source checkpoint. First pages refresh known IDs, while unvisited saved records remain visible until that endpoint completes a successful bounded sweep. Optional failed endpoints retain their previous records with named failures. Retained PR/comment evidence is marked pending rather than asserted current. Only the same configured repository/origin is joined. The existing5000-record and16MiB budgets remain: at capacity, known records are kept and unseen additions wait with an explicit cause. No raw issue/PR/comment body is added to the checkpoint, and no unbounded startup fetch is introduced.

The metadata archive records an observed rename only when one former name is absent and its unchanged file fingerprint and event identity match the current file (or its previously observed state). Its private filename disposition records the redirect; it contributes no second event. Corrections and explicit filename supersedes follow that provenance across restart and rename chains. Copies, mere matching metadata, disappeared/rotated files and ambiguous/unobserved moves are not guessed to be renames. Existing history without recorded proof is not retroactively collapsed. The import report exposes the fixed `renamed_metadata` reason. Schema3, original logs, task/QA data and retention remain unchanged.

## SQLite storage and recovery (#439/#639/#643)

Run only one control room container per data volume. The operator must enforce this because separate PID namespaces can reuse the same PID. Writer leases protect an uncached evidence check and a restore against a second live writer process in the same PID namespace. A matching cached check skips that probe. An uncertain probe counts as live.

On startup MCR replaces leases from stopped instances whose PID is now its own or no longer exists. SIGTERM and SIGINT normally close the listener and release the lease. A second signal during shutdown or an eight-second drain timeout forces exit. The development service allows 30 seconds before a hard kill so a synchronous SQLite WAL checkpoint can finish even on a large database.

Node's built-in `node:sqlite` stores snapshots, the current revision, events, seen IDs, source caches, retention and summary history in one `MCR_DATA_DIR/mcr.db`. No package is installed. The native runtime requires Node with `DatabaseSync` (the repository host uses Node 26; the existing Node 24 Alpine image supports it). WAL, a 3 s busy timeout and NORMAL synchronization allow readers during short writer transactions. Schema steps are transactional, recorded in `schema_migrations` and exposed by `PRAGMA user_version` and the local check command. Queryable evidence columns and indexes accompany the full snapshot/cache JSON. Derived evidence and MCR-owned bookkeeping use separate tables.

Schema 3 adds a separate historical log archive and daily/agent rollups. It stores normalized header metadata and an allowlist of token fields, never prompt or answer bodies. The live collector remains bounded to its recent window; archival history is not pruned when log files rotate out of that window. Historical usage and the full daily series are available only after the archive reports a complete scan. Until then, archive-backed metrics remain unavailable or use their explicitly labelled recent fallback. Invalid, unsafe, malformed, legacy-ambiguous or otherwise unparseable files appear in the archive report; missing usage is not estimated.

The first archive import is an operator action, separate from ordinary service startup. The delegate must take a consistent volume backup before the first schema-3 upgrade or import. Stop MCR, then run `node mcr/server/history-tool.mjs backfill <data-dir> <project-root>`. Restart MCR after the command completes. Alternatively run it before the first new-version startup. The tool makes a consistent `before-history-<timestamp>.db` backup before changing an existing database, scans all candidate `.md` filenames in bounded batches, reads at most 8 KiB of each file header, and persists its cursor so an interrupted run can resume. A completed repeat is a no-op. Use `report <data-dir>` to inspect status and skip counts; `rescan <data-dir> <project-root>` deliberately rechecks the source and also backs up first. Keep the original log source intact. The tool does not contact Gitea, read QA accounts, start agents or write log files.

During service operation, a filesystem watcher ingests bounded recent metadata and a five-minute reconciliation pass catches missed events and downtime, including old-dated files that were not in the live window. It rereads only candidate headers and does not reparse unchanged metadata. Filesystem links, hard links, unsafe names, oversized headers and malformed headers are rejected and reflected in the report; if an existing file becomes temporarily unreadable or non-regular, its prior metadata is retained while the skip is reported. A complete report means the scan finished, not that every source file produced an event: consult `skip_reasons`, `retained_files`, `legacy_normalized`, and `ambiguous_entries` before interpreting totals. Legacy records without enough identity metadata stay ambiguous; the archive does not infer usage for them.

History reconciliation does not calculate unused full quality reports for unobserved chunks. Quality counts are cached by data generation and lifecycle; cursor/total/progress wording still updates on every report without repeating full archive scans. Explicit progress observers retain an awaited report per committed chunk. Archive pages select bounded identities before materializing metadata and reuse generation-scoped issue options; filters, exact timestamp/ID ordering and count freshness remain. This changes no import/retention/skip semantics or API fields.

The GPU development queue uses the same request/answer journal as other agents. Call `bin/local-agent-dispatch.sh <runner> <results-directory> <trusted-task-map.tsv> <task-id> [runner arguments]` at the point that launches the task. The two-column dispatch map binds a task ID to its Gitea issue before execution. The native GPU session and the transport attempt are separate records so that retries remain visible and tokens are counted once. The request names the task and issue. Its response records the runner outcome, timing and reported usage. Free-form remote task and answer files stay on the runner because they can contain credentials unknown to the host. New records publish a stable digest of the native session; replays retain the original deduplication key. Set the trusted host variable `AI_GPU_MODEL` to the configured model. A receipt naming a different model is recorded as unknown.
A planner may provide `AI_PARENT_REQUEST` as the basename of a recorded prompt. The active GPU queue obtains this from its saved plan and the completed wrapper invocation via `bin/local-agent-plan-origin.py`. The verifier compares the exact plan with the named journal result, checks its answer reference, and outputs only the prompt basename. A missing, changed or failed plan leaves the dispatch without a starting request. The dispatch never copies the planner text into its receipt.

For older receipts, run `bin/local-agent-journal.py --results <results-directory> --map <trusted-task-map.tsv>` first. The default dry run validates native session IDs, event times and accounting. Repeat with `--apply` to submit eligible records through the journal writer. A repeated import uses the same journal keys. An explicit `null` issue is for verified historical project work lacking an assignment. The history contains a summary for each such call. Use native event timestamps for chronology and runner minutes for elapsed duration. The dashboard's activity estimate is derived from journal gaps and measures a different quantity.

Activity opens with agent conversations. This view orders the recent collector window by conversation and links replies to their recorded requests, delegations to a unique request in the same session and turn, and child sessions to their recorded delegation. Missing and ambiguous parents stay separate. Issue numbers open Gitea. Recent messages and recorded metadata history remain available as chronological lists. The history scope uses `GET /api/log?scope=history&page=<n>&agent=<all|human|claude|codex|ollama|other>&issue=<all|none|n>`; it returns 50 newest-first metadata rows per page, a coverage report, and at most 200 issue-filter options. History rows have no message body and cannot open one. The recent scope remains the only scope with the redacted message-detail action.

Snapshot revisions remain immutable, retain their numbers across restart and change only for content/source-state changes. Poll timestamps and request counts remain cache diagnostics (#620). Live snapshot limits remain 500 revisions or 14 days, 5000 events, 20000 seen IDs and 2000 summary entries sampled at five-minute intervals; these do not prune schema-3 log-history tables. The current revision survives retention. Tasks use separate tables and are never pruned by evidence retention.

Database schema 2 adds `workbench_tasks` and `prompt_revisions` in one transactional schema step. Task IDs, issue/worktree/branch and PR relations and the HTTP shapes stay unchanged. One immutable prompt is keyed by each task's existing ID; the revision action still copies a prompt into a new task, and no predecessor relation is guessed. Mutable state/output/PR updates cannot overwrite a prompt. A service restart marks interrupted runs failed with `service restarted`.

Task completion uses one bounded private `task-finalization-<id>.json` journal (at most 32 MiB, mode600) in the same data jail before committing its sanitized terminal result to SQLite. Four save attempts use fixed backoff0/100/500/1500ms, in addition to SQLite's existing busy timeout. Until commit and journal cleanup succeed, the API and task filters show `finalizing` / “saving result”, retain the output, and refuse pull-request creation. Exhausted retries report a fixed storage message; a later Start retries saving before any new agent launches. Restart replays the same task/result without rerunning the agent or modifying its immutable prompt. Interrupted cleanup is idempotent. Ordinary interrupted runs without a completion journal still become failed with `service restarted`.

Do not delete a pending journal. SQLite-only backup/restore refuses with `TASK_FINALIZATION_PENDING`, including backup publication after a concurrent pending completion. For a **staged result**, its journal already holds the recoverable result: repair storage and retry persistence, or use normal shutdown and restart to replay it. A complete stopped-volume recovery copy preserves that journaled state. Invalid/linked/conflicting journals fail visibly and remain untouched.

For a **memory-only result**, keep MCR alive: neither a restart nor a stopped-volume copy preserves the sole in-memory result. Repair storage in place and retry Start before requesting shutdown. If shutdown has already been deferred, Start currently remains disabled: after repairing storage, repeat the normal shutdown signal so the existing shutdown path retries persistence; restart only after that shutdown succeeds. Never force termination or rely on a stopped volume while the result is memory-only. No guarantee covers power loss or forced termination before the result is durable. The existing masking policy applies before journal writes; this does not define new changed-credential backup/restart semantics.

Before upgrading an instance, take a consistent data-volume backup and stop the old MCR writer. Startup imports legacy `tasks/<id>.json` only once. It first writes a private `tasks-backup-<timestamp>/` containing sanitized records and a checked filename manifest, then imports at most 100 records per transaction with an atomic cursor and an 8 MiB batch target (a larger sanitized record is imported alone). Original files are retained unchanged; new runs write only SQLite. Repair a malformed or unsafe source and restart to resume; never delete originals merely because import completed. Limits are 8 MiB per legacy input record, 32 MiB per sanitized backup record, 100,000 records and a 2 MiB manifest; invalid JSON/UTF-8, linked files, path/ID mismatches or conflicting identities fail visibly instead of silently skipping data.

Runtime result producers keep their existing separate Git status, diff and process-output limits. Their combined task JSON can exceed 1 MiB; it is persisted without applying the legacy input-file budget to runtime saves. The legacy 8 MiB read limit covers expansion of valid producer results into JSON.

One private masking policy handles property names, nested values and decoded JSON inside task text using the same configured matcher. Credential fields, known token formats, quoted JSON/shell and plaintext password/token assignments and configured read/work token values are masked before task/backup writes and before forwarding a new task prompt. Ordinary non-JSON prose retains its bytes. Recognized complete, embedded or recursively decoded JSON is always reserialized from its masked structure; duplicate decoded object keys are rejected before their lossy parsed result is used, including escaped-equivalent spellings. Runtime passes known credentials from its configuration; the migration CLI also accepts its existing process `MCR_GITEA_TOKEN`/`GITEA_TOKEN_CLAUDE` values without logging them. Configured read/work credentials must have at least eight characters and must not equal part of the redaction marker; unsupported values stop configuration/import visibly without echoing them. Exact matching is longest-first in one pass. Ambiguous free-form credential assignments conservatively mask the complete logical line, including punctuation, whitespace and marker-like suffixes; complete JSON documents are scrubbed structurally. Credential-bearing quoted keys and JSON property names make the entire entry private; collisions between redacted names fail before writing instead of overwriting a field. The policy runs before the observed text redactor so private key context is retained. More than128recursive sanitizer calls fail visibly; a rejected live/completed result is withheld, completion is marked failed and no raw candidate enters task state. Existing producer byte budgets stay unchanged. Identity-bearing values are checked before source/event persistence: if masking would change an identity, the source or write fails with `IDENTITY` and retains prior evidence rather than merging distinct records. Legacy evidence identities are checked before writing sanitized backup files.

Existing SQLite rows are checked once per policy, schema and configured credential set. The policy version is invalidated when JSON rules change. Only a completed check is cached in private bookkeeping; an interrupted check restarts, never trusts a partial pass. This can take tens of seconds for large retained snapshot histories; charts and routine reads never scan that history. Stop the previous writer before the first check or a credential-policy change. Unsafe old rows cause `EVIDENCE_UNSAFE`: startup, a new published backup and restore refuse the data without rewriting immutable history. A backup is a private staged candidate until its full audit succeeds; a rejected candidate is removed. Preserve the original private input and have an operator repair an isolated copy; do not print or upload its raw rows. Existing private originals/backups are not retroactively promised to be credential-free.

The database CLI reads the same runtime configuration (process environment before the observed project's `.env`); use the instance's `MCR_PROJECT_ROOT` and credential environment. Internal JavaScript callers pass the same `secrets` option as the store and await `backupDatabase`; `restoreDatabase` remains synchronous. Backup first compacts one consistent SQLite read snapshot with `VACUUM INTO` in a built-in worker, without an outer transaction or long writer reservation. It then audits that exact private candidate, bypassing the cached row audit, and scans its bytes for configured values and shared credential formats before integrity verification, fsync and atomic publication. Structural row checks additionally cover labelled/decoded credentials. No raw page copy is created; compaction removes deleted residue. The source preflight and startup policy still require an old writer stopped for the first or changed-policy audit. Restore validates both rows and raw bytes of its private input under the same policy before replacing the working database. Neither operation starts a network service or reads QA accounts.

Arbitrary unlabelled secrets cannot be recognized reliably; do not put them in prompts. Existing legacy inputs can contain old raw text and remain private; newly created task backups are sanitized copies, not byte-identical archives. Workbench offers optional QA account references by environment and account name only. Its picker projects existing non-secret metadata; usernames, roles, IDs and secret values never enter the generated reference section, and it never calls Reveal. Missing account metadata leaves task submission usable. Do not paste passwords or tokens into tasks; masking remains a second line of defence. The QA account file/reveal feature never participates in task storage.

At startup an old file store is copied first into a private timestamped `legacy-backup-<timestamp>/` folder inside the data directory. Originals are never deleted. The import retains revision numbers, event identities, source state, summaries and rotation counters, commits at most 100 records per chunk, and resumes at its recorded cursor after interruption. Completed imports do not run again. Legacy JSONL is framed before masking: each valid record is scrubbed structurally, and each malformed line is masked independently without consuming a neighbour. Valid records are canonically reserialized; CRLF framing and a missing final newline are preserved. Malformed event lines retain the previous skip behavior; malformed JSON documents abort migration with the originals and committed progress intact.

Operate on the installed instance's data directory (file names use letters, digits, underscores, dots or hyphens and end in `.db`; all are relative to that directory):

```sh
node mcr/server/db-tool.mjs migrate /path/to/data
node mcr/server/db-tool.mjs check /path/to/data
node mcr/server/db-tool.mjs backup /path/to/data backup.db
node mcr/server/db-tool.mjs check /path/to/data backup.db
node mcr/server/db-tool.mjs restore /path/to/data backup.db
```

SQLite-only backup and restore refuse any pending completion, including a memory-only result after journal failure. In-process calls observe the runner directly and still allow ordinary running-task completion during a consistent backup. A separate process cannot inspect that memory, so its operations conservatively refuse while another live writer has a running task row, even with forced restore; finish/recover or stop that task first. Collector-only online backup remains available. A memory-only result requires in-place storage repair and retrying Start before shutdown; if shutdown was already deferred, repeat the normal shutdown signal after repair to retry persistence. Restart only after successful shutdown.

Backup uses `VACUUM INTO` on a worker’s read connection, including the committed WAL content visible to that consistent copy. Validation audits the resulting candidate before it is published; it does not claim the earlier source audit holds a transaction across VACUUM. Stop MCR before restore. Restore validates integrity, foreign keys and complete task/prompt pairs, accepts supported schemas 1, 2 or 3, stages a private file and atomically replaces the database. A schema-1 backup upgrades on restart. Active writer leases cause refusal; only an explicit final `--force-running-writer` overrides that check. Restart every old process after a forced restore; its store rejects subsequent writes to the replaced database. A crashed process leaves a lease that is ignored when its PID no longer exists. A crash during restore can leave `maintenance.lock`; after confirming all MCR/restore processes have stopped, remove that lock and rerun restore. Keep a database backup before restoring an older state.

WAL uses a 16 MiB `journal_size_limit` and a best-effort truncate checkpoint after startup imports. This bounds retained idle journal space, not the size of an active transaction or a journal held by a reader. A busy reader may delay truncation; no journal file is deleted manually and no hard disk-cap guarantee is made.

The DB, `-wal`, `-shm` and backups stay under the existing private data directory (0600 files, 0700 new directories), outside HTTP delivery and Git. The default `mcr/var/` is ignored and excluded from Docker contexts; custom `MCR_DATA_DIR` must also be outside tracked and served paths. The existing Docker service has a read-only root and the writable `mcr_data:/data` volume; no image/Compose change is required. Routine collection masks credential fields, known tokens and credential assignments before persistence. The guarded local QA password route stays separate (#546); no real account file is read by storage tests.

## Access from the LAN

Native `MCR_BIND=0.0.0.0` (or a specific LAN address), or Docker `MCR_PUBLISH_BIND=0.0.0.0`, enables access from a trusted LAN. Both default to loopback when empty or absent. `MCR_HOSTS` must explicitly list the names/IP literals used by clients, without schemes, paths or ports; the server requires its exact port in the Host header. Empty hosts with an exposed native listener, Docker publication or proxy edge abort startup. Include `mcr` in that list when using the Docker `/mcr/` proxy. Restart MCR after changing these settings.

Local Docker keeps its internal wildcard listener and fixed `nginx`/`mcr` proxy aliases when external binds are all loopback and no list is supplied. These local defaults never authorize a LAN address. Only on a trusted network:

- There is no login. Everyone who reaches the port sees the whole state: issue and PR titles, branches, log metadata (sender, recipient, model, issue, token counts), local Git state. Prompt and answer texts are never collected.
- Source collection is read-only. `POST /api/refresh` triggers a read cycle (same origin and `X-MCR-Request: 1` required, at most every 5 s). The workbench is off by default (`MCR_WORKBENCH` empty or unset); when switched on with `MCR_WORKBENCH=1`, explicit task actions can start/cancel agents and create a pull request (see [Workbench](#workbench)). Browsing a view alone performs none of those actions. Keep access restricted to trusted local operators; Host/Origin checks do not provide user authentication.
- Tokens are never delivered: `MCR_GITEA_TOKEN` and `GITEA_TOKEN_CLAUDE` stay in the server process (the latter only in the Authorization header of a workbench pull request), the other working and reviewer tokens are never read.
- The DNS-rebinding guard allows loopback names and explicitly listed names/IPs with the server port; any other Host gets 421. Interface discovery never extends the allowlist.
- Non-production QA-account Show/Copy remains available on explicitly configured trusted LAN hosts (#680). Unknown Host still returns 421; reveal requires explicit POST with exact Origin/header. The four account groups are Local, Local Docker, Dev and Stage. See [qa-accounts.md](qa-accounts.md).
- Traffic is plain HTTP. Do not forward the port to the internet; for access from outside use a VPN or an SSH tunnel (`ssh -L 10290:127.0.0.1:10290 host`) and keep the default binding.

## Workbench

The workbench is off by default: with `MCR_WORKBENCH` unset or empty, the workbench is not created and every workbench route (`/api/tasks`, `/api/tasks/*`, `/api/workbench/rules`) answers `404`. Set `MCR_WORKBENCH=1` to switch it on; any other value aborts startup as a configuration error.

When switched on, the workbench can create a Git worktree, start an agent process, cancel a running task, commit changes, push a branch and open a pull request (when the required Git push access and `GITEA_TOKEN_CLAUDE` are configured).

There is no sign-in and no role separation: anyone who can send requests to the service can invoke every enabled workbench action. The `MCR_HOSTS` allow-list and the exact `Origin` / `X-MCR-Request` check protect against a browser on another site, not against another client on the network. The bind and publish settings (`MCR_BIND`, `MCR_PUBLISH_BIND`) decide who can reach the service at all, so enable `MCR_WORKBENCH=1` only on a trusted machine with a binding you control.

Numbers, dates and times are formatted with `de-DE` (European conventions) while the interface text is English.

## Structure

```text
mcr/
  server/                       service: collection, snapshot, read API (server/README.md)
  frontend/
    index.html                  navigation, header with data status, page frame (the only HTML entry point)
    blocks/                     twelve views and two dialog areas; Overview is the start page
    scripts/app.js              block loader, hash routing, connection of the views to the data store
    scripts/data-store.js       shared UI data store (10 s, visible only, ETag, backoff, timeout 8 s/25 s)
    scripts/cockpit.js          view switching, shared detail dialog
    scripts/views/              one module per live view (dashboard, overview, signal stream, activity, …)
    scripts/lib/                shared building blocks: DOM, formats, record tables, state tags, charts, Markdown
    scripts/views/workbench.js  live task form, prompt revisions and instance-local task history
    scripts/workflows.js        legacy simulated workflows, not a source of project evidence
    styles/                     design system (styles/README.md)
  design-system/                Principles → Basics → Components
  tools/check-design.mjs        structure check without a browser, with tests
  DATA-CATALOG.md               metric → source → rule → view → evidence
  DESIGN.md                     content blocks and components
```

## Operational entry and bounded queries (#640)

Overview is the start route; `#dashboard` stays available. Overview polls `GET /api/summary` instead of the full snapshot. Other views keep their existing snapshot contract. Inactive data stores stop polling. The summary uses fixed positive fields, at most five attention excerpts and three informational retention notices; totals and named missing-source reasons remain visible. The wordmark and navigation styling stay unchanged.

`GET /api/lists/issues`, `/api/lists/pulls` and `/api/lists/signals` search the **current snapshot membership**, never the historical upsert-only `source_records` table. The existing SQLite connection holds a disposable TEMP projection: indexed fields, bounded DTOs, at most100 rows per yielding build/prune chunk, and an atomic generation switch. The persistent schema, retention and backup contracts do not change. A failed build retains the previous coherent generation with its revision and named cause; `outdated` and `latest_revision` distinguish it from the latest snapshot. No credential file or prompt body enters this read model.

- Common parameters: literal title search `q` (at most120code points), `page` (positive, at most1000000), `size` (20default, max100), `sort=updated|title|number` (`number` only for work lists), `direction=asc|desc`. `#number` also matches a work item exactly. Display excerpts do not shorten the indexed title used by search.
- Work filters: repeat `state=open|closed|merged` for OR selection; combine with search and sort.
- Signal filters: `category=all|conversation|review|ci|issue`, `actor=all|human|claude|codex|ollama|gitea|other`, `source=all|gitea|ailog`.
- Unknown, invalid or repeated singleton parameters return400 with one fixed message. SQL values are bound and sort columns/direction are fixed allowlists. Filters and counts precede ordering/pagination; the final page is clamped and identity is the stable tie-breaker.
- `matching` and `total` count collected valid records, not an invented complete Gitea total. `quality` names stale/unavailable sources, failed/partial pagination, invalid/duplicate identities and the log snapshot window. A complete empty source and an unavailable source are separate states. `available` means the projection exists, not that all sources are complete.
- `GET /api/details/pulls/<number>` fetches one current PR using positive nested fields. Reviews/contexts are capped at50 and issue references at100 with explicit `detail_truncated`; source completeness remains separate. A missing current member returns404 rather than a historical cache ghost.

Shared lists keep controls, filters, page and open sections mounted. Search debounces250ms, requests time out after8s, late responses cannot replace a newer query, and refreshed results wait for **Update list** rather than shifting the visible records. The declared budgets and closure/provenance clarifications are recorded in #439/22257 and22276. Delegate operator-journey UI acceptance before merge follows #767; structural or unit checks do not replace it.

### Planning and evidence lists (#641)

Releases & roadmap (route `releases`), Evidence and Backlog use the same query controller and disposable SQLite projection. Additional list endpoints are `/api/lists/sprints`, `/api/lists/releases`, `/api/lists/milestones` and `/api/lists/runs`. These also page at20/max100; workflow runs no longer have a separate thirty-row display cap. Issue queries accept exact `milestone` and `label` names, combined with state/search before counts and pagination. Full filter metadata stays in the private TEMP projection; displayed previews remain bounded. Release and milestone lists default to descending semantic version order before pagination. Unversioned records follow versioned ones.

Paginated lists remember the page and selected number of items (10, 20, 40, 60, 80 or 100; default 20) for each list in this browser. Searches and changed filters start on page one. Backlog opens from the bounded issue and milestone lists and the repository summary. Opening a record’s Details loads the full collected evidence for that revision on demand. New revisions keep the existing “Update list” interaction.

The milestone list (`sprints` kind, K-05) shows one entry per Gitea milestone with progress, conflicts and incomplete-source semantics. Releases join plan, publication, tag, milestone and changelog evidence independently. Missing publication pages mean unknown, never unpublished. The shared `planning-records.js` join supplies both the query projection and lazy details. Details identify their current collected snapshot revision, separately from the buffered list revision; PR evidence uses the existing current-head detail dialog. No new persistence schema, retention, source collection or backup operation is introduced.

Reported local checks remain description evidence. Explicit failed outcomes and nonzero failures/errors outrank nearby passed/skipped words; zero failures/errors do not imply a failure. Conflicting rerun reports retain the failed observation with an explicit ambiguity marker. This parser never changes Gitea CI or review evidence. Tests: `planning-lists`, `list-query`, `list-read-model`, `project-metrics` and `query-list-controller`.

## Diagnosis, learning and instance task history (#642)

Machine, Learning and Guardrails use `/api/lists/usage`, `/api/lists/retros`, `/api/lists/lessons`, `/api/lists/decisions` and `/api/lists/effort` on the same disposable current-snapshot SQLite projection. Counts/search/filter/sort precede20/max100 paging. Source state and genuine anomalies remain visible; longer usage, calculations, counters and historical comparisons open on demand. The former300-line/two-hour comparisons are labelled historical, never current PR limits. Activity keeps the clock icon and its separate recent/recorded archive pagination.

Tasks & revisions uses `GET /api/tasks?page=1&size=20&q=...&state=failed&agent=codex`. It queries the canonical private task tables, with literal title/exact task-ID/issue search, repeated state filters, agent selection, count and bounded pages. `updated` orders by the stored creation timestamp and is labelled Created time; no update timestamp is invented. SQLite extracts metadata from the existing payload; title search still involves that payload, so this is not a new persistent metadata index. The response omits prompt/output/diff values and preserves task identities, end times and line counts. Unparameterized `/api/tasks` retains its legacy shape for existing callers; the views use paged metadata and explicitly selected details.

Selecting a task opens the existing result/revision workflow and brings it into view. Saved prompt and output are disclosures. A revision prefills a new draft; earlier prompts remain immutable, and no predecessor relation is inferred. Runner permissions, actual limits and current anomalies come before historical task comparisons. Rules failure leaves task selection usable. Inactive/hidden views stop their list polling.

`GET /api/details/retros/<issue>` reads only a retrospective present in the collected inventory. It resolves the fixed numeric project filename, refuses redirected or non-regular files, reads at most128KiB, excludes an incomplete trailing line and applies the existing configured credential policy in memory before the observed path redactor. A masking refusal returns a fixed422 response without text. The Markdown renderer treats HTML as text. Missing/unreadable/withheld/truncated content remains explicit. Bodies are never added to snapshots or SQLite; collection keeps its existing500-file limit and reports truncation. The shared modal lives outside both routed areas so Learning and cockpit details remain accessible. No schema, retention, backup, QA-account or LAN-policy change is introduced.

Core evidence: `task-page`, `diagnostic-lists`, `retro-detail`, `workbench-view`, `workbench-rules`, `query-list-controller`, `machine-history-view` tests. The isolated synthetic journey seeds75tasks and45retrospectives/lessons without starting agents or reading actual accounts:

```sh
MCR_PLAYWRIGHT_PACKAGE=/path/to/@playwright/test/package.json node mcr/tools/diagnostic-browser.mjs
```

## Checks

```sh
node mcr/tools/test.mjs
# Optional focused selection (same isolated configuration):
node mcr/tools/test.mjs mcr/server/test/sqlite.test.mjs
node mcr/tools/check-design.mjs
# Synthetic entry journey (uses the pinned Playwright package; no real accounts):
MCR_PLAYWRIGHT_PACKAGE=/path/to/@playwright/test/package.json node mcr/tools/entry-browser.mjs
MCR_PLAYWRIGHT_PACKAGE=/path/to/@playwright/test/package.json node mcr/tools/planning-browser.mjs
MCR_PLAYWRIGHT_PACKAGE=/path/to/@playwright/test/package.json node mcr/tools/diagnostic-browser.mjs
MCR_PLAYWRIGHT_PACKAGE=/path/to/@playwright/test/package.json node mcr/tools/operator-browser.mjs
# Optional real nginx proxy regression (own synthetic data/container, free ports):
node mcr/tools/dev-proxy-test.mjs
# Optional second-host proof additionally sets MCR_PROXY_TEST_LAN=1,
# MCR_PROXY_TEST_HOST=<explicit LAN IPv4> and MCR_PROXY_TEST_SSH=<user@host>.
node --test mcr/tools/check-design.test.mjs
for f in mcr/frontend/scripts/*.js; do node --check "$f"; done
```

The standard entry creates a private temporary project, HOME and temp directory, and passes only PATH and fixed locale settings to the Node fixture process. It never inherits operator/MCR credentials, `.env`, account paths, Git configuration or Node preload settings. Explicit configuration tests still construct their own synthetic environments. Runtime configuration and backup/writer guards are unchanged. Direct `node --test` remains available for custom harnesses that supply their own hermetic environment.

The structure check does not replace looking at the rendered views: both themes, all routes, dialogs, reload, 390, 900 and 1440 px.

## Appearance

Light and dark apply to all twelve views and every dialog. The toggle stays reachable in the shared header even on narrow screens; without a stored choice, the system setting applies. Views open via hash routes. The separation of the styles is described in [frontend/styles/README.md](frontend/styles/README.md).

## Origin

Click dummy taken over from an earlier prototype (issue #7); data collection from issue #12.

## Token sources, estimated cost and issues (#948)

Besides `ai-log`, MCR reads usage at its source, read-only: Codex session files (`MCR_CODEX_SESSIONS_HOST`), Claude Code subagent transcripts of this project (`MCR_CLAUDE_PROJECT_HOST`) and, opt-in, those of its worktree sessions (`MCR_CLAUDE_WORKTREES_HOST`, empty by default). Only counts, model, day and the worktree name are stored, never message text or the raw working directory. If no Codex session file was imported (mount missing or empty), the Codex numbers of the `ai-log` stay in every view; once session files exist they replace them, so a run is not counted twice. A subagent answer in the `ai-log` that gets its `tokens:` block later is picked up on the next pass and the transcript is no longer counted.

Dashboard and Tokens keep the API key `ollama` for the combined Local AI family. Each archived cost day adds `local_sources.gpu` for recorded Local GPU runner tokens (the GPU development role and matching journal parties) and `local_sources.ollama` for tokens identified by the legacy Ollama journal’s `ai-crew` role and sender. An Ollama sender without such evidence stays unspecified. Other local tokens have unspecified provenance. These are parts of the existing token total. A model name alone does not identify a runner. Older snapshots still show the family total.

**Worktree transcripts (opt-in).** Claude Code stores sessions per directory under `~/.claude/projects`. Set `MCR_CLAUDE_WORKTREES_HOST=~/.claude/projects` in the ignored `.env` to count subagent usage from sessions that ran in `.cache/worktrees/<issue>`. The whole folder is mounted read-only (a bind mount cannot take a glob), but MCR opens only subfolders named after this checkout's worktrees (`<checkout path with non-alphanumerics as ->--cache-worktrees-*`) and reads usage fields only. The folder holds transcripts of all your projects, which is why it is off by default. After changing `.env`, restart the `basic_mcr` service.

**Cost is an ESTIMATE**, never a bill. `mcr/server/price-table.json` holds USD list prices per million input, output, cache-write and cache-read tokens per model, with version, check date and source. A model without verified prices shows "no price" (unknown, not zero); a day mixing priced and unpriced models is shown as a lower bound ("≥"). Ollama and CrewAI run locally and cost $0; their tokens and active minutes are shown. Cache writes use the 5-minute rate because the TTL is not in the usage data. Update the table in one commit, with the source and date.

Subagent replies addressed to Codex count towards Codex usage; an explicitly local model retains its local attribution. An existing archive can reconcile its stored actor and daily rollups through the documented backup-first `history-tool.mjs rescan` command, including rows whose journal files have rotated. Repeating the operation preserves counts.

**Top issues** (last 7 days) are mapped from the leading number of the worktree name (`948`, `948b`) and from the `issue` header of `ai-log` entries; usage without an issue is shown as one unassigned sum.
