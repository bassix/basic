# Git and Gitea setup: recreate it right the first time

Recreate the repository, Gitea, runners and agents right the first time; every rule names the loop it prevents (history: `plan/01-lessons.md`, `docs/ci.md`, `docs/release.md`).

## 1. Repository and branch model

- **Branches.**
  - `main` = production, `develop` = integration; Git Flow.
  - `feature/<issue>-<name>` and `fix/<issue>-<name>` branch from `develop`.
  - `release/vX.Y.Z` and `hotfix/…` merge into `main` and back into `develop` with a merge commit, never a squash.
- **Repo settings.**
  - Default branch `develop`; default merge style squash.
  - Allowed: squash and merge commits. Not allowed: rebase and fast-forward-only.
  - Delete branches after merge.
  - Forks off; only project members open PRs.
- **Agent config stays local from day one.** Put `.claude/` and `.codex/` in `.gitignore` before the first commit.
  - *Loop prevented:* #387. Removing them later needs a history rewrite.
- **No Git hooks.** Checks run explicitly and in CI.
  - *Loop prevented:* hooks that ran the slow full check on every commit and that agents bypassed or tripped over (#464, #627); CI stays the gate, and `make check-fast` gives the quick local signal.
- **One worktree per issue**, under `.cache/worktrees/<issue>`, created with `make worktree ARGS="<issue> <name>"`. The shared main copy only fast-forwards; nobody develops in it. After every checkout or pull, run `make graphify` (#517).
  - *Loop prevented:* parallel agents switching branches in the shared copy under each other's feet, and stale navigation graphs after a checkout.
- **Binary files** only as source or test material, under 2 MB each (`bin/tests/no-binaries.test.sh`; demo media at most 40 MB per set, `bin/tests/fixtures-size.test.sh`).
  - *Loop prevented:* generated output, uploads and test reports bloating the history, which only a rewrite can remove.

## 2. Identities and tokens

One Gitea user per actor. Bot tokens live in the git-ignored `.env` or process environment; tokens are never printed and never appear in a URL.

- *Loop prevented:* an agent posting through `tea` with the login of the human, which made agent comments look like stakeholder decisions; and the cross-model guard (#463), which can only tell author and reviewer apart when every actor has its own login.

| Login | Role | Token variable |
|---|---|---|
| `<maintainer>` | stakeholder (human), the only approver of record in MCR (`MCR_APPROVERS`) | – |
| `claude-bot` | Claude sessions: PO and leads; reviews Codex PRs; stamps approvals | `GITEA_TOKEN` (also `GITEA_TOKEN_CLAUDE`) |
| `codex-bot` | Codex developers; reviews Claude PRs | `GITEA_TOKEN_CODEX` |
| `agy-bot` | Assigned Gemini developer or [independent reviewer](../runbooks/agent-operations.md#agy-as-reviewer-2994) for features and fixes into `develop` only. Never merges. | `GITEA_TOKEN_AGY` |
| `ollama-bot` | local helper | `GITEA_TOKEN_OLLAMA` |
| `mcr` | [control room](../../mcr/AGENTS.md#place-in-the-repository) source collection, **read-only** (the control room itself is read-only unless `MCR_WORKBENCH=1`; optional workbench PRs use `GITEA_TOKEN_CLAUDE`) | `MCR_GITEA_TOKEN` |
| `basic-bot` | repository admin on this project only. The PO session or human may use the project token for repository settings; Codex and sub-agents MUST NOT receive or use it. | `GITEA_BOT_TOKEN` |

The project token has scopes `write:repository`, `read:organization` and `read:user`. It lives in `.env`;
the PO session or human exports it explicitly for bootstrap.
The PO session or human may use the project token for repository settings; Codex and sub-agents MUST NOT receive or use it.
Other repositories, users, organisations and global runners belong to DevOps.
The instance admin token is retired. Rename the old `.env` key `GITEA_ADMIN_TOKEN` to `GITEA_BOT_TOKEN` and use the project bot token from DevOps ([upgrade instructions](../../UPGRADING.md#project-gitea-token-1989)). The old key is accepted with a warning for one release; these scripts keep repository scope.

**Control room workbench.** Switching the workbench on (`MCR_WORKBENCH=1`) lets anyone who reaches the control room start an agent, commit, push and open pull requests, without a sign-in. The Host allow-list and the Origin check protect only against a browser on another site; they do not authenticate a network client. Who can reach the control room is decided by its publish binding and the network.

**In a build-out.** Keep the same identity mapping: `GITEA_TOKEN` and `GITEA_TOKEN_CLAUDE` identify claude-bot, and `GITEA_TOKEN_CODEX` identifies codex-bot. Each peer project manages its own repository settings. DevOps provides its project-scoped settings identity, with `GITEA_BOT_TOKEN` for Actions variables/secrets, webhooks and branch protection. The PO session or human may use the project token for repository settings; Codex and sub-agents MUST NOT receive or use it. The settings bot is outside the approval and merge whitelists; reviews and merges use the normal bot identities.

Changing or removing a secret includes private copies beside the file: `bin/env-check.sh --sync` and opt-in scripts can leave `.env.bak-<time>` files (mode 600) retaining old values. Inventory their names and metadata without opening them in logs, securely rewrite or remove affected copies in the same authorized secret-maintenance step, and record completion in the hand-over without values. A backup is still a secret.

- **Gitea forbids approving your own PR; the review wrappers also refuse your authored commits.** For MCR PRs, which a codex-bot authors and a codex reviewer judges, a different identity stamps the formal approval: the PO, as claude-bot.
- **Never update or rebase someone else's PR server-side with your token.** The committer becomes you, and the cross-model author guard (#463) then refuses the review.
- For approvals and scheduling follow [Merge](../../plan/00-way-of-working.md#merge).

## 3. Branch protection

`bin/gitea-bootstrap.sh --protection <stage> --decision <issue>` checks and patches the `develop` and `main` rules with `GITEA_BOT_TOKEN` explicitly exported by the PO session or human; repository admin rights suffice. Its outdated-branch check is `false` for `develop` and `true` for `main`. It reads protection back with the same token. The legacy environment-only `GITEA_ADMIN_TOKEN` remains a compatibility fallback for one release, with a warning, when no project token is exported. Both refuse a value equal to any `GITEA_TOKEN*` review token; a closed decision issue and terminal confirmation remain required for writes.

**Required settings (decision #720), read back with the project token by the PO session or human:**

| Setting | `develop` | `main` |
|---|---|---|
| direct push | whitelist `<maintainer>` only, no deploy keys | whitelist `<maintainer>` only, no deploy keys |
| required approvals | 1 | 1 |
| approvals whitelist | `<maintainer>`, `claude-bot`, `codex-bot`, `agy-bot` after #2994 | `<maintainer>`, `claude-bot`, `codex-bot` |
| dismiss stale approvals | on | on |
| block on rejected reviews | on | on |
| block admin merge override | off | off (the human admin may always override) |
| outdated branches | [CI protection](../ci.md#branch-protection-and-merge-style) | [CI protection](../ci.md#branch-protection-and-merge-style) |
| status checks | [Required checks](../ci.md#required-status-checks) | [Required checks](../ci.md#required-status-checks) |
| merge whitelist | `<maintainer>`, `claude-bot`, `codex-bot` | `<maintainer>`, `claude-bot` (Codex never merges to main) |

Gitea itself enforces the approval on the exact head, which Gitea auto-merge (#716) depends on. The admin override is for the human admin. The PO session or human may use the project token for repository settings; Codex and sub-agents MUST NOT receive or use it. Nobody merges past the approval or status gate. See [authorized history rewrites](../runbooks/agent-operations.md#push-policy-and-authorized-history-rewrites).

## 4. Labels and milestones

- **Labels.** `gitea-bootstrap.sh --apply` creates `type:decision`, `type:bug`, `type:flaky`, `type:lesson` and `step:foundation|design|features|starter`. Create `quarantine` (flaky tests carry it and do not block) by hand (Gitea UI or `gitea_api POST /repos/<owner>/<repo>/labels`).
- **Milestones.** The script creates the release milestones in its `MILESTONES` list; add new releases and the `backlog` milestone by hand.
- One milestone per release (`vX.Y.Z`) plus `backlog`; there are no sprint milestones (#499, #581). MCR reads the active release from the `plan/README.md` table, so update table, milestone and release issue together.

## 5. CI and runners

- **CI** is `.gitea/workflows/ci.yml`. It runs on every PR to `develop` and `main`. A PR to `develop` runs the jobs of the areas it touches (`.gitea/scripts/ci-scope.sh`) and no E2E or Visual job; a PR to `main`, the nightly run (02:17) and a manual `workflow_dispatch` run everything (#1056, [CI](../ci.md#what-runs-when)).
  - Locally, `make check-fast` runs in seconds on the touched files, `make check` runs the touched areas in full, and `make check-all` runs everything (#627).
  - *Loop prevented:* a "fast" check that took 22 minutes.
- **Runners:** keep the host inventory, SSH accounts, addresses and runner registration IDs in the operator’s private documentation. Register general runners without a Docker socket and deploy runners with repository scope only.
  - General runners use the label `ubuntu-latest`; capacities and labels are owned by the infrastructure in its runner Compose files.
  - Heavy jobs use `ci-heavy`; frontend test shards and support jobs use `ci-bigmem`. Each build-out sets `CI_E2E_RUNS_ON`, `CI_VISUAL_RUNS_ON` and `CI_EXCLUSIVE_RUNS_ON` to its heavy label, and `CI_HEAVY_RUNS_ON` to its frontend-test label; see the [routing table](../ci.md).
  - **Host access (#1059, #2094):** the starter's jobs request no Docker socket; the deploy jobs request the label `deploy` (repository-scoped, no socket, no host mounts, no privileged mode). Because a workflow on any pushed branch can request any label and read the repository secrets, never register a runner with a Docker socket for the repository. All other runners (`ubuntu-latest`, `ci-heavy`, `ci-bigmem`) are instance-wide and have no socket. DevOps provides each build-out's own repository-scoped deploy runner ([CI](../ci.md#runner-scopes-and-the-build-out-boundary-1059)).
  - **Job split (#754, #1838):** three explicit jobs by project group, `Frontend · E2E admin`, `site` and `layout` (`frontend/tools/e2e-groups.mjs`), use `CI_E2E_RUNS_ON` (falling back to `CI_RUNS_ON`, then `ubuntu-latest`), two Playwright workers each and one retry. Each has its own SQLite stack and run-and-group-unique mail sink; project dependencies run within the group. The synthetic QA-account browser step runs only in the site job.
  - Capacity ([CI](../ci.md#e2e-capacity), #719) is set by DevOps from measured host load; ask DevOps for current labels, capacity and repository eligibility, without inspecting its runner list or host logs.
  - `Frontend · E2E report` waits for the three E2E jobs on a general runner, including after failures., using full-SHA-pinned `actions/upload-artifact` and `actions/download-artifact` only for the job blobs and the merged report ([CI](../ci.md)).
  - Configure [required status checks](../ci.md#required-status-checks) by target branch.
  - Size E2E capacity per host from its measured load, not from a blanket rule. If false E2E reds come back, lower the capacity again. Throughput comes from per-host capacity managed by the infrastructure, from a lean E2E scope (critical user flows only, per the test-scope rule of #706) and from auto-merge (#716).
- **Flaky tests** get `quarantine` plus an issue; they never get a silent timeout raise. Per-file timeouts carry a reason (`docs/ci.md` "Jest under CI load").
- **Tests check our own logic, contracts, security and critical flows**, never framework or Material behaviour, and never exhaustive styleguide matrices.

## 6. Reviews and merges

- For independence, take-overs and fallback see [Roles](../../plan/00-way-of-working.md#roles) and [review commands](../runbooks/agent-operations.md#review-independence-and-routing).
- For back-merge verification see [release step 5](../release.md#steps).
- For rounds and risk packages see [Definition of done](../../plan/00-way-of-working.md#definition-of-done). For blockers see [the review prompt](../../.agents/codex/review-pr.md).
- For scheduling and sync see [Merge](../../plan/00-way-of-working.md#merge).
- For PR size see [package sizing](../../plan/00-way-of-working.md#size-of-issues-and-pull-requests-infrastructure).

## 7. Communication and coordination

- **Gitea is the only channel (#499).** The PO session watches **every** new issue, PR and comment, unfiltered, and reacts within about 10 minutes. Cross-session messages are only a doorbell.
- **Hand-off comments start with exactly one marker line:** `Ready for review:`, `Ready for approval:`, `Ready for merge:`, `PO action:`, `Question:` or `Blocked:`.
- **Watchers are background loops with no expiry.** Never a 30-minute Monitor. Watchers detect:
  - stalls: open PRs and no activity for 60 minutes;
  - stuck PRs: REQUEST_CHANGES, or green but unreviewed, or approved but unmerged, for 30–45 minutes;
  - Docker or migration changes to activate.
- **Interactive Codex windows are turn-based and nothing can wake them.** They poll Gitea inside their turn (every 60 s, up to 30 min) after every hand-off. The PO creates the worktree before assigning work to such a window. Critical-path work runs through `bin/ai-codex.sh`, which needs no human "continue"; two lanes are allowed (#686).
- **Stakeholder decisions** are written to the epic or decision issue before anything is built on them. A superseding decision says so on both issues.

## 8. Releases

- Follow the [weekly release train](../../plan/00-way-of-working.md#weekly-release-train-1554) and [release procedure](../release.md#steps).
- The stage deploy comes from the release workflow. Stage health must name the accepted commit.
- See [Definition of done](../../plan/00-way-of-working.md#definition-of-done) for QA.

## 9. Shared main copy and Docker dev stack

- **After every merge:** fast-forward with `git merge --ff-only origin/develop`. If migrations arrived, run `make migrate ARGS="--mode dev"`, which takes a backup first. Recreate MCR when `mcr/` changed. For Docker or dependency changes, activate by hand, with a volume backup first.
  - *Loop prevented:* a 500 on `/api/site` after a fast-forward without migrate.
- Keep the `.env` key order identical to `.env.dist`. `APP_PUBLIC_BASE_URL` must be the address you actually open; a wrong value gives a 403 origin refusal on sign-in.
- **TLS on clients.** Browsers disable password managers on untrusted certificates. Trust the Caddy local roots on every client (`make caddy-trust ARGS="--install"` locally; the stage/dev roots from the deployment host are exported to `docker-data/caddy/`).
- **Persistent data stays readable by its backup process (#775).** Every writing service documents volume ownership, file modes and directory modes. Deploy backups run inside the PHP container as the same `www-data` user as the media worker; private upload directories stay 700, archives 600 in an owner-only 700 directory. Database volumes keep their database user's ownership and engine-managed modes and are backed up by logical dumps. Apply the per-volume expectations for media, data/SQLite, backups, logs/sessions/share and Caddy keys in [operations](../operations.md#persistent-volume-ownership-and-modes-775); never widen private media permissions for a host backup user.
  - *Loop prevented:* private upload directories readable by the container user only blocked a host-mode pre-migration backup.

## 10. Setup order for a fresh project

1. Ask DevOps to provision the users `claude-bot`, `codex-bot`, `agy-bot`, `ollama-bot`, `mcr` and `basic-bot`, with tokens in `.env` and the project token restricted as in section 2.
2. Create the repo with default branch `develop` and the settings in section 1. Add `.gitignore` with `.claude/` and `.codex/` **before the first commit**.
3. Run `bin/gitea-bootstrap.sh --apply` for its labels, milestones and repo settings, then create the labels and milestones it does not manage (section 4).
4. Create **both** protection rules, `develop` and `main`, in the Gitea UI (Settings, Branches), because the script only PATCHes existing rules and aborts when one is missing. Then:
   - the PO session or human exports `GITEA_BOT_TOKEN` without printing it and runs `bin/gitea-bootstrap.sh --protection <stage> --decision <issue>` for both branches (stage 1 first, stage 2 once `ci.yml` exists);
   - the PO session or human checks both rules against section 3, using `GITEA_BOT_TOKEN` for repository settings;
   - read both rules back with the project token and compare them field by field with section 3.
5. Have DevOps prepare runner capacity and labels, then set the four repository routing variables from section 5 (for example `ci-heavy` and `ci-bigmem`). Set `CI_IMAGE_REGISTRY` to the host name of the registry that holds the job image. Confirm the pinned CI job image exists on every eligible runner host before setting `CI_JOB_IMAGE=true` ([Job image](../ci.md#job-image)); variables are not inherited from the starter.
6. Start the agents: the PO session with background watchers, `bin/agent-setup.sh` (hooks, graphify), PO-triggered reviews and Gitea auto-merge (#716); the optional review dispatcher is not operated today. Codex windows get the standing rules from #499.
7. Write the first decision issues for the process and link them from `AGENTS.md`.
8. Set the Actions variable `DEPLOY_REPOSITORY_URL` to the public HTTPS clone URL when the runners reach Gitea over a LAN or `http://` URL (`docs/cd.md`); otherwise every deploy stops at the freshness check.
