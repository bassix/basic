# Agent operations

For a factory freeze, follow the [stop switch rule](../../plan/00-way-of-working.md#coordination-between-lanes-499).

Run commands from a trusted checkout of `basic`, with `jq`, `curl`, Git, Claude and Codex already installed. Supply `GITEA_URL`, `GITEA_OWNER`, `GITEA_REPO`, `GITEA_TOKEN_CODEX` (codex-bot), and `GITEA_TOKEN_CLAUDE` (claude-bot) through the process environment or your secret manager. The legacy environment variable `GITEA_TOKEN` may supply claude-bot instead. Tokens need repository/issue access and `read:user`; the bots must not be administrators. Never use the stakeholder's tea login or paste tokens in commands or logs. Automation reads tokens only from the environment, never `.env`.

The admin override is for the human admin. The project token `GITEA_BOT_TOKEN` is for this repository's own settings (Actions variables and secrets, runner variables, branch protection; decided 2026-12-02: each project sets its own Gitea settings). The PO session or human may use the project token for repository settings; Codex and sub-agents MUST NOT receive or use it. Codex and sub-agents never use an instance admin token. Nobody merges past the approval or status gate.

| Token | Identity and reach | Use |
|---|---|---|
| `GITEA_TOKEN*` | Separate review and author bots, without repository admin | Agent issues, PRs and reviews |
| `GITEA_BOT_TOKEN` | `basic-bot`, repository admin on this project only; scopes `write:repository`, `read:organization`, `read:user` | Repository settings by the PO session or human; stored in `.env`, exported explicitly for bootstrap; Codex and sub-agents MUST NOT receive or use it |

Other repositories, users, organisations and global runners are instance scope: ask DevOps.
The instance admin token is retired. Rename the old `.env` key `GITEA_ADMIN_TOKEN` to `GITEA_BOT_TOKEN` and use the project bot token from DevOps ([upgrade instructions](../../UPGRADING.md#project-gitea-token-1989)). The old key is accepted with a warning for one release; these scripts keep repository scope.

## Review independence and routing

Use [Roles](../../plan/00-way-of-working.md#roles) for independence, the fallback and take-overs, [Definition of done](../../plan/00-way-of-working.md#definition-of-done) for review scope and rounds, and [the review prompt](../../.agents/codex/review-pr.md) for blockers. Record the reviewer session and model, author model, full head SHA and any fallback reason. Identify the actual reviewer separately from the publishing account. See [wrapper differences](../tooling.md#wrappers-for-codex-and-ollama).

**Current operation:** no review dispatcher runs. The PO session starts every review. Normally a Claude PR gets `bin/ai-codex.sh review-pr <nr>`; a fresh Claude reviewer of a Codex PR files the verdict with `bin/ai-claude-review.sh review-pr`. `AI_REVIEW_FALLBACK_FROM` records the unavailable primary in those wrappers; it does not disable their author guards. For a separate Codex review of a Codex-authored PR into `develop`, the PO session or lane script explicitly starts `bin/review-independent.sh <nr> fallback codex-session policy-1639`. This policy route starts a new native Codex session, never resumes an author session, and publishes its own verdict through the existing trusted publisher; it is not provider unavailability. Never post directly to the reviews API to bypass a wrapper refusal. A release PR to `main` gets an independent review by a strong model. `bin/review-dispatch.sh` and `bin/review-independent.sh` are optional tools: their executor and fallback mechanics below apply only when explicitly started, not to every permitted manual reviewer. `MCR_APPROVERS` and `AI_REVIEW_HUMAN_APPROVERS` name humans only, never bots.

### agy as author (#2298)

For assigned Gemini work, set `GIT_AUTHOR_NAME` and `GIT_COMMITTER_NAME` to `agy-bot` and `GIT_AUTHOR_EMAIL` and `GIT_COMMITTER_EMAIL` to its registered address. Use `GITEA_TOKEN_AGY` to open the PR and comment. The PO assigns an independent Codex or Claude reviewer using the wrappers above. Dispatch defaults to Codex. For the two-stage MCR route, register the actual Gemini model and session as `agy-cli` on the exact head. agy cannot review its own work.

### agy as reviewer (#2994)

The PO may assign a fresh Gemini reviewer to an open feature or fix PR into `develop`. Supply `GITEA_TOKEN_AGY` for the non-admin `agy-bot` through the environment. Run `bin/ai-agy-review.sh review-pr <nr> <head-sha> <APPROVED|REQUEST_CHANGES> <body-file>` with the full SHA and the same blocker IDs and evidence as a Claude review. The wrapper checks every commit and the opener. Only `codex` and `claude` qualify as the source model. For any other result, including `unknown` or `mixed`, agy cannot establish independence, so ask Codex or Claude to review instead. For agy eligibility, co-author trailers naming agy, Gemini or Antigravity count regardless of case. Keep releases, hotfixes, back-merges and reviews into `main` with Codex and Claude.

agy cannot run tests or merge. Dispatch reuses a current approval. For paths in `bin/lib/agy-sensitive.json`, including either side of a rename, or if the policy or paths are unreadable, obtain a second approval from Codex or Claude on the same head. This includes `.env` files at any depth, `bin/check/`, `bin/tests/`, `.gitea/`, Git hooks and test runner and linter configuration. Dispatch uses the usual independent route for that review. The separate MCR stages still apply. A current request for changes from anyone blocks scheduling. A later comment by that reviewer leaves the objection in force. Use `bin/pr-automerge.sh <nr>` only with green CI and tests on the approved head.

After merge the PO adds `agy-bot` to the approvers for `develop` only, leaves it off all merge lists and records the check of the first ten verdicts on #2994.

### Compare a local GPU assessment with the primary review (#2229)

The PO can run an independent local comparison alongside the primary review on an open PR into `develop`. From the trusted checkout, record the source authors for this head with the existing `register-author` command below. Verify the contributors, including delegated tasks, before recording `"source_provenance": {"includes_delegations": true, "local_ai_contributed": false}` in the private allocation. The source authors and the local reviewer must be independent.

Set `AI_REVIEW_LOCAL_SSH` to the GPU operator’s SSH alias, `AI_REVIEW_LOCAL_BASE_URL` to the GPU’s HTTPS inference endpoint ending in `/v1` (loopback or a private literal IP), and `AI_REVIEW_LOCAL_MODEL` to the served model ID. The GPU operator installs the service CA certificate in `~/services/local-agent/review-ca.pem` (operator-owned regular file, writable only by its owner). The listener certificate must include the configured IP in its subject alternative names. With only HTTP available, the comparison stops before sending review material or using the GPU credential. The GPU operator’s credential stays on the GPU machine. The existing non-author Gitea publisher posts the issue comment.

```sh
bin/review-independent.sh 123 local-review comparison
```

The host reads the issue, discussion and immutable diff. Fresh local calls plan the review, inspect the slices and verify the combined findings. The linked work issue gets one clearly marked comparison per head with the model, run and concrete findings. The AI journal records the linked stages and measured usage. An existing approval, objection or pending review is preserved. For decision authority see [Roles](../../plan/00-way-of-working.md#roles).

## Working safely across lanes (#1554)

- One PR has one author model; mixed-author PRs stay refused, including mechanical formatter or CI-fix commits by another model. The only exceptions are verified `chore/*-backmerge-v*` back-merges and, from v3.5.2, verified `starter/update-v*` updates (#1995; see [UPGRADING](../../UPGRADING.md#finish-the-update-pr)). Cherry-picks retain their original author. Split a package that needs multiple models into one PR per model.
- A lead commits Codex-developed work as `codex-bot` only when Codex wrote it; the lead never commits its own edits under that identity.
- Send Gitea titles, descriptions, comments and reviews through files; never put Markdown containing backticks or `$` in double-quoted shell strings, where the shell executes substitutions.
- Never use `git stash` in shared worktrees; preserve unfinished work with a WIP commit on its issue branch.
- Run each native stack on its own port block through a temporary environment copy; never kill another lane's processes to free a port, and remove the copy and your own processes afterwards.

For acceptance of an unmerged branch, use its worktree and an isolated stack with its own ports and environment, following [stack selection](../docker.md#start-and-build). The main checkout stays on `develop`; these instructions grant no detached-main demonstration exception. Showing existing data on the only local stack needs a PO decision on checkout ownership, locking, a verified database backup, private environment backup, refresh/migrations and the tested way back before switching that checkout.

If CI fails for a reason outside the change, read the log, name the cause in one PR line and rerun the failed run on the same head. Timeouts, runner load, transport errors or a missing job image are evidence to investigate, not reasons to push: a push dismisses the approval. If the same failure repeats, report a defect to the starter or the symptom to DevOps rather than rerunning indefinitely.

For the back-merge exception see [Git Flow](../../plan/00-way-of-working.md#git-flow) and [`docs/release.md`](../release.md) step 5. Codex, Claude and auto-merge use the same verification. A `chore/<issue>-backmerge-v*` PR into `develop` must contain exactly one new two-parent merge of the current origin/develop and origin/main tips. Every incoming main first-parent commit must be a two-parent release/hotfix merge; the API commit set must match the fetched graph. Clean merges retain the automatic-tree and binary-patch checks of #743. For hand-resolved conflicts, edits must be confined to Git-reported conflict paths and to paths that main or develop changed since the merge-base (semantic resolution edits; other existing files and new files are refused). Keep hand-resolved conflicts, affected paths and semantic resolution edits listed in the PR body for the record. Mechanical verification of the resolution diff remains mandatory. Extra commits, shallow history, stale tips, unreadable evidence and mismatches fail closed. After verification and green CI on the exact head, `bin/pr-automerge.sh` schedules `Do=merge` with `merge_title_field` set to `Merge branch 'main' into develop`. Without an approval it prints the mechanical approval command as an info hint, posts no review and still schedules as before; Gitea's native gate remains final. No human merge or admin override is required.

Starter update reviews (#1995) use the ordinary independent model review, with a narrower author set after verification. A stable `starter/update-vX.Y.Z` PR into `develop` must adopt the head lock's release in a two-parent merge on its first-parent line. The second parent must equal the trusted tag commit and match `upstreamCommit` when present. The [original branch name](../build-out-guide.md) may stay if the first merge adopted that earlier tag and recorded its tag and commit in the lock. That commit must be new to the PR and an ancestor of the current release. The trusted checkout supplies the build-out's starter source through its configured `upstream` remote, as used by `starter-update.sh`. The guard resolves the tag there with `git ls-remote` (dereferencing annotated tags), never from a local tag; a missing or unreachable source refuses the exception. The fetched PR head and complete API commit set must match the Git graph. Only PR commits not reachable from the tag decide authorship, including the merge itself and all new build-out commits before and after it; the opener alone does not determine the reviewer. Conflicted paths, semantic edits and the diff from the automatic merge tree to each adoption merge tree accompany both review prompts, oldest adoption first. Failed proof refuses review. New work by multiple bots still blocks the ordinary model route, and target or branch changes are rechecked before publication. This does not grant the CI-only back-merge approval, change auto-merge eligibility or relax exact-head review, CI or any rule for `main`.

For current [branch protection](../ci.md#branch-protection-and-merge-style) see the [setup table](../setup/git-gitea.md#3-branch-protection).

`bin/pr-merge.sh` reverifies starter update evidence, then reads the PR immediately before the merge POST and compares its head SHA, target and source branch with the verified values; no network call runs between that read and the POST. Gitea binds the merge to `head_commit_id`, but a client cannot lock the PR target: a residual retarget window remains. [Branch protection](../ci.md#branch-protection-and-merge-style) covers that window. The starter update exception never applies to `main`. After the POST, the script reads the PR again and checks the merged target. If it differs, the script exits nonzero with an `URGENT` message naming the PR, actual and verified targets and merge commit. The operator must revert that merge immediately; the script stops before local sync and tidy.

The trusted launcher records source model allocation once for each final head, before handing the PR off. This is host provenance, not stakeholder approval and never parsed from a PR body. For native Codex authors use the actual session UUID and model from `turn_context`; `claude-cli` allocations use the host's actual Claude session/model evidence; for collaboration-tool authors preserve the actual opaque task reference and explicit spawn allocation. Include every contributing source author. Example host file (private, outside Git):

```json
{"pr":123,"head":"FULL_40_CHARACTER_HEAD","source":"trusted launcher allocation; decision 499/25037","authors":[{"provider":"codex-collaboration","model":"gpt-6-astra","session":"/root/actual_source_agent"}]}
```

```sh
bin/review-independent.sh register-author /private/path/author-allocation.json
# Only for the specifically identified obsolete unavailable-Claude reservation:
bin/review-independent.sh release-manual 123 FULL_HEAD_SHA COMMENT_ID unavailable-claude
```

`register-author` is invoked by the launcher after its agent reports the frozen head, not by the stakeholder. Each new head needs a new allocation. Do not recreate a permanent human-only manual reservation. Reserve a head only while an actual independent review job owns it. `release-manual` binds the exact comment ID and unchanged body; other reservations and active issue locks remain effective. Missing legacy metadata is never invented; existing legitimate human approvals do not need an invented model identity.

Hotfix reviews into `main` keep the normal route. For same-repository `release/vX.Y.Z` branches into `main`, the wrappers verify the release-only diff from the fetched merge base with `origin/develop` and require current `origin/main` ancestry. Only the linear release commits and opener determine the other vendor. Unverified releases stop. See [release step 3](../release.md#steps).

The `codex-session policy-1639` route requires a Codex opener, every source commit attributed to Codex, no Claude or agy attribution, and target `develop` at review and merge. It prefers a different available model from the configured review class (`gpt-6.1-terra`, `gpt-6.1-sol`, `gpt-6-astra`) when every author model belongs to that class. It never selects a smaller catalog model as an alternative; if no comparable different model is configured and available, it uses an available author model in a new session. When registered authors used both `gpt-6.2-astra` and models from that class, a fresh `gpt-6.2-astra` session can review all of their work. If it is unavailable the mixed allocation stays blocked. An unclassified author model is comparable only with itself. The reviewer session must differ from every registered author session. This route also reviews heads without an author registration and says so in the review, without inventing author provenance. The existing separate publisher account (`claude-bot` for a Codex-authored PR) publishes the review; its text names the real Codex reviewer model and native session. Known author models and sessions are named alongside the actual reviewer model, native session, full head SHA and reason `separate Codex session (#1639)`. Its host receipt uses the same exact-head publisher and merge checks as fallback approval. Provider-unavailability routes still require a registered author allocation and a different concrete model.

The executor selects `gpt-6.1-terra`, then `gpt-6.1-sol`, then `gpt-6-astra` from the installed native catalog, excluding all source models and (for MCR approval) the technical model, except for the explicit policy route above. It chooses the highest supported reasoning effort and verifies actual model, effort, fresh session and read-only sandbox from native session metadata. It runs in an empty directory with isolated HOME/CODEX_HOME, only native Codex authentication, no inherited environment credentials, user/project configuration, MCP, hooks, skills or resumed context. Shell, execution, browser, computer, apps, plugins and delegation tools are disabled; any tool activity invalidates the result. The complete scrubbed diff and acceptance criteria arrive via stdin. Diff, changed paths and source commits come from verified immutable head/base Git objects in a private bare store, with inherited Git context removed and no checkout, hooks, external diff or text conversion. Gitea commit identities are fetched by immutable SHA and verified; mutable PR diff/files/commits responses never authorize review or merge. The executor requires develop at both publication boundaries. Approval and MCR technical receipts must match the merge snapshot's effective merge base; ordinary develop advancement with that merge base unchanged keeps the approval valid. An oversized input is rejected, never silently truncated. Native authentication files and private rollout data are removed after the call; only redacted receipts persist under `.cache/review-dispatch/`. Execution evidence is saved before publication; after a lost API response the next pass reconciles only the identical native head/publisher/body/event, without another model run. See [official non-interactive mode documentation](https://learn.chatgpt.com/docs/non-interactive-mode); installed CLI capabilities and native execution metadata remain authoritative.

1. Enable fallback (default) and perform one observation:

   ```sh
   export AI_REVIEW_FALLBACK=on
   bin/review-dispatch.sh once
   ```

   Expected: eligible PRs receive one formal bot review per head unless the agy rule requires a second approval. Claude-authored PRs go to Codex; Codex-authored PRs go to Claude. Opener logins `claude-bot`, `codex-bot` and `agy-bot` count alongside commits. The committer and co-author trailers both count (#463). Unknown human-authored commits default to Codex. MCR means a non-empty set of changed files entirely under `mcr/**` (including previous paths on renames); labels do not affect routing; it normally goes to a fresh Codex (#439). Both reviewers start without a resumed session. Genuine primary unavailability invokes `bin/review-independent.sh`: a fresh native Codex session on a different concrete model from every registered source author. Unknown author identity fails closed; the trusted launcher supplies it without asking the stakeholder. Normal Claude/Codex routing and its existing author guards remain intact. A posted REQUEST_CHANGES/H3 is a verdict, not unavailability. The independent verdict names its actual model, native session, requested model, reasoning effort, exact head and reason. The separate non-admin publisher account does not imply Claude execution. Security/data changes retain the original-model follow-up. MCR gets a fresh technical reviewer and a separate designated approver on another concrete model and session; both differ from the source author. The technical APPROVED result is COMMENT only; REQUEST_CHANGES stays a formal rejection. Only the designated formal approval permits scheduling. Existing authorized human source approvals remain valid; a human can fill the designated MCR role only after a separate current independent technical review. Missing, stale, dismissed or same-role technical evidence never qualifies.

   Reviewer exit codes: `0` is APPROVED, `3` is posted REQUEST_CHANGES, `4` is posted H3, `5` is an author/policy guard refusal, `6` is explicit unavailability; other failures are errors. Guard refusal always wins over output markers: skip the head, log `PO action: guard refusal`, and write `PR-SHA.guard`; never fall back. A trusted exact-head author registration or explicit obsolete-reservation transfer clears that head's flag; active issue locks still win. Unavailability recognizes anchored provider messages `usage limit`, `rate limit`, `quota exceeded`, `API refusal` / `API refused`, `REVIEWER_UNAVAILABLE`, and the actual `You've hit your weekly limit · resets …` envelope. Generic wrapper errors cannot promote text to provider unavailability. Generic errors, malformed verdicts and other refusals never trigger fallback without those markers. Provider words quoted in valid verdicts or Codex tool output are ordinary review content, never unavailability.

   Arbitrary Claude CLI failures are normalized to errors; only the review adapter's explicit exit 6 means unavailability. Claude has a portable process-group watchdog: `AI_CLAUDE_REVIEW_TIMEOUT` defaults to 1800 seconds; timeout or a missing executable is unavailability. Claude output must start with exactly `APPROVED` or `REQUEST_CHANGES` and contain a `Blocker IDs:` line consistent with that verdict. Invalid output is a failed review, never approval. Reviewer failures persist a count and next retry epoch in `PR-SHA.failure`: 60 seconds, doubling to a 3600-second cap. A successful review clears failure state; a new head starts fresh.

   Codex lanes (#1438/#1554/#1632): development roles (`develop`, `draft`) take one lock per canonical worktree under `<main copy>/.cache/codex-worktrees/<sha256-path>.lock` (override the directory with `AI_CODEX_LOCK_ROOT`). Two runs in the same worktree wait; different worktrees proceed independently. See [Parallel work](../../plan/00-way-of-working.md#parallel-work-1554). `AI_CODEX_LOCK_SLOTS` is only an optional hardware safety ceiling for development runs: default 12, any positive override, or 0 to disable. Before launch the resource gate also counts native `codex exec` processes across all projects on the machine; at the ceiling a development run waits. Its per-main-copy capacity locks are `.cache/codex.lock[.N]` (override the base with `AI_CODEX_LOCK`). A host-wide admission guard and pending-start reservations under `/tmp/basic-codex-admission/capacity[.N]` coordinate launches across repository roots; `AI_CODEX_HOST_LOCK_ROOT` is reserved for isolated tests. Native executions and reservations whose groups are not yet represented by a native execution consume capacity, avoiding double-counting after startup.

   Reviews (`review`, `review-pr`, and `bin/review-independent.sh`) retain the single separate lane `.cache/codex-review.lock` (override `AI_CODEX_REVIEW_LOCK`). Formal reviews create temporary worktrees, so per-worktree locking would let concurrent reviews bypass serialization; retaining the lane also keeps reviews independent of development capacity. A lock is reclaimed, with one log line, only after both its wrapper PID and published worker process group exit. Before executing Codex, the worker publishes its group under each acquisition guard and verifies that the wrapper still owns every lock; a wrapper killed before publication cannot leave a worker starting under a reclaimed lock. Surviving workers and tools retain exclusivity after wrapper SIGKILL. A live, missing or malformed owner is never removed automatically. Busy locks wait up to `AI_CODEX_LOCK_WAIT` (2400 s), polling every `AI_CODEX_LOCK_POLL` (30 s); timeout releases any worktree lock already acquired. Python 3 advisory guards serialize acquisition and stale cleanup; the OS releases the guard on process exit. The empty `*.guard` files persist and are not held slots; never remove them while wrappers are active. `AI_CODEX_LOCK_HELD=1` is reserved for a caller holding all required locks.

   Resource admission (#1632) lives in `bin/lib/resource-gate.sh`, not in agent scheduling rules. Make targets delegate to the guarded bin wrappers: each check job, Yarn command (including Jest, builds and E2E), PHP quality/test step, Compose build, Visual dependency/build/browser step and conformance step checks resources before starting. Native public and admin compilation startups have separate checks in `bin/dev-native.sh`. `bin/docker-up.sh` checks again before starting development containers; container entrypoints and package manifests never call the gate. Container images and Compose overlays need no gate files or resource overrides. Codex checks at startup and again after acquiring its locks, before the model process. A missing, failing or malformed probe emits one warning line per metric while every successfully measured limit remains enforced. The gate writes no files, reads no environment file and never prints process arguments. It samples resources; it does not reserve CPU or RAM or stop work already running.

   The following environment overrides and their defaults are defined together in `resource_gate_config`; GB means GiB (1024³ bytes). CPU waits at or above the threshold; memory and disk wait below their floors.

   The resource gate protects developer machines and never waits in CI (`CI=true` or `GITEA_ACTIONS=true`), unless `RESOURCE_GATE_IN_CI=1` explicitly enables it for tests; runner infrastructure controls CI capacity.

   | Variable | Default | Meaning |
   |---|---|---|
   | `RESOURCE_GATE_DISABLED` | `0` | Set to `1` to disable resource admission, sampling, waits, warnings and optional Codex capacity limits; worktree and review locks remain active |
   | `RESOURCE_GATE_IN_CI` | `0` | Set to `1` to exercise resource admission in CI tests; `CI=true` or `GITEA_ACTIONS=true` otherwise bypasses the gate |
   | `RESOURCE_GATE_LOAD_PER_CORE` | `1.5` | One-minute load per logical core: 24 on 16 cores |
   | `RESOURCE_GATE_MIN_MEMORY_GB` | `8` | Minimum available memory (macOS: kernel-estimated headroom); `warn` waits below twice this floor (16 GB); `critical` always waits |
   | `RESOURCE_GATE_MIN_DISK_GB` | `50` | Minimum free space on the checkout's filesystem |
   | `RESOURCE_GATE_SWAP_SAMPLE` | `1` | Initial swap-out sampling window in seconds, followed by the polling interval |
   | `RESOURCE_GATE_POLL` | `10` | Seconds between samples while waiting |
   | `RESOURCE_GATE_MAX_WAIT` | `1800` | Maximum wait per admission, including initial sampling; 0 checks immediately |
   | `AI_CODEX_LOCK_SLOTS` | `12` | Emergency development capacity and machine-wide native Codex exec process ceiling; 0 disables both |
   | `RESOURCE_GATE_WORKTREES_WARN` | `40` | Warn at this repository worktree count; 0 disables the warning |

   On macOS the probes use `sysctl vm.loadavg hw.logicalcpu`, `kern.memorystatus_vm_pressure_level` (normal/warn/critical) and `kern.memorystatus_level`: its integer percentage of `hw.memsize` estimates admission headroom, matching `memory_pressure` (#1683). This is not physically unused RAM or a reservation. If that estimate is unsupported or invalid, `vm_stat` free, inactive and speculative pages provide a conservative fallback with the reported page size. Purgeable and compressed counters are never added: they overlap queues or represent occupied memory. `vm_stat` supplies cumulative swap-outs independently. The normal 8 GiB floor and warning 16 GiB floor retain a 12.5%/25% reserve on a development machine with 64 GiB. Critical pressure and growing swap still block regardless of headroom. On Linux they use `/proc/loadavg` and `MemAvailable` from `/proc/meminfo`. With cgroup v2, available memory is also bounded by `memory.max - memory.current + inactive_file`, and `memory.swap.current` supplies the scoped swap counter; unrelated host swap-outs must not hold a CI container. Without cgroup v2, the host probe uses `pswpout` from `/proc/vmstat`. Swap growth blocks admission until a sample is stable; existing swap use alone does not block. `df -Pk` supplies disk availability.

   Emergency brake: prefix an affected command with `RESOURCE_GATE_DISABLED=1` (for example `RESOURCE_GATE_DISABLED=1 make check-fast`); unset it to restore admission. This environment-only switch bypasses even invalid threshold configuration and requires no environment-file edit.

   Each wait emits one line, for example `waiting for resources: load 30/16, memory pressure warn (available memory 12.00 GB) (Yarn test)`. Memory reasons include the measured available GB, or `unknown` when unavailable. Timeout reports the step, the maximum wait and every current reason, and the heavy command is not started. Invalid thresholds fail explicitly. Unavailable probe output warns once per metric; observed overload from any available metric still waits, and reaching the maximum wait aborts admission. Reviews observe the resource gate but retain their separate lane and are outside the development process ceiling. Host admission holds one shared guard across the process snapshot and reservation publication. Concurrent starters from different main copies cannot claim the same remaining capacity; reservations survive wrapper death until its worker group exits. Unwrapped launches do not participate in admission and cannot be serialized by these wrappers.

   Worktree creation and Codex startup warn at 40 worktrees and offer `make tidy ARGS="--dry-run"`, then `make tidy` to remove merged worktrees; they never delete worktrees automatically or block distinct modules or foundations. Claude sub-agents have an overridable emergency ceiling of **8**, managed by the Product Owner's orchestration, not enforced by tools. These generous ceilings are hardware safeguards; parallel work remains decided by module or foundation.

   Switch wrappers only after existing Codex jobs finish. Shell tests set their own temporary worktree lock directory, hardware base and review path, including runs invoked from a linked worktree, so tests never contend with real jobs (#1626).

2. Disable fallback:

   ```sh
   export AI_REVIEW_FALLBACK=off
   bin/review-dispatch.sh once
   ```

   Expected: a failed reviewer logs `Review dispatch failed`; the other model does not run. Restart an existing background dispatcher after changing the environment: it retains its launch environment.

3. Start and inspect the background dispatcher:

   ```sh
   bin/review-dispatch.sh start
   bin/review-dispatch.sh status
   bin/review-dispatch.sh start
   tail -n 20 .cache/review-dispatch/dispatcher.log
   ```

   Expected: `Dispatcher started (PID)`, then `Dispatcher running (PID)` twice with the same PID. It runs under `nohup`, with stdin closed, observing every 60 seconds indefinitely. No terminal is required. Logs, PID, per-head completion markers and temporary files live under ignored `.cache/review-dispatch/`. Existing exact-head formal bot reviews are reused after a restart, including after interrupted scheduling. A raw MCR verdict comment from codex-bot or claude-bot naming the full head SHA also owns that review. `Manual review: PR #123 at FULL_HEAD_SHA` (also `manual-review:`) on the PR or work issue reserves the head for a manual reviewer; recognized authors are the logins in `AI_REVIEW_HUMAN_APPROVERS` (separated by commas) and the two reviewer bots. These comments suppress duplicate review work and never authorize a merge. Ownership of an older head does not cover a new head.

   Hand-offs may be on the PR or its `Closes #N`, `Refs #N` or `Fixes #N` work issue, in descriptions or comments. Use `Ready for review: PR #123 at FULL_HEAD_SHA`: a marker naming an older SHA cannot dispatch the new head. A marker without a SHA refers to the PR's current head. A current marker can coexist with historical markers.

4. Stop and check:

   ```sh
   bin/review-dispatch.sh stop
   bin/review-dispatch.sh status
   ```

   Expected: `Dispatcher stopping (PID)`, then eventually `Dispatcher stopped`. Allow an active review to finish before restarting. Repeated stop is harmless.

5. Schedule or cancel a product PR's auto-merge (replace `123`):

   ```sh
   bin/pr-automerge.sh 123
   bin/pr-automerge.sh --cancel 123
   ```

   Check the auto-merge indicator and CI for the requested SHA in Gitea. For scheduling, cut-over and post-merge ownership see [Merge](../../plan/00-way-of-working.md#merge) and the [cut-over](../../plan/00-way-of-working.md). For the direct merge command see [script checks](../tooling.md#pull-request-and-merge).

   Existing tool behaviour (`bin/pr-automerge.sh:33–89`) — the script checks review and CI status, rechecks the head, base and conflict state and requests `merge_when_checks_succeed` for the exact SHA without running local sync.

6. Restart the PO observer without an expiry:

   ```sh
   bin/review-dispatch.sh stop
   bin/review-dispatch.sh status
   # Wait until status says Dispatcher stopped, then:
   export AI_REVIEW_FALLBACK=on
   bin/review-dispatch.sh start
   bin/review-dispatch.sh status
   ```

   Expected: a new running PID. This dispatcher is the minimal review/merge observer loop; it does not make PO priority or stakeholder decisions. No separate observer script exists in this checkout. If a killed process leaves a stale lock, first verify no dispatcher/reviewer is active, then remove only `.cache/review-dispatch/daemon` and `.cache/review-dispatch/once.lock` before starting again. Keep the `PR-SHA.done` files to preserve deduplication.

7. Verify locally without network:

   ```sh
   bash bin/tests/pr-automerge.test.sh
   bash bin/tests/review-dispatch.test.sh
   bash bin/tests/review-independent.test.sh
   bash bin/tests/reviewer-availability.test.sh
   bash bin/tests/gitea-bootstrap.test.sh
   bash bin/tests/ai-codex.test.sh
   bash bin/tests/ai-claude-review.test.sh
   make check-fast
   ```

   Expected: self-tests report zero failures; changed-area fast checks are green. CI must still pass on the exact PR head before Gitea merges. Claude's trusted review prompt is `bin/lib/claude-review.md` (the development sandbox forbids writing `.agents/`); it runs without tools or MCP access and its verdict is posted by `bin/ai-claude-review.sh`. Codex uses `bin/ai-codex.sh review-pr` and its existing trusted prompt.

## Supervisor of the cycle (#1885)

A deterministic watcher outside the steering session: no AI, fixed rules, Python standard library only. It is the optional Compose service `docker-compose.supervisor.yml` (a project of its own, `<APP_NAME>-supervisor`, no published port), runs wherever Docker runs, and reads the Git host with a read-only token. Set-up from an empty machine: [`docs/setup/supervisor.md`](../setup/supervisor.md).

**What it watches** (limits in `config.json`; a rule that has no answer for its time makes the item "owed"):

| Rule | Owed when |
|---|---|
| Hand-off | a developer's line (`Ready for review:`, `Question:`, `PO action:`, `Blocked:`, `Delta submitted`) has no answer of the Product Owner after 10 minutes |
| Merge | a pull request is approved on its head and green and not merged after 10 minutes |
| Red | a pull request's pipeline is red and nothing was rerun for 15 minutes |
| Pipelines | more pipelines run at once than `max_pipelines` (a deploy workflow does not count) |
| Git host | it answers slower than 2 seconds or not at all, twice in a row |
| Environments | a probe address of `config.json` fails three checks in a row |
| `develop` | the last run on `develop` is red |
| Waker | the session is idle for 5 minutes and no waker wrote its heartbeat |

It also reports at once, owed or not: a new hand-off line, a finished pipeline, a new or merged pull request.

**The three escalation steps.** Each counts from the moment the thing became owed to the Product Owner: the hand-off line's own time, for the other rules the time the condition began (where a rule only knows "now", the first run that saw it). Each also needs the session idle for the same time. With the shipped limits and a run every two minutes the session is woken within 15 minutes and the stakeholder has a message within 30 minutes of the hand-off (`wake_minutes` 13, `notify_minutes` 28, plus at most one run interval; change them together with the limits they build on).

1. At once: the session's waker, `bin/supervisor-wait-event.sh`, run as a tracked background task of the session, ends at the first new event line and so wakes it. Start it again after every wake-up.
2. After 13 minutes, up to three attempts: `ESCALATE-WAKE` in the event log. `bin/supervisor-wake.sh --watch` (on the machine of the session, in a terminal or `tmux`; a Claude session can be woken only there) sends the session one message through a small headless run that can only list sessions and send that message, and logs `WAKE-RESULT`.
3. After 28 minutes: `ESCALATE-STAKEHOLDER`: one message through Nextcloud Talk's bot interface (`notify.py`: signed request, HMAC-SHA256 over the random value and the message). It carries keys and minutes only, never text somebody else wrote. The message stays pending until the messenger accepted it: a failed attempt is retried with a doubling back-off (2, 4, 8, 16 minutes, never more than 30) up to `notify_attempts` (6) times; every attempt and its result is logged as `NOTIFY ... attempt n of 6` without address or secret, and a message that was given up (`NOTIFY-GAVE-UP`) stays listed in `owed.txt` under "STAKEHOLDER MESSAGES NOT DELIVERED". Another messenger is a second small sender in `notify.py`.

**Session activity.** The supervisor reads the last message of the session from its transcript, an optional read-only mount (`SUPERVISOR_TRANSCRIPTS`). Without a transcript the activity is unknown and counts as idle, so the steps run on the owed time alone. The waker's heartbeat is the file `state/waker.alive` that the waker touches every 20 seconds.

**Holds.** `docker-data/supervisor/holds.json` lists things left as they are on purpose: `key` (a prefix such as `red:1234`), `reason` and `until` with a time zone (`2026-12-01T19:00:00+01:00`), all three required and of the right type; an invalid entry is ignored, named in `owed.txt` and logged as `PROBLEM`, and monitoring goes on. A hold ends at its time. Edit the file; the next run (two minutes) reads it.

**Reading the files** (host, `docker-data/supervisor/state/`, ignored by Git): `owed.txt` what is owed and held now, `events.log` one line per event with the time it arose and cleared (`OWED`, `STILL OWED` every 30 minutes, `CLEARED ... after N min`, `ESCALATE-*`, `WAKE-RESULT`, `NOTIFY-RESULT`), `status.json` the last snapshot. `make supervisor ARGS=status` prints the first two. The times in `events.log` are UTC with a trailing `Z` (`2026-11-28 10:40Z`); `owed.txt` and `status.json` use UTC as well. A damaged input file (`config.json`, `holds.json`, `state.json`, `cache.json`) never stops the loop: the last good configuration stays in use or the file is started empty, `owed.txt` lists it under "PROBLEMS" and `events.log` logs it once as `PROBLEM`. Without any usable `config.json` the service is unhealthy and `owed.txt` says "NOT watching". The state of the loop is a derivation of the Git host and the clock, so damage anywhere in `state.json` or `cache.json` (an unreadable file, a counter, a timestamp, a pending message) is answered by a clean start: the file is renamed to `<name>.damaged-<UTC time>` (the newest three are kept), `events.log` logs `STATE-RESET <file> <reason>` and `owed.txt` lists the copy for 24 hours. An item still owed escalates again by its original time, so delivery is at-least-once: an alert that was sent before the damage may be sent a second time. The pending messages to the stakeholder are the one part that is carried over every reset (each one that is valid on its own; a damaged one is named in the `STATE-RESET` line), because the hand-off behind them may no longer be readable. Only an answer that really means "the Git host did not answer" (network, TLS, timeout, HTTP errors, a reply that is not JSON) counts as an outage; any other error inside a run is a failed run. A run that raises an unexpected error ends only that run: it is logged as `CYCLE-FAILED` (error type and a short cleaned message) with a first line "LAST RUN FAILED" in `owed.txt` and writes no heartbeat; after two failed runs in a row both files are set aside and the third run starts clean. Nothing in a run, the failure report included, ends the loop.

**Turning it off.** `make supervisor ARGS=down` stops the service and keeps the files; stop `bin/supervisor-wake.sh` and the waker by ending their terminal or task. To remove the bot in Nextcloud, see the set-up guide, last section.

## Deploy failure and drift alarms (#775)

The PO observer implements these checks in its continuous observation loop, alongside issue/PR monitoring. The review dispatcher alone does not monitor deployment health.

- A failed CD dev deployment (`cd.yml`, `deploy-dev`) or stage deployment (`release.yml`) is an immediate alarm on detection, including backup or migration failures. Do not wait for a PR stall timeout or a stakeholder report. Inspect the failed job, record `Blocked:` with its URL, environment, intended SHA and failure on the release/work issue, and assign the fixing lane immediately. Keep secrets out of the evidence.
- Compare dev `GET /api/health` `commit` with the current `develop` head (the deploy reports its first 12 hexadecimal characters), and require healthy `status` and `database`. HTTP 200 alone is insufficient. Track when the mismatch first appears; if dev still differs after 20 minutes, raise a drift alarm even when the old release is healthy. A new head does not reset an existing drift timer. Unreachable or invalid health is also an alarm.
- Check stage health against the accepted release/tag SHA. A failed deploy remains an alarm even if rollback leaves the previous release healthy. The PO owns recovery and follows up until the intended commit is healthy; close the alarm with the successful job URL and matching health commit.

## Push policy and authorized history rewrites

Decision #720 keeps push enabled only for the maintainer on both branches. An authorized history rewrite uses that operator identity and retains the same whitelist throughout; there is no push-disable restoration window. Agents continue to respect approval and status gates. Bootstrap checks both protections without writing:

```sh
bin/gitea-bootstrap.sh --stage 2
```

Applying deviations requires `--protection 2 --decision 720` and the existing confirmation. Its PATCH and subsequent GET must agree on both develop and main:

```json
{
  "enable_push": true,
  "enable_push_whitelist": true,
  "push_whitelist_usernames": ["<maintainer>"],
  "push_whitelist_teams": [],
  "push_whitelist_deploy_keys": false
}
```
