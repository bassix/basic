# MCR: shared design and component map

The MCR is an internal development control room with two clearly named areas: observation and proposed agent work. Both share navigation, worktree/run context and evidence. Observation does not gain write permissions just because a workbench draft exists.

## Content blocks

| HTML under `frontend/blocks/` | Content | Later data/function boundary |
| --- | --- | --- |
| `dashboard.html` | start page: KPI tiles, daily charts, guideline summary, blockers | snapshot metrics K-01, K-08, K-32, K-43, K-64, K-71 |
| `project.html` | issues and milestones from Gitea with state tags | snapshot, Gitea objects |
| `overview.html` | current state, gate, resources, latest events | aggregated snapshot, no source of truth of its own |
| `phases.html` | order, filter, approval, phase detail | versioned catalog plus run status |
| `activity.html` | paged log with filters, message dialog | `/api/log`, `/api/log/<id>` (redacted Markdown) |
| `evidence.html` | commits, tags, evidence | server-side evidence IDs, archive resolution |
| `machine.html` | memory, swap, model, data freshness | host adapter, historical and current kept separate |
| `services.html` | public app / native MCR / optional containers | architecture overview, no service control |
| `workbench.html` | task, agent selection, history, feedback, three learning loops | later versioned task channel |
| `history.html` | tasks and prompt revisions | later durable task store |
| `learning.html` | proposals and check journal | review/evaluation evidence |
| `boundaries.html` | permissions, approvals and system boundaries | policies enforced server-side |
| `cockpit-dialog.html` | PR detail dialog | read-only details from the snapshot |
| `workbench-dialog.html` | task/workflow dialog, feedback | simulated inputs and decisions |

`frontend/index.html` contains only the shell, navigation, header and the two mount areas. `scripts/app.js` loads only explicitly listed, own HTML blocks and routes via hash. `frontend/index.html` is the only HTML entry point. The superfluous redirect file was removed; the workbench opens via `/#workbench`.

`scripts/app.js` (start and routing), `scripts/cockpit.js` (view switching, detail dialog), `scripts/views/` (one module per live view: dashboard, overview with signal stream, phases, activity with log message, evidence and PR detail, project, machine, guardrails, learning, freshness), `scripts/lib/` (shared building blocks: `dom.js`, `format.js`, `records.js` for record tables, `states.js` for state tags, `gitea.js`, `api.js`, `charts.js` for inline SVG charts with series colors only from the theme roles `--color-series-1` to `-3`, legend, hover and a table view per chart, `markdown.js` for log messages as DOM text with links only `https:`), `scripts/workbench.js` and `scripts/workflows.js` (simulation) separate observation, tasks and learning loops. No inline scripts, no minified source files. A shared design system under `styles/` separates foundations, themes, layout, components and domain patterns. Details and extension rules are in [styles/README.md](frontend/styles/README.md). `scripts/theme.js` manages light/dark globally and stores the choice locally; all views and dialogs use the same semantic color roles. In the live build-out, these boundaries can become components directly. The mock does not prescribe a particular frontend framework.

## State and provenance

All observation views read the shared snapshot of the MCR service (`server/README.md`): sprints from the plan, issues, PRs, reviews and checks from Gitea, local state from Git, usage from `ai-log`. The sample data of the click dummy (phase catalog, brief snapshot, demo run) is removed. The workbench, its history and the learning loops remain a simulation with a sample task of their own and are labeled as such.

Independent states apply to the source (`fresh`, `partial`, `stale`, `unavailable`, `unknown`), the review at the head (`approved`, `changes requested`, `invalidated`, `commented`, `none`) and the checks at the head (`no evidence`, `running`, `red`, `mixed`, `present green, required unknown`). Missing or old data never turn green. Source, time and evidence accompany every statement.

## Agent workbench

A task contains goal, acceptance, scope, agent selection and execution mode. Sent prompts are preserved as a revision. After the budget is exhausted, the same task is not silently restarted: check the prompt, create a new revision or propose a control review with an evidence packet. The mock sends nothing to Claude Code, Codex or a proxy.

The three learning loops are state machines of their own with candidate version, check, control review, approval and audit. Changing the candidate invalidates the previous check/approval. Self-healing requires a bounded repair plan and unchanged gates. Self-optimization compares against a fixed baseline with paired cases and guardrail metrics. Self-extension validates contract and permissions before a sandbox check. Shadow/pilot/approval steps and rollback are simulated draft functions, not real self-modification.

## Layout and accessibility

The learning loops sit inside the content area, not as loose elements next to the navigation. Columns may shrink (`minmax(0, 1fr)`); below the appropriate width they are stacked. Dialogs scroll within the viewport. Navigation, labels, status messages and dialogs remain usable by keyboard. Status always has text in addition to color.

Static HTML blocks are trusted project files. Untrusted data (titles, labels, branch names, log headers) is rendered only via DOM construction and `textContent`; links point only to the Gitea base address with `https:`.

## Definition before implementation

The binding MCR reading order is [Principles](design-system/principles.md) → [Basics](design-system/basics.md) → [Components](design-system/components.md). The shared theme management and the token system apply without exception to project context, cockpit, workbench and dialogs.
