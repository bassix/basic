---
name: git
description: Git Flow and repository mechanics of basic - branches with an issue in every name, one worktree per issue under .cache/worktrees, rebase instead of merge, environmental causes of a red make check, PR and review commands for Claude and Codex, identities, clean-up of worktrees and scratch data. Use before creating a branch or worktree, starting a developer agent, pushing, opening or reviewing a PR, after a merge or an abandoned PR, or when a push, a red make check or a tea command fails. Not for the CI/CD design (docs/ci.md, docs/cd.md).
---

# git

Rules: `plan/00-way-of-working.md` (flow, Definition of Done; `AGENTS.md` points to it), `docs/runbooks/agent-operations.md` (review routing, fallback, dispatcher, auto-merge), `docs/release.md` (release and hotfix merges and tags). This skill holds the mechanics and what went wrong in practice.

## Branches

| Branch | From | To | Rule |
|---|---|---|---|
| `main` | - | - | Production; never a direct commit (branch protection). |
| `develop` | `main` | - | Integration; target of every feature PR (squash). |
| `feature/<issue>-<short-name>`, `fix/<issue>-<short-name>` | `develop` | `develop` | One issue, one branch, one PR; short name = two to four words of the issue title, lowercase, hyphenated. |
| `release/vX.Y.0` | `develop` when ready | `main`, then back into `develop` | What the branch follows and carries: plan/00 (Git Flow); merge commits, never squash; steps in `docs/release.md`. |
| `hotfix/<issue>-<short-name>` | `main` | `main`, then `develop` | Only when plan/00 (Git Flow) allows a hotfix; merge commits; see `docs/release.md`. |

- Every issue branch carries its issue number, plan and documentation changes included. No other prefixes (`docs/`, `chore/`, `worktree-`): auto-merge accepts only `feature/` and `fix/` branches (squash) and verified `chore/<issue>-backmerge-v*` back-merges (merge commit titled `Merge branch 'main' into develop`) into `develop` (`bin/pr-automerge.sh`).
- Verified starter updates (`starter/update-vX.Y.Z` into `develop`) count only commits outside the trusted starter tag's history, including the adoption merge's conflict resolutions, for reviewer authorship (`bin/pr-merge.sh`); the tag is resolved from the build-out's own upstream remote, never from a local tag (#1995).
- Back-merges of `main` into `develop`: plan/00 (Git Flow) and `docs/release.md` step 5.
- Approval policy and merge rules: `plan/00-way-of-working.md` (Definition of done, Merge). `bin/gitea-bootstrap.sh` configures the protection in Gitea; the existing checks of the merge and review tools are listed in `docs/tooling.md` (Pull Request and Merge).
- Feature and fix PRs squash into `develop` with the English title `type(scope): what changes for the product (#<issue>)`; the body follows the pull request template (intent, `## What changed`, `## Check` with exact-head results, `## Security` where relevant, the issue-closing line and the attribution line of the agent); what the description must contain: plan/00, Definition of done, item 4. Commit messages are English.

## Worktrees

