# MCR service: collection and read API

One process (`node mcr/server/main.mjs`) serves the UI from `mcr/frontend/` and the read API on `127.0.0.1` (or `MCR_BIND`), and collects the sources for as long as it runs. The binding specifications are `plan/50-control-room/50-control-room.md` (architecture, data contract, time budget, security boundaries), `mcr/DATA-CATALOG.md`.

## Modules

| File | Purpose |
| --- | --- |
| `main.mjs` | Start: configuration, storage, adapters, collection, HTTP; SIGINT/SIGTERM/SIGHUP: no new readers, abort running ones and wait up to 3 s, then wait up to 2 s for all process groups from `run-fixed` and end leftovers with SIGKILL (also on the `exit` event); then the server closes |
| `config.mjs` | Environment before `.env`; only allowed keys; `MCR_GITEA_TOKEN` not enumerable; `GITEA_TOKEN_CLAUDE` only for the workbench pull request, not enumerable; never the other `GITEA_TOKEN*` |
| `collector.mjs` | fixed cycle interval, time limits, backoff, shared cycle, manual refresh no sooner than 5 s after the last cycle regardless of trigger, status evaluation every second independent of the running cycle (a change to `stale` appears immediately, even with a hanging reader), background sources |
| `log-directory.mjs` | the only place that lists `ai-log/` and finds a log by name, in the day folders `YYYY/MM/DD` and at the top (day folder first, a name in both counts once; a symbolic link is neither an entry nor followed); each folder is cached by its `stat` stamp, so a new log lists only the folder of its day; shared by `ailog`, `ailog-message`, `log-history-import` and `token-sources` |
| `source-state.mjs` | State per source: `fresh`, `stale` (from two of the source's intervals plus its time limit, or two failures), `partial`, `unavailable`, `unknown` |
| `snapshot.mjs` | Content without timestamps (revision) and the `freshness` block |
| `jail.mjs` | the only write path into `mcr/var` for storage, Git copy and statistics: root real and with an unchanged real path, no component a link, new files exclusive with `O_NOFOLLOW`; SQLite paths and companion files are checked before native access; a test proves that `git.mjs`, `stats.mjs` and `store.mjs` do not write files directly |
| `store.mjs` | `MCR_DATA_DIR/mcr.db`: immutable snapshots/current pointer, events, seen state, sources, retention and summary history; `database.mjs` owns transactional schema steps and WAL settings, `store-migration.mjs` imports legacy evidence, `task-store.mjs` owns tasks/immutable prompt revisions and their sanitized resumable backup/import, `db-tool.mjs` checks/backs up/restores (main README); `tmp/` remains the subprocess work directory; follows no symbolic link (storage, subdirectories and files must be real, otherwise start aborts with `SYMLINK` or a write error) |
| `http.mjs` | Host and Origin check (loopback names plus explicit `MCR_HOSTS` for a non-loopback listener), security headers, static files only under `mcr/frontend/`; dispatches the log and task routes, bounded JSON bodies |
| `network.mjs` | pure literal loopback/Host formatting helpers; no interface discovery |
| `routes/tasks.mjs` | the task routes of the workbench: body validation, start, list, detail, cancel |
| `routes/log.mjs` | the log routes: pages with filters, one message by event ID with redaction (a reader without a redaction is refused) |
| `redact.mjs` | before delivery: project root as `<project>`, home as `~`, other host paths and file URLs shortened to their last segment; private key blocks, Authorization headers and known token formats redacted; no content filter (internal tool) |
| `workbench/` | the agent workbench: `agents.mjs` (fixed argument lists, environment allowlist, permissions), `process.mjs` (one run as its own process group, prompt on stdin, time and output limit, cancel), `worktree.mjs` (worktree and branch per task), `tasks.mjs` (runner: open issue required, one task at a time, shared SQLite task storage through the jailed store, restart recovery); `pull.mjs` (commit, push, pull request with the work token, which only this module reads), `index.mjs` (wiring: issue check with `MCR_GITEA_TOKEN`); the agents log through their own hooks |
| `metrics/` | pure metric functions with identifiers from the catalog: `usage.mjs` (log usage, one token rule, agent time, issue via PR), `gitea.mjs` (normalization, effective review, check status, PR file sizes), `project.mjs` (sprints, progress, lead times, decisions, blockers), `guideline.mjs` (work package against the guideline of version 3, PR of an issue), `series.mjs` (daily series of the dashboard) |
| `adapters/` | one reader per source; `ailog.mjs` reads only headers, `ailog-message.mjs` one message body on request; `run-fixed.mjs` allows only `git` and `bash bin/ai-log-stats.sh`, starts them as their own process group and ends the whole group on time limit, abort, oversized output or exit (SIGTERM, SIGKILL after 1 s) |

## Sources

| ID | Reader | Limit |
| --- | --- | --- |
| `git` | `adapters/git.mjs`: HEAD, branch, changed and unversioned files, local `main` | fixed commands, 15 s; Git never reads the project's configuration or attribute files, but a private Git directory under `mcr/var/tmp` (copies of HEAD, references, index, `info/exclude`; objects via `alternates`), walked and copied asynchronously in a loop that enforces 20,000 entries, 64 MiB and the time limit per entry and per data block (symbolic links are skipped but count), written only through `jail.mjs` (check of every path component immediately before access, `O_NOFOLLOW`), removed on every error, and leftovers of an aborted run deleted at start; no object fetch; unversioned according to the repository's ignore rules, without the personal global ignore file |
| `ailog` | `adapters/ailog.mjs`: header line and first YAML block | 8 KiB per file, 5000 files; bounded batches of 16 I/O operations, deterministic aggregation; ID from the complete header, including JSON string-array metadata (at most 128 items) |
| `plan` | `adapters/plan.mjs`: sprints, releases, AK per backlog document | `plan/**/*.md` and the fixed file `CHANGELOG.md`, 256 KiB each |
| `retro` | `adapters/retro.mjs`: retrospectives and lessons learned | only `docs/retro/*.md` and `plan/01-lessons.md` |
| `stats` | `adapters/stats.mjs`: `bin/ai-log-stats.sh --no-gitea` | only if present; outside the cycle budget; every 300 s; 120 s; token-free environment; `TMPDIR=mcr/var/tmp` as a real path, checked right before the start. The shared day reader stores parsed fields in `TMPDIR/.cache/ai-log-stats/` |
| `gitea` | `adapters/gitea.mjs`: issues, PRs, reviews, commit status of open PR heads, Actions runs, milestones, releases, tags, branches `main` and `develop`, comments of decision and release issues, plus recent or sprint-labeled issues missing their estimate with at most 100 comments (flags and numeric declarations only, never texts) | dedicated read token `MCR_GITEA_TOKEN` only, GET only, no redirects; per cycle ≤ 16 requests, 4 concurrent, 4 s each, 16 s in total; 50 requested per list; server caps detected through Link/total headers, two rotating continuation slots, up to 100 pages / 5000 records per list and 16 MiB cached list bodies in total; fresh first-page records override cached duplicates; known IDs survive shifting page boundaries and are removed only after a complete resweep; responses ≤ 2 MiB; open-head status refreshes after 30 s and open-PR reviews after 60 s even without updated_at changes; other details follow changes; incomplete detail lists cannot establish complete reviews or sizes; pending list/comment pages and details remain explicit (`partial`); 429 honours `Retry-After` (≤ 300 s) |

## API

| Method and path | Response |
| --- | --- |
| `GET /api/health` | uptime, cycle, `source_fetches`, last cycle duration, revision (health, not data freshness) |
| `GET /api/snapshot` | `{ revision, freshness, snapshot }`; ETag `"r<revision>-c<cycle>"`, `304` when the state is unchanged |
| `GET /api/events?after=<id>&limit=<1–200>` | events with a stable ID after `after` |
| `GET /api/log?page=<n>&agent=<all\|human\|claude\|codex\|ollama>&issue=<all\|none\|n>` | the log page by page, newest first, 20 by default, up to 100 per page; invalid filters fall back to all, the page is clamped (R-51-17) |
| `GET /api/log/<event-id>` | one message: event fields and the Markdown text, at most 256 KiB, host paths, key blocks and known token formats redacted; the file comes from the listed event, never from the request (R-51-17) |
| `GET /api/tasks` | the workbench tasks, newest first, without prompts; output redacted (R-54-07) |
| `GET /api/tasks/<id>` | one task with its prompt, state, exit code, output tail and changed files |
| `POST /api/tasks` | only with the exact Origin, `X-MCR-Request: 1` and a JSON body of at most 32 KiB (`issue`, `title`, `prompt`, `agent`); `201` with the started task, `400` invalid, `409` a task already runs, `422` the issue is not open, `503` Gitea unavailable (R-54-01, R-54-02) |
| `POST /api/tasks/<id>/cancel` | same Origin rules; `202` and the run ends (R-54-06) |
| `POST /api/tasks/<id>/pull` | same Origin rules; the one pull request of a finished task with changes: commit, push over SSH, PR to `develop` with `GITEA_TOKEN_CLAUDE`; `201`, `409` running or done, `422` no changes, `502` Git or Gitea refused, `503` no work token (R-54-12) |
| `POST /api/refresh` | only with the exact Origin and `X-MCR-Request: 1`; `202` with `accepted`, merged, no sooner than 5 s after the last one |

Every response carries `nosniff`, `no-store`, `Referrer-Policy: no-referrer` and a Content-Security-Policy `default-src 'self'`; a foreign Host yields 421. Allowed values are loopback names with the server port and, for non-loopback listeners, exact names/IPs from `MCR_HOSTS`. No interface address is accepted implicitly, and there is no CORS grant.

## Listening, hosts and private QA data (#644, #546 A)

`MCR_BIND` controls the native listener; `MCR_PUBLISH_BIND` controls the Docker host publication and is passed to Node. Both default to `127.0.0.1` when empty or absent. The container's internal wildcard bind is not the host publication. A LAN-exposed listener/publication or configured Caddy/nginx/proxy edge requires a nonempty explicit `MCR_HOSTS` list of names/IP literals without ports, URLs, zones or wildcards; otherwise startup fails. Host values still need the exact runtime port. Local Docker defaults its fixed proxy aliases only while all external binds are loopback. LAN operators explicitly include `mcr` when retaining the `/mcr/` proxy.

An installation can open the control room to a network it trusts (#680). Everybody who reaches it there may use these non-production accounts without authentication. QA routes use the same explicit Host allowlist as other MCR routes; unknown Host returns 421. Reveal still needs exact Origin and `X-MCR-Request: 1`, accepts no request body and cannot be performed with GET. Merely opening metadata never reveals a password. Native/Docker/edge LAN exposure no longer disables QA accounts. Listening still defaults to loopback and LAN hosts must be explicitly configured. Private file validation, production rejection, no-store headers and UI secret clearing remain unchanged. Host/Origin checks do not authenticate people or processes on the accepted trusted network. Synthetic regressions cover configured LAN hosts, foreign Hosts/Origins, all four account environments and explicit reveal.

## Tests

```sh
node --test mcr/server/test/*.test.mjs
```
