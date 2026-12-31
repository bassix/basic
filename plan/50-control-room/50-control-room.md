# 50 · Control room (MCR)

This file states the boundary and security essentials of the Main Control Room under `mcr/`; `mcr/README.md` is the source for architecture, configuration, update budget and API, and `mcr/DATA-CATALOG.md` for every metric, its source, rule and view.

The MCR is an internal tool outside the product's release flow, not part of the product and not part of a build-out (`mcr/AGENTS.md`). It shows the development state of `basic` from connected sources and updates itself; every number names its source, measurement time and rule, and whatever is not measured is "unknown" with the cause.

## Fixed decisions

- **E-50-1** One Node.js 24 process using the standard library only serves UI, `/api/` and collection (`node mcr/server/main.mjs`); the original HTML, CSS and JavaScript dashboard stays in `mcr/frontend/` (#495). There is no independent Angular application, MCR image or Compose lifecycle; `make down` stops the Docker stack including MCR.
- **E-50-2** The observed project is the repository root (`MCR_PROJECT_ROOT` overrides it), mounted read-only in containers. The collector writes only to its data directory; a missing or reinitialized checkout must not prevent startup, affected sources report unavailable or unknown with a safe cause and keep their last data and age.
- **E-50-3** Configuration comes from the environment before the root `.env` (read as data, never executed); the variables are listed in `mcr/README.md`. `GITEA_TOKEN`, `GITEA_TOKEN_CODEX` and `GITEA_TOKEN_OLLAMA` are never read; `GITEA_TOKEN_CLAUDE` only by the workbench for a task's pull request, never enumerable; a token never appears in process arguments. Without `MCR_APPROVERS` and `MCR_PRODUCT_OWNER` the H2 and H3 evaluations are "unknown".
- **E-50-4** Storage is one private SQLite database `MCR_DATA_DIR/mcr.db` (`node:sqlite`, #439/#639) with numbered transactional schema steps, immutable revisions and bounded retention; no credentials, prompts or comment texts are stored; the database, companions and backups stay private, ignored and outside HTTP delivery.
- **E-50-5** Sources have fixed IDs (`git`, `ailog`, `stats`, `plan`, `retro`, `gitea`, `mcr`); the browser never passes paths, URLs or commands. Source status is `fresh|stale|partial|unavailable|unknown`; data age is now minus `last_success_at`, and a new render time makes nothing fresh. The API health and data freshness are separate quantities.
- **E-50-6** The observation API includes `GET /api/health`, `GET /api/snapshot` (ETag), `GET /api/events` and `POST /api/refresh`; the latter requires exactly its own origin and the header `X-MCR-Request: 1`, and only host `127.0.0.1:<port>` or `localhost:<port>` (plus the LAN names with `MCR_BIND` and `MCR_HOSTS`) is served, otherwise 421. Responses carry `nosniff`, `no-store`, a `default-src 'self'` CSP and `Referrer-Policy: no-referrer`, and no CORS headers.

## Security boundaries

- The service binds to `127.0.0.1` by default; `MCR_BIND` opens the service to a trusted LAN. The collector reaches Gitea only via the configured base address and `MCR_GITEA_TOKEN`; without it Gitea is `unavailable` and no other token is tried.
- No secrets, absolute host paths or unrequested content fields reach API, browser, storage or logs.
- Foreign texts (titles, log headers) are bound as text only; links go only to the Gitea base address with `https:`.
- Reading starts no agents, wrappers, tests, reviews, merges, tags or LLM calls and changes no project file; allowed are fixed read-only `git` commands (with `GIT_OPTIONAL_LOCKS=0`) and `bin/ai-log-stats.sh --no-gitea` with a token-free environment, `TMPDIR=mcr/var/tmp`, a time limit and bounded output. For workbench actions and configuration see [MCR conventions](../../mcr/AGENTS.md#place-in-the-repository).

| Who | How | Countermeasure |
| --- | --- | --- |
| foreign website in the browser | refresh abuse, DNS rebinding | host check (421), exact origin and own header, merged refreshes |
| author of an issue, PR or log | script, event handler, `javascript:` link, extra fields | text binding, URL allowlist, allowlist DTOs |
| manipulated project file | traversal, symlink escape, oversized or many files | real path boundaries, `O_NOFOLLOW`, count and size limits |
| the collector | writing into the project, Git side effects | fixed commands, `GIT_OPTIONAL_LOCKS=0`, `TMPDIR` under `mcr/var/tmp` |
| misconfiguration | working or reviewer token reaches the collector | only `MCR_GITEA_TOKEN`, stored non-enumerably |

## Acceptance

- **AK-50-03** `mcr/DATA-CATALOG.md` assigns every metric to a source, rule, view and evidence and classifies all views and dialogs.
- **AK-50-06** The dashboard and API are served by one Node process natively and through the Docker stack routes.
- **AK-50-07** With the observed checkout temporarily missing or reinitializing, the MCR starts and its API stays healthy; affected sources show unavailable or unknown and keep their last data and age while unrelated collection continues.
- **AK-50-08** The environment overview uses configured links only, marks missing configuration and unverified endpoints explicitly, invents no URL and introduces no public exposure; an API outage preserves loaded data and age and recovers.
