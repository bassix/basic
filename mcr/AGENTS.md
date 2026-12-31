# MCR: Conventions for work under `mcr/`

Applies in addition to `../AGENTS.md` and `../plan/00-way-of-working.md`; in case of conflict, the plan wins. Before making changes, read [HANDOFF.md](HANDOFF.md) and, for design work, the three documents under `design-system/`. This file also replaces the four `mcr-*` skills of an earlier prototype.

## Place in the repository

- The MCR is an internal development tool, not product runtime or part of a build-out. Product runtime does not depend on MCR, and MCR does not import the product PHP backend or Angular app. Local Docker can host MCR through the existing stack; the same server also runs as native Node. The pinned Playwright package/image may be reused only by isolated synthetic browser tests, never by product runtime.
- Changes under `mcr/` go through issue, branch and PR with review by `codex-bot` and squash, like code.
- For active-session task observation and resumption, follow decision #543; it does not grant merge permission or promise off-session work.
- Roles are separated, not agents (decision by the human, #9; `plan/00-way-of-working.md`, roles): Codex works on the MCR as a developer, in its own session on its own branch, and commits its work itself. The review role (`codex-bot`, `bin/ai-codex.sh review-pr`) stays read-only and never writes. See [Roles](../plan/00-way-of-working.md#roles) for independence.
- No new dependency outside `docs/versions.md` (H3). The service and non-browser checks run with Node.js built-ins; isolated synthetic browser tests may reuse the pinned Playwright package/image listed there. No Python, CDN or external fonts.
- Observation is read-only, and the workbench is off by default (`MCR_WORKBENCH` empty or unset answers 404 on every workbench route without creating the workbench). When switched on with `MCR_WORKBENCH=1`, `POST /api/tasks` can start an agent in a writable worktree after an open issue check using `GITEA_URL` and `MCR_GITEA_TOKEN`, while a separate explicit pull request action for a finished task with changes can commit, push to `origin` and open a PR to `develop` only with the additional `GITEA_TOKEN_CLAUDE` configuration and Git push access.

Package #643 masking-policy replacement additionally requires the independent Claude security review alongside fresh Codex, both on the exact head, under stakeholder decision #643/21592 (rounds follow [Definition of done](../plan/00-way-of-working.md#definition-of-done), disclosed #715 provider-limit fallback).

MCR review exception (stakeholder #439/20613): use a fresh independent Codex process, no shared context, read-only clean exact-head checkout and only the diff, issue, MCR README and security checklist as supplied inputs. Apply [the review prompt](../.agents/codex/review-pr.md) for blockers. The PO stamps exact-head approval and merges with green CI/no conflict; the delegate activates. Gitea hand-offs use the prescribed first-line markers (#499/20672); developers never mutate the shared main checkout/stack or real accounts.

## Preserve, do not simplify away

- Merging means preserving functions. Light and dark stay available in every view and every dialog.
- Exactly one HTML entry point `frontend/index.html`; views via hash routes and content blocks, no further `*.html` entry points, no redirects either.
- One style world: tokens, both themes, element basics, layout, components and domain patterns kept separate. Define the design first (Principles → Basics → Components → patterns), then implement.
- When restructuring, keep checking existing flows: prompt revisions, agent selection, evidence, dialogs, workflow checks and approval. No weaker checks and no mere notes as a substitute.

## Truthfulness

- Sources in `basic` are `plan/` (steps, R and AK identifiers; AK = acceptance criterion), `ai-log/`, `docs/retro/`, the Gitea API and the outputs of `make check` and `bin/ai-log-stats.sh` (`DATA-CATALOG.md`, `server/README.md`). Read the state from this evidence, never from old numbers of a summary.
- Terms of the earlier prototype in the mock (CrewAI, `crew-dev`, RAC, phase catalog, project briefs `PROMPT_*.md`) are synthetic and are replaced by the terms of `basic` when the views are populated, not claimed as present.
- Keep apart: plan requirement and implementation; step of the release ladder and progress of a work package; review round and agent attempt; check result (`make check`, CI), review (`codex-bot`) and approval by the human (H2); historical sample and current state; simulated call and connected adapter.
- Derived data names its source and state, is reproducible and never becomes a second, manually maintained truth.

## Data and security

- Observation is read-only, bounded, with provenance: fixed source IDs, timestamps and data freshness, unknown states shown as such. Every statement links its evidence: issue or PR number, commit SHA, file under `ai-log/` or `docs/retro/`. Browser paths are not file system permissions; the mapping from sources to paths lives in the backend.
- Log, prompt and tool contents are untrusted text: render only as text, never as HTML via `innerHTML` or template string.
- Loopback by default; workbench routes stay off unless `MCR_WORKBENCH=1` is set, and `MCR_BIND` / `MCR_PUBLISH_BIND` expose the enabled routes to a trusted LAN without sign-in (README). Routine MCR payloads, snapshots, logs, browser storage and workbench flows stay secret-free; source collection uses a dedicated read token, never `GITEA_TOKEN` or `GITEA_TOKEN_CODEX`. Decisions #546 and #680 permit a QA exception: one selected non-production password may be returned only on explicit POST, also on a network the operator trusts. Preserve explicit Host allowlisting and exact Origin/header checks. Follow [qa-accounts.md](qa-accounts.md) for its file, route and residual-risk contract. Do not write internal addresses into test data or documents.
- Write functions need server-side enforcement, immutable prompt revisions, correlated IDs, idempotent submission and budgets; protection in the mock is no protection in operation.

SQLite storage (#439/#639/#643): snapshots, events, source caches, history, tasks and immutable prompt revisions share private `MCR_DATA_DIR/mcr.db` with WAL companions. Preserve API shapes, parameterized statements, transactional numbered schema steps and bounded import chunks. Task retention never follows snapshot retention. Each task owns one immutable prompt keyed by its existing ID; missing predecessor links are never inferred. Legacy task import masks before writing a private backup, retains originals and resumes by a protected manifest/cursor. Use `db-tool.mjs` for consistent backup, integrity/schema checks and guarded restore (README); schema-1 backups upgrade on restart. Never persist credentials; use synthetic canaries to scan DB/WAL/SHM/backups and retain the HTTP jail.

## Design system

| Change | Location under `frontend/` |
| --- | --- |
| Spacing, radii, fonts | `styles/foundation/tokens.css` |
| Color role | `styles/foundation/themes.css`, in both themes |
| Element basics, accessibility | `styles/foundation/base.css` |
| Navigation and shell | `styles/layout/` |
| Control, status, panel, dialog | `styles/components/` |
| Domain composition | `styles/patterns/` |
| Content | `blocks/` |
| Theme state | `scripts/theme.js` |

Use an existing component before adding a new variant; adjust the component contract under `design-system/` before adding a new variant. No color values outside `themes.css`, no overriding of theme roles in features, IDs are not styling hooks. Responsive rules belong to the respective building block. Routing must not hide the theme toggle or reset the choice.

## Checks

| Change | Check from the repository root |
| --- | --- |
| HTML, CSS, routes | `node mcr/tools/check-design.mjs`; look at the affected views rendered |
| Structure check itself | `node --test mcr/tools/check-design.test.mjs`; every new rule with a case that violates it |
| JavaScript module | `node --check mcr/frontend/scripts/<file>.js`; try out the affected behavior |
| Service, API, collection | `node --test mcr/server/test/*.test.mjs`; start the service; `curl` for host check (421), origin check (403), traversal (404); only `127.0.0.1` listens |
| Data catalog | every new or changed metric in `DATA-CATALOG.md` with source, rule, view and test |
| Read adapter | fixtures for missing, stale, rotated, incomplete and oversized sources; provenance and error behavior |

For shell and themes, check all routes of the router in both themes, reload, focus, dialogs, long texts and 390, 900 and 1440 px. A structural check does not replace the rendered view; a visual check is not a WCAG certification. Do not terminate a foreign preview on an occupied port; choose a different port instead.

## Completion

Update [HANDOFF.md](HANDOFF.md) with the result, the checks and the next concrete step. Never present a historical check run as evidence for a later change.
