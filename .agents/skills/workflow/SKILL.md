---
name: workflow
description: Working rules of the basic repository in short form - which skill a task needs, the checklist from issue to merge and clean-up, design first for new screens, reuse before invent, the QA walk before an issue closes. Use whenever working in this repository - before starting a task, briefing a sub-agent, committing, or opening or closing a Gitea issue or PR. Not for framework questions (see backend, frontend, webdesign).
---

# workflow

The rules live in `plan/00-way-of-working.md`: roles, release train, parallel work, Git Flow, Definition of Done, design first, models, review, merge and coordination; `AGENTS.md` points to each section. Its section "The factory in one flow" shows the eight steps of a package: who acts, what is handed over and what must be true before the next step. Review routing, fallback, dispatcher and auto-merge: `docs/runbooks/agent-operations.md`. Release, hotfix and back-merge steps: `docs/release.md`. This skill keeps only the task checklist.

## Which skill

| Task | Skills |
|---|---|
| Every task | `workflow`; `git` before the first branch, push or PR |
| Find code, judge the impact of a change | `graphify` |
| Design a new screen | `design-spec`, `webdesign` |
| Build or review a UI change | `frontend`, `webdesign`; for a new screen its approved design spec |
| API, data, migrations, mail | `backend`, `security` |
| Compose files, images, `.env.dist` | `docker` |
| Input, sign-in, mail, files, publication | `security` |

## Checklist

1. Read the issue: goal, acceptance criteria, how to verify. If something is missing, ask the Product Owner; do not guess. Read only the document the issue names. Without a `Story points: N` line (body or comment) estimate first, with a one-line reason; the merge gate refuses a PR whose issue has none (#2402).
2. A new screen needs an approved design spec linked in the issue before any code (#1355, skill `design-spec`); what the spec does not cover goes back to the designer. A change inside an existing screen reuses its accepted patterns.
3. Reuse before invent: look up the existing component, pattern, port or script first (`bin/graphify.sh query "<Symbol>"`, `rg`; for UI the lookup in skill `webdesign`). A new pattern needs a reason in the PR.
4. Branch and worktree: `make worktree ARGS="<issue> <short-name>"` (from `develop`; skill `git`). Work only in your domain while other developers run (plan/00, Parallel work). Versions: `docs/versions.md`; stack rules: `plan/90-reference/97-stack-conventions.md`.
5. Build with tests for core logic; `make check-fast` while working, `make check` before the PR. Test the exit code itself, never through a pipe into `tail`.
6. Add a changelog fragment `changelog.d/<issue>.<added|changed|fixed|security|upgrade>.md` (never edit `CHANGELOG.md`; `changelog.d/README.md`) unless the PR changes only tests or docs. In a build-out, `changelog.d/` belongs to the starter: record the build-out's own entries in `docs/project/changelog.md` instead.
7. Open the PR (`Closes #<issue>`, description: plan/00, Definition of done, item 4; skill `security` where input, login, mail or files are touched). Claim only what ran on the exact head.
8. Review: commands `bin/ai-codex.sh review-pr <nr>` (Claude-authored PR) and `bin/ai-claude-review.sh` (Codex-authored PR). Independence, fallback, the hand-over to the review and rounds: plan/00 (Roles, Definition of done, item 3); what blocks: `.agents/codex/review-pr.md`; routing: the runbook. Fix blockers.
9. An admin change updates its chapter in `docs/handbook/` in the same PR (plan/00, Definition of done, Handbook). A visible change gets the QA walk (plan/00, Definition of done, item 6) before the stakeholder tests it.
10. Merge and the sync after it: plan/00, Merge.
11. Clean up when the PR is merged or abandoned: remove your worktree with its `node_modules` and `vendor`, temporary containers and scratch files (skill `git`). Evidence and screenshots live in a folder outside the repository, never in `.cache`.

Commit and PR title: `type(scope): what changes for the product (#issue)`, in English; no logs or session notes in the repository.