- The main working copy stays on `develop` and equals `origin/develop` after every merge (`make tidy`); nobody develops in it while agents run. Unmerged-stack demonstrations run as own containers from a worktree and never switch the main copy (`docs/runbooks/agent-operations.md#working-safely-across-lanes-1554`).
- One issue, one worktree: `make worktree ARGS="<issue> <short-name>"` (`bin/worktree.sh`; third argument `fix` or `hotfix`) creates `.cache/worktrees/<issue>` on `feature/<issue>-<short-name>` from `origin/develop`, links `.env`, prepares the agent configuration and builds the Graphify index. By hand: `git worktree add`, `ln -s ../../../.env .cache/worktrees/<issue>/.env`, `bin/agent-setup.sh`, `make graphify`. `make graphify` is mandatory after every clone, checkout, switch, pull and rebase that no script did.
- Every worktree installs its own dependencies once: `composer install` in `backend/` and `corepack yarn install --immutable` in `frontend/` (Node 24), otherwise checks die with `vendor is missing`; never link or copy `vendor` or `node_modules` from another checkout (false greens, #954); sub-agent briefs allow these installs explicitly. In a build-out, run `bin/starter-check.sh` from the worktree root before pushing.
- Never use `git stash` in shared worktrees; preserve unfinished work with a WIP commit on its issue branch.
- Run each native stack on its own port block through a temporary environment copy; never kill another lane's processes to free a port, and remove the copy and your own processes afterwards.
- Do not use the harness worktree isolation mode (it leaves `.claude/worktrees/agent-*` and `worktree-agent-*` branches).
- After every merge run `make tidy`; the rest of the clean-up is below.
- Worktrees share the object store: `git show <branch>:<path>` works from any of them.

## Keeping a branch current

- Feature and fix branches: rebase only on a conflict, never merge commits, not just because `develop` moved: `git fetch origin && git rebase origin/develop && git push --force-with-lease`. After a squashed stack: `git rebase --onto origin/develop <old-base> <branch>`.
- Rebase before the last review round: a push after the approval dismisses it.
- A release branch stays at its cut, a commit of `develop` that a full run has tested. It takes release files only and is not rebased when `develop` moves on. The exception is a defect that must be repaired before the release: then it is rebased onto the commit with the repair and needs a new full run (`docs/release.md` step 2). A hotfix branch is updated by merge, never rebased.
- `git fetch -p` regularly.

## Clean-up

Part of every task (#1355): `.cache` grows quickly and must not block backups.

- After a merge: `make tidy` (`ARGS=--dry-run` previews) prunes remote-tracking refs, fast-forwards `develop` and `main`, removes clean worktrees of finished branches and deletes verifiably merged local branches; it keeps and names everything else.
- An abandoned branch, a detached worktree or a reviewer's temporary one, and only your own: first `git -C <path> status --porcelain` and `git -C <path> log origin/develop..HEAD --oneline` (or against the branch you pushed). If both are empty, or every commit is pushed and the listed files are yours and disposable, run `git worktree remove <path>` (ignored `node_modules` and `vendor` go with it), then `git worktree prune`. Without `--force` Git refuses a worktree with modified or untracked files, which is the protection: never add `--force` before you have looked at what it would delete; if something is worth keeping, commit and push it or ask.
- Temporary containers and scratch files go too. Evidence and screenshots belong in a folder outside the repository, never in `.cache`.
- Before the final report: `git worktree list` and `du -sh .cache`; name what you left and why.

## Before the PR

No Git hooks; `git push` runs nothing. Run in the repository you push from: `make check-fast` while working, `make check` once before the PR (untouched areas print `SKIP`), `make check-all` for releases or to reproduce a red CI job. CI runs the full job scripts and stays the gate. Capture a run with its exit code (`make check > check.log 2>&1; echo $?`); a pipe into `tee` or `tail` hides a red exit, and the `Red:` summary alone does not name the cause. Red for reasons outside the change:

| Symptom | Cause | Fix |
|---|---|---|
| `frontend-quality`, `frontend-test`, `scripts`: `corepack is missing (ships with Node.js 24)` | The shell knows Node 24 through a version manager but does not export its path to child processes. Check: `bash -c 'command -v corepack'`. | `export PATH="$HOME/.nvm/versions/node/<v24.x>/bin:$PATH"` before `make` and `yarn`. |
| `scripts`: `env-sync: FAIL` | `.env` lacks keys of `.env.dist` or has another key order (`bin/env-check.sh`). | Add the new keys in template order; extra local keys only as comments. |
| `docs-lint` red on an ignored local file (for example under `docs/retro/`) | The linter scans the working copy, not the index. | Fix or move the local file. |
| `scripts`: `e2e-check` mentions Corepack or Yarn | Node path, as above. | Same fix. |
| `scripts`: `e2e-check` fails in the background server (`python3`) | pyenv shims resolve a broken 3.15. | `export PATH="$HOME/.nvm/versions/node/<v24.x>/bin:/usr/bin:$PATH"`. |
| `backend-test`: `DATABASE_URL is required for server database tests` | `DB=mariadb` or `postgres` is exported in the shell (typically after `set -a; . ./.env`). | Never export `.env` into the check shell (`env -u DB make check`); use `gitea_api` for API calls. |

## Pull request and review

One PR has one author model: the review guard refuses mixed authors except for verified back-merges (`chore/*-backmerge-v*`) and, from v3.5.2, verified starter updates (`starter/update-v*`); cherry-picks retain their original author (take-over of another vendor's work: `plan/00-way-of-working.md`, Roles), so split a package that needs both models into one PR per model, or have one model redo it. Send Gitea titles, descriptions, comments and reviews through files; never put Markdown containing backticks or `$` in double-quoted shell strings, where the shell executes substitutions.

1. `tea` reads `GITEA_SERVER_URL` and `GITEA_SERVER_TOKEN` from the environment. Load the token silently (`export GITEA_SERVER_URL="$(sed -n 's/^GITEA_URL=//p' .env | tr -d '"')" GITEA_SERVER_TOKEN="$(sed -n 's/^GITEA_TOKEN=//p' .env)"`); never pass it as an argument or print it. Create: `tea pr create --base develop --head <branch> --title "$(cat <title-file>)" --description-file <file>`.
2. The body (under 30 lines: goal, change, check, security where relevant) ends with `Closes #<issue>` or `Refs #<issue>`; `bin/ai-codex.sh review-pr` refuses a PR without it; the round counting rule is in plan/00, Definition of done.
3. CI runs on pull requests only. Head status, from all pages (one answer holds 50 contexts at most): `. bin/lib/common.sh; gitea_commit_status <sha> | jq '.state, [.statuses[] | select(.status != "success")]'`. If a required job fails, read its log first; for an external cause (runner, network, a known flaky case) record the cause and rerun the job on the same head; never push merely to retry CI.
4. Reviewer independence and routing follow `docs/runbooks/agent-operations.md#review-independence-and-routing` (a different session than the author's, another vendor preferred; #463), and Codex is a full developer (#1355). Claude-authored: `bin/ai-codex.sh review-pr <nr>` (posts as `codex-bot`). Codex-developed (`bin/ai-codex.sh develop <issue> <worktree> <prompt-file>`; slots and the review lane: runbook): the driving lead checks `git diff`, commits only Codex-written work as `codex-bot` (never its own edits) with the trailer `Co-Authored-By: Codex <noreply@openai.com>`, pushes and opens the PR with `GITEA_TOKEN_CODEX` (`GITEA_TOKEN_VAR=GITEA_TOKEN_CODEX gitea_api`); a Claude reviewer posts `bin/ai-claude-review.sh review-pr <nr> <head-sha> <APPROVED|REQUEST_CHANGES> <body-file>`. Independence, fallback and rounds: `plan/00-way-of-working.md` (Roles, Definition of done); commands for the fallback route: the runbook.
5. Scheduling, the sync after a merge and a red `develop`: `plan/00-way-of-working.md`, Merge; commands: the runbook. Release, hotfix and back-merge PRs use merge commits; back-merge steps and verification: `docs/release.md` step 5 and the runbook (#1452). Afterwards run `make tidy`.

## Identities and secrets

- `GITEA_TOKEN` in `.env` is `claude-bot` (scopes `repository` and `issue`, no admin; `GITEA_TOKEN_CLAUDE`, where set, is the same identity and the flow scripts prefer it, `bin/lib/flow.sh`); `GITEA_TOKEN_CODEX` is `codex-bot` (reviews, and push and PR of Codex-developed work). `GITEA_BOT_TOKEN` (`basic-bot`, repository admin on this project only) is used only by the Product Owner session for this repository's settings; Codex and sub-agents never get it. Instance scope (other repositories, users, organisations, global runners) goes through DevOps. Check once per session: `bash -c '. bin/lib/common.sh && gitea_api GET /user' | jq -r .login` must print `claude-bot`; anything else is a setup deviation to report.
- `GITEA_TOKEN_AGY` is `agy-bot`, the third author, for work the Product Owner assigns to agy (Gemini models only). It opens pull requests and comments. Since #2994 it may also review a feature or fix pull request of Codex or Claude into `develop`, on assignment and through `bin/ai-agy-review.sh review-pr` only; its approval lets `bin/pr-automerge.sh` schedule the merge. Never its own work, never `main`, and sensitive paths (`bin/lib/agy-sensitive.json`) need Codex or Claude on the same head as well: [agent operations](../../../docs/runbooks/agent-operations.md#agy-as-reviewer-2994). An `agy-bot` pull request is single-author like the others: a commit of another bot makes it mixed and refused. Codex or Claude reviews it; either approval covers it, and a current REQUEST_CHANGES from either wins. agy commits carry the `agy-bot` identity through `GIT_AUTHOR_*` and `GIT_COMMITTER_*`.
- Call the API only through `gitea_api <METHOD> <path> [json-file]` of `bin/lib/common.sh` (token passed in a mode-600 header file). A token never appears in a `curl` or `tea` argument, an `echo`, an issue or PR text or the agent log. Tokens never enter versioned files (`bin/check/secret-scan.sh`); `.env` follows `.env.dist` (`bin/env-check.sh`).
- Commits and PR bodies end with the attribution line of the agent that wrote them; the squash message too.
