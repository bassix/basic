# Release

A release is one step (R-14-12, R-10-21; `plan/00-way-of-working.md`, Git Flow): the Product Owner tags `main`, `.gitea/workflows/release.yml` builds, rolls out to stage and creates the Gitea release. There are no release candidates, no rc tags, no approval comments and no approver variables.

When to cut, token pacing and the emergency hand-over: [`plan/00-way-of-working.md`, Weekly release train](../plan/00-way-of-working.md#weekly-release-train-1554). What may go directly on the release branch and when a hotfix is allowed: [`plan/00-way-of-working.md`, Git Flow](../plan/00-way-of-working.md#git-flow). This document holds the procedure.

## The day of a release

From the cut to the tag a release takes about one hour (#2611; at most 90 minutes for v3.8.0). That works because the code was tested before the cut, by the full run and by the build-outs.

| When | What |
|---|---|
| Monday evening | Set a test tag `vX.Y.0-test.1` on `develop` (`git tag -a`, then push the tag; it starts no workflow). The build-outs adopt it on a branch of their own and report the same evening or the next morning. Their findings go into `develop` as ordinary fixes. |
| Night | The nightly run tests everything on `develop`. |
| Tuesday morning | A red nightly run is repaired now, not at the release. After the repair start a manual run of `ci.yml` on `develop`. It does not cancel the run after a wave of merges, or the other way round, unless both test the same commit; then the run that is already under way is enough ([`docs/ci.md`](ci.md#after-a-wave-of-merges-2317)). |
| Tuesday, the cut | Steps 1 to 3 below. The pipeline of the release pull request takes minutes, because it names the full run instead of repeating it. Start no manual run and set no label `ci:full` elsewhere until it has ended: even a job that only names the run needs its runner for a moment, and a full run holds the heavy ones. |
| Right after | Steps 4 to 6. The times of the cut and of the tag stand on the release issue. |

**No second complete run beside a release run.** This holds for the full run of the cut, for a release pull request and for a hotfix (#3068). The five heavy runners take about 50 minutes for one complete run. A second one takes places from it: on 29 December 2026 a run on a branch cost v3.10.1 about 50 minutes. The jobs that close the release run would also stand behind the heavy jobs of the other one, because they use the same runners ([`CI_CLOSING_RUNS_ON`](ci.md#runners-and-container-conventions)). Ordinary pull requests may run beside it.

An upgrade note is part of the change it describes. A pull request that asks something of a build-out holds the complete note ([Release fragments](#release-fragments)), and its review tries the instructions. At the cut the notes are only assembled.

## The cut

For the starter only, before cutting a feature release X.Y.0, add `fixtures/demo/starter/content/version-X-Y.de.md` and its record in `set.json`. Write the German text first, then the other six languages. Add one photograph following the brief in `fixtures/demo/starter/media/brief.md` and translate its title, alternative text and caption. Corrections X.Y.Z with Z greater than zero get no post.

The starter publishes the post at 08:00 UTC on the day of the cut or at the time of the cut if it is earlier. Build-outs skip both the date change and the reminder. A missing German file leaves a `TODO(release)` in the test definition. Add missing content on `develop` before cutting again. Only the date in `fixtures/demo/starter/set.json` may change on the release branch.

`bin/release-prepare.sh vX.Y.0` does the following and then stops. It commits, pushes and opens nothing.

- It takes the newest commit of `develop` that has a green full run; the history of `develop` decides, not the number of the run. A run of another commit counts when that commit has the same tree (#3068), for example a run with the label `ci:full` on the pull request of a repair, when the squash commit holds exactly the files of its head. That is not always the tip. A commit whose newest full run is red is passed over. It names the runs that were not green and lists the commits that came after the cut. Those belong to the next release. `--run <id>` takes another run, `--dry-run` only shows the choice. When a revert brings back exactly an earlier state, the run of the earlier commit counts for the revert, and the state in between is never the cut, not even with `--run`. A revert among other changes is not recognised; look for it in the list of commits after the cut.
- It refuses a checkout with uncommitted changes or with untracked files among the changelog fragments, the upgrade notes, the test definitions or the two chapter folders, because the release would take them in and delete the fragments.
- It creates `release/vX.Y.0` at the commit of that run, assembles the changelog and the upgrade notes and updates the release table. A row that is missing in the table needs `--goal "<text>"`.
- It drafts `docs/qa/vX.Y.0.md` with every addition and change of the release, unless the cut has a test definition already.
- It writes the text of the pull request to `.cache/release/vX.Y.0/pull-request.md`, with the line `Full-Run: <address of the run>`. A text from an earlier preparation is kept as `pull-request.earlier-<n>.md`. The text also names full runs that were not green, newer ones and those of later commits, and jobs of the named one that did not run.

Open places are marked `TODO(release)`. `bin/pr-merge.sh` refuses a release that still has one.

### The full run of the cut

A full run is a nightly or a manual run of `ci.yml`, or the run of a pull request with the label `ci:full`, that has ended green, with a green job `Release · Proof`. That job checks inside the run that everything ran and succeeded. When the description of a release pull request names such a run and the head differs from its commit in release files only, the jobs that a release file cannot break end green, and the log of each names the run. Details and the list of jobs: [`docs/ci.md`, Release pull request](ci.md#release-pull-request-2611). `bin/pr-merge.sh` checks the run again, requires that it tested the cut or a commit with the same tree, and refuses it when a newer full run of one of these commits is red.

When one of these conditions fails, every job runs in full as before, and the merge refuses the named run. A release that names no run needs the proof in the newest run of its own pull request. Set the label `ci:full` to start such a run, and wait for its end. Neither the label nor green statuses are enough, because the jobs may have relied on a line that is gone.

## Steps

1. **Prepare.** The milestone and the coordination issue exist (`Release vX.Y.0`). Write the time of the cut on that issue. In a clean checkout run `bin/release-prepare.sh vX.Y.0`, described under [The cut](#the-cut). Fill in the places marked `TODO(release)`, commit, push `release/vX.Y.0` and open the pull request into `main` with the prepared text. Then assign the completed issues as described below. Without the command the same steps are done by hand: branch at the commit of the green full run, `bin/changelog-assemble.sh vX.Y.0` (#1075; `--dry-run` previews it; `changelog.d/_intro.md` is optional), the row in `plan/README.md` marked `released` with at most one other cut release `active` (#1286), `docs/qa/vX.Y.0.md` (`docs/qa/README.md`) and the line `Full-Run:` in the description. Themes and desired timing stay separate from the release table.
2. **The branch stays at its cut.** It receives release files only, and it is not rebased when `develop` moves on. When a defect must be repaired before the release, it goes into `develop` as a normal pull request. Then rebase the release branch onto that commit (`git push --force-with-lease`; the `release/*` protection must accept this push from the bots), start a manual run of `ci.yml` on `develop` and name that run in the description. Or remove the line `Full-Run:` and set the label `ci:full`, and the pull request runs everything itself. Assemble again when the repair brought new fragments, and rerun the affected cases of the test definition. A hotfix that reaches `main` after the cut asks for the same: `main` accepts only a head that contains it, so its back-merge into `develop` comes first and the release moves to a commit after it.
3. **Review and pipeline run at the same time.** Neither waits for the other. Complete [final verification](../plan/00-way-of-working.md#git-flow), then merge the tested branch into `main` by reviewed PR with a **merge commit**, never squash (#272). Include the `| Security-R | Test | Evidence |` mapping table under `## Security` and an `AI-Log: ai-log/<file>` footer pointing to the existing log in the release PR description. For Claude-authored release commits run `bin/ai-codex.sh review-pr <pr>`. For Codex-authored commits the independent Claude reviewer reads `bin/ai-claude-review.sh release-assignment <pr>` and posts with `bin/ai-claude-review.sh review-pr <pr> <head-sha> APPROVED <body-file>` after approval. Merge with `bin/pr-merge.sh <pr> <head-sha>`. Every PR into `main` keeps its existing approval and CI gates. Update local `main` (`git switch main && git pull --ff-only`).
4. `bin/release.sh vX.Y.Z` checks against `origin/main` after a fetch: local `main` equals `origin/main`; apart from the release issue “Release vX.Y.0”, no issue of milestone `vX.Y.0` is open (a release issue must exist, but may already be closed for a patch); the dated CHANGELOG section and `docs/qa/vX.Y.0.md` exist; the tag is new; and, for a minor release, the release table marks `vX.Y.0` as `released` with at most one other release `active`. It sets the annotated tag on `origin/main` and pushes it. `--dry-run` checks and prints commands without tagging.
5. Back-merge `main`, not the release branch, into `develop` (#295): branch `chore/<issue>-backmerge-vX.Y.Z` from `develop`, merge `origin/main` (`git merge --no-ff origin/main`), and open a PR as `codex-bot` to `develop` with a merge commit. This makes the release/hotfix merge on `main` an ancestor of `develop`. The index guard accepts changes to existing generated indexes on PRs to `develop` only when each changed index is byte-identical to its released copy on `origin/main`. Mechanically verified back-merges need green exact-head CI and no review round (#1554). Gitea's one-approval gate stays unchanged: the bot that did not open the PR posts a mechanical approval at once, with the evidence line `verified back-merge, CI only, #1554` and no model review. The PO posts it immediately as `claude-bot` with `bin/ai-claude-review.sh review-pr <n> <sha> APPROVED <file>`. Current `REQUEST_CHANGES` still blocks. Keep hand-resolved conflicts, affected paths and semantic resolution edits listed in the PR body for the record. Graph, tree, path and current-tip verification remain mandatory; `bin/pr-automerge.sh` schedules the merge commit ([agent operations](runbooks/agent-operations.md)).
6. When `DEPLOY_ENABLED_STAGE=true`, the release tag starts the `release` job in `release.yml`. It uses a socket-free runner with label `DEPLOY_RUNS_ON` (default `deploy`). The `deploy-stage` group queues runs without cancellation. With stage deployment disabled, only the notice job runs. The workflow lacks a pre-deploy image scan (`.gitea/workflows/release.yml:8–9`, #213).
   - Before any secret is written, it refuses a tag that is not `vX.Y.Z`, that does not point to the checked-out commit, or whose commit is not on `main`.
   - `bin/deploy.sh stage <sha>` builds images, backs up, migrates and adds missing base data while the previous release serves, then starts the new one and checks `/api/health` for version X.Y.Z and the first 12 commit characters. A red step restores the previous release and fails.
   - `bin/release-publish.sh vX.Y.Z <sha>` creates the Gitea release from the CHANGELOG section last. Earlier failure creates no release; a rerun reuses images, adds only missing migrations/seed data and leaves an existing release alone.
7. QA runs `docs/qa/vX.Y.0.md` on stage and files findings. The stakeholder accepts the visible release once; the Product Owner records the acceptance in the release issue and closes it. Defects go into `develop` for the next release unless they meet the hotfix rule below.

After step 6 publishes the tagged release, before closing its issue, the PO posts the build-out release notice there: tag, full commit, relevant upgrade notes, known red build-out checks and hotfix/train classification of reported defects. Build-outs record adoption results there; [Working with the starter's Product Owner](../plan/40-starter/41-build-out.md#working-with-the-starters-product-owner) defines the durable communication route. This also applies to patch releases.

## Publish on GitHub

GitHub (<https://github.com/bassix/basic>) receives the released versions: one commit and one tag for each, without the history of our repository. That history names our servers, and its issue numbers would link to unrelated issues on GitHub. Only the starter has this step; a project built on it does not. It comes after step 6, once Stage runs the release. The owner of the GitHub repository does it, or a person with the right to push there.

### The first publication

It happens once. The repository on GitHub exists, is empty and is **private**, and it stays private until step 5.

1. Build the tree of the release in the checkout of the starter. The command copies files and sends nothing. It stops when a private name, address, file or secret is still in the tree, and when it cannot read a file. Fix a finding in the source on `develop`, never in the exported tree. It lists the pictures, fonts and films it can only search as bytes: a person looks at each one that is new.

   ```bash
   bin/public-export.sh vX.Y.Z ../basic-public-tree --names <private list of names> > ../basic-public-pictures.txt
   ```

2. Make a new repository from the tree, with one commit and one tag. The directory MUST NOT exist before, because a file that already lies there would be published with the rest. Name and mail address of the author become public, so look at them first.

   ```bash
   git init -b main ../basic-public-vX.Y.Z
   cp -R ../basic-public-tree/. ../basic-public-vX.Y.Z/
   git -C ../basic-public-vX.Y.Z add -A --force
   git -C ../basic-public-vX.Y.Z config user.name && git -C ../basic-public-vX.Y.Z config user.email
   bin/public-export.sh --verify vX.Y.Z ../basic-public-vX.Y.Z --names <private list of names>
   git -C ../basic-public-vX.Y.Z commit -m "basic vX.Y.Z"
   bin/public-export.sh --verify vX.Y.Z ../basic-public-vX.Y.Z HEAD --names <private list of names>
   git -C ../basic-public-vX.Y.Z tag -a vX.Y.Z -m "basic vX.Y.Z"
   git -C ../basic-public-vX.Y.Z log --oneline --all
   ```

   `--force` takes the files a rule in `.gitignore` would leave out. `--verify` does not trust the exported directory, because something may have come into it. It exports the tag once more for itself, with all checks, and compares path, mode and content of every file, first of what is staged and then of the commit. When it reports a difference, nothing is pushed: begin again in a new directory. The log MUST show exactly one commit. Never add GitHub as a remote to the checkout of the starter: one wrong push there would publish the whole history.

3. Push `main` and the tag to the private repository, then look at it signed in as the owner: the README, one picture, the tag. Clone it into an empty directory and start it as the README says.

   ```bash
   git -C ../basic-public-vX.Y.Z remote add origin git@github.com:bassix/basic.git
   git -C ../basic-public-vX.Y.Z push origin main vX.Y.Z
   ```

4. The repository MUST NOT become public before both conditions are met. Record both in the release issue.
   - Both live build-outs run this release or a later one, and each has said so there. A site should not run an older version while everybody can read what the new one repairs.
   - The stakeholder has given an explicit yes to this publication, after that. An earlier yes to the plan is not enough, and nobody else can give it.
5. The owner makes the repository public in its settings on GitHub. Set up the following at once, because a private repository of a personal account cannot have it: first the private form for reporting a weakness, then the protection of `main` and of the tags `v*`, the search for secrets in pushes, and Actions with a token that may only read.
6. Look at the repository without being signed in. The link in [SECURITY.md](../SECURITY.md) MUST lead to the private form (GitHub asks for a sign-in). Tell people the address only after that. What was public once counts as published, even if the repository is made private again.

### Every later release

1. Build the tree and look at the new pictures as for [the first publication](#the-first-publication), into an empty directory.

2. Put the tree on top of the last published release, again in a directory that did not exist before. The clone brings the history but no files, and `read-tree --empty` forgets the files of the last release.

   ```bash
   git clone --no-checkout git@github.com:bassix/basic.git ../basic-public-vX.Y.Z
   git -C ../basic-public-vX.Y.Z read-tree --empty
   cp -R ../basic-public-tree/. ../basic-public-vX.Y.Z/
   git -C ../basic-public-vX.Y.Z add -A --force
   git -C ../basic-public-vX.Y.Z status --short
   bin/public-export.sh --verify vX.Y.Z ../basic-public-vX.Y.Z --names <private list of names>
   ```

   The releases MUST form one line of commits, each on top of the one before. Projects update by a merge, and that needs the release they started from as an ancestor of the new one. Never rewrite `main` or move a tag there.

3. Commit as `basic vX.Y.Z` with one sentence about the release. Run `--verify` once more with `HEAD` after the checkout, then set the annotated tag `vX.Y.Z` and push both. People whose pull request is part of the release are named with `Co-Authored-By`. The message and the release notes on GitHub MUST NOT contain a number such as `#1234`, because GitHub would link it to one of its own issues. Take the notes from the section of `CHANGELOG.md` without the numbers in parentheses:

   ```bash
   awk '/^## \[X.Y.Z\]/ {on=1; next} /^## \[/ {on=0} on' CHANGELOG.md | perl -pe 's/ ?\((?:#\d+(?:, )?)+\)//g; s/#(\d+)/issue $1/g'
   ```

4. Look at the repository without being signed in: the README, one picture, the tag, the check on the last pull request. Clone it into an empty directory and start it as the README says.

Pull requests on GitHub are never merged there. Carry an accepted one over with its author (`git am` or `--author`), let it pass our pipeline and review, and close it with the version that holds it ([CONTRIBUTING.md](../CONTRIBUTING.md#how-a-contribution-gets-into-a-release)).

## Closed security holes

Whoever reads what a version closes also reads what an older version lacks. Until every known live installation runs the version **and** has said so in the release issue, a closed hole MUST stay general wherever the release speaks of it: changelog and its fragments, upgrade notes, release notes in Gitea and on GitHub, the release table, and titles of commits and pull requests.

- **Changelog:** one general sentence for each group with the issue numbers, for example “Security holes are closed. Install this version soon (#1234).” or “Backup, migration and deployment are more reliable (#1234, #1235).” Name no place, no way to use the hole and no former behaviour.
- **Upgrade notes:** what to do and how to verify it. Do not say what an earlier version did wrong.
- **What an operator has to know at once** goes to the known build-outs directly and privately, through the Product Owner.

The Product Owner keeps the list of the known live installations. When all of them have answered, details may be added: as an entry `<issue>.security.md` or `<issue>.fixed.md` in the **next** release that names the version which closed the hole. A published section of `CHANGELOG.md` stays as it is. The reviewer of a release pull request checks this rule in the assembled section.

## Release fragments

For a change requiring upgrade steps, pair `changelog.d/<issue>.upgrade.md` with [the full note](../upgrading.d/README.md) for the same issue. An upgrade note names every moved file that a project may import. The existing fragment check warns on missing pairs or direct history edits and fails in strict mode.

Add chapters to `docs/extension-points/` or `docs/api/topics/` as `<slug>.md` with one title on the first line. Leave both generated `index.md` files untouched. On PRs to `develop`, Docs checks chapter links and rejects changes to existing indexes relative to the merge base. Browse the chapter directories for additions since the last release.

Only the release assembler refreshes the indexes. On `release/*`, `hotfix/*` and `main` heads, Docs compares each index byte for byte with the output of `bin/chapter-index.sh`.

For minor and hotfix cuts, preview `bin/changelog-assemble.sh vX.Y.Z --dry-run` and then run it without the flag. Alongside the changelog it prepends a dated section below the title in [UPGRADING.md](../UPGRADING.md) when there are notes, removes the consumed fragments and rebuilds the [extension index](extension-points/index.md) and [API index](api/topics/index.md). Include all outputs and deletions in the release commit.

## Assign completed issues at branch cut

With local tags current, run `bin/release-assign.sh vX.Y.0` on the newly cut branch. It finds the commit at which the last release was cut (the newest reachable stable `vX.Y.Z` tag, including patches), lists the issues closed after that commit through the Gitea API, and changes nothing by default. The tag itself is no border, because issues are closed between a cut and its tag as well. An issue that was closed after the new cut and that a later commit names is finished in the next release; the script leaves it out and says so, and the next release finds it. An issue in the milestone of a released version stays there, unless only the commits of this release name it. Pull requests and open issues are excluded. Check the preview against the merged scope, then run `bin/release-assign.sh vX.Y.0 --apply` to PATCH only differing issue milestones. The target milestone must already exist; a missing stable tag or milestone aborts. API calls use the standard `bin/lib/common.sh` configuration and credentials.

Do this at the cut, and again after a rebase onto a later commit, so issues whose repair joined the release are assigned. Open work stays in `backlog`; the release coordination issue is the only permitted open issue in the release milestone. Thus `bin/release.sh` check (b) holds by construction. Fix issues of the release must be closed before tagging; checks (b) and (g) remain unchanged.

## Hotfixes

When a hotfix is allowed: [`plan/00-way-of-working.md`, Git Flow](../plan/00-way-of-working.md#git-flow). Branch `hotfix/<issue>-<short-name>` from `main`, keep the fix focused, assemble its patch CHANGELOG section, and merge into `main` by reviewed PR with a merge commit under the unchanged approval and CI gates. Merge with `bin/pr-merge.sh <pr> <head-sha>`: it writes the title `Merge branch 'hotfix/<issue>-<short-name>'` itself, whatever the pull request is called, and refuses every head branch that is neither `hotfix/<issue>-<short-name>` nor `release/vX.Y.Z`. Tag `vX.Y.Z` with `bin/release.sh`, then back-merge `main` into `develop` as in step 5. `bin/pr-merge.sh` tidies nothing after a merge into `main`, because the tag is due; run `make tidy` when the tag is set.

**The complete run of a hotfix (#3068).** Every job of its pull request runs in full. When a complete run has tested exactly the same files already, name it in the description (`Full-Run: <address of the run>`), as for a release; here not even a release file may differ. That saves the second run when a hotfix waits for another one: start `ci.yml` by hand on its branch meanwhile, with the state of the other hotfix merged in, and name that run once the pull request holds the same files. `bin/pr-merge.sh` asks for the evidence in both cases: the named run, or a green `Release · Proof` in the newest run of the pull request on its head. Green statuses alone are not enough.

The review of a back-merge accepts a commit on `main` when it is a merge of two parents and has this title or the release tag `vX.Y.Z`, annotated and on exactly this commit of the server (#2611). When it refuses, it names the commit:

- A merge with another title, not tagged yet: finish the release first. `bin/release.sh vX.Y.Z` sets the tag after its own checks. Then start the review again. Never set a tag only for this check.
- A commit that went to `main` without a pull request, or a merge that belongs to no release: no title and no tag repairs it. Stop and let the Product Owner decide on the release issue. The history of `main` is not rewritten.

Tags `vX.Y.Z-test.N` (step 41) are filtered twice (`tags-ignore` and a job condition) and trigger nothing. The CI evidence is the green pull request that brought the tag commit to `main` (branch protection); the workflow runs no CI of its own and therefore refuses a commit that is not on `main`.

## What a human sets up, once

| Kind | Name | Purpose |
| --- | --- | --- |
| Variable | `DEPLOY_ENABLED_STAGE`, `DEPLOY_STACK_STAGE`, `DEPLOY_NGINX_PORT_STAGE`, `DEPLOY_CADDY_PORT_STAGE` | Opt-in (`true`) and own stack and ports of the stage target; without the opt-in the release job is skipped (docs/cd.md, #1033) |
| Variable | `DEPLOY_BASSLAB_PATH_STAGE`, `DEPLOY_BASSLAB_URL_STAGE` | Stage directory (ends in the stack name) and HTTPS origin |
| Variable | `DEPLOY_BASSLAB_HOST`, `_PORT`, `_USER`, `_KEEP` | As for `cd.yml` |
| Secret | `DEPLOY_SSH_PRIVATE_KEY`, `DEPLOY_KNOWN_HOSTS` | As for `cd.yml`; only the step "SSH files" reads them |

No configuration is set per release. The stakeholder reviews the visible release and confirms weekly planning.

## Stage mail configuration

Check the following Stage settings privately before deployment.

| Key | Stage value |
| --- | --- |
| `MAILER_MAILBOX` | `Default`: the smtp4dev mailbox that receives all mail and that the web UI opens |
| `MAILER_IMAP_PORT` | `20227`: Stage's own port block. Without it the `.env.dist` default (Dev's `10227`) applies and the `mailer` container cannot bind it, so the deploy fails and rolls back |
| `MAILER_IMAP_USER`, `MAILER_IMAP_PASSWORD` | Select that mailbox over IMAP (host loopback 20227). Check that they are still set |
| `MAILER_DSN` | Any value: staging forces `smtp://mailer:1025` for `php` and `worker` ([docker.md](docker.md#mail-sink-smtp4dev)) |

smtp4dev keeps messages in memory only, so mail disappears when the `mailer` container is recreated, for example by the deploy; the application's own outbox evidence stays on the persistent `mail` volume. A same-SHA rerun of the deploy recreates `php`, and nginx finds the new container without a restart (`docker/nginx/default.conf`).
