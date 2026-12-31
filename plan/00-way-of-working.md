# 00 · Way of Working

This document governs delivery. For review blockers see [Definition of done](#definition-of-done). Each rule lives in one place: `AGENTS.md` points here, `docs/release.md` holds the release procedure, the runbook the review and merge mechanics, and the skills the working mechanics; they link instead of repeating. Decisions are not restated here: they live in Gitea `type:decision` issues and are linked.

**Product first, process only as much as the product currently needs.** Progress is what is visible in the browser or via `curl`; a plan is a means, not a result.

**Cut-over.** Rules marked **#2301** apply to PRs opened after this change merges, while already open PRs keep their original rules, reviews and completed runs; the review prompt is loaded from the base branch and applies to every review, its blocking conditions consolidated, not extended.

## The factory in one flow

One package passes eight steps from the need to the merged and checked result. Each row names who acts, what is handed over and what MUST be true before the next step starts. The rules stay in the linked sections.

| Step | Who acts | Hands over | True before the next step | Rule |
|---|---|---|---|---|
| 1. Need | The stakeholder or a lane names it; the Product Owner writes the issue | Issue with goal, acceptance criteria, value statement and story points | What waits for the stakeholder is answered; a new screen has its approved design spec; a risk package has its invariants and negative cases | [Effort and Scrum](#effort-and-scrum-581), [Decisions](#decisions), [Design first](#design-first-reuse-models-clean-up-1355), [item 8](#definition-of-done) |
| 2. Assignment | Product Owner | Brief with the issue number to one developer, Codex by default, in its own worktree | The limit of open work holds; nobody else works in that module or foundation; the stop switch is off | [Parallel work](#parallel-work-1554), [Model by task](#design-first-reuse-models-clean-up-1355), [Coordination](#coordination-between-lanes-499) |
| 3. Build | Developer; a lead drives Codex, reviews the diff, commits and pushes | One branch and one pull request for the package | `make check-fast` and `make check` are green; every acceptance criterion has its evidence line | [Git Flow](#git-flow), [items 1, 2 and 4](#definition-of-done) |
| 4. Checks | CI and the lead, without a model | The exact head with its results and exit codes | The required contexts are green on that head; the hand-over to the review is complete | [items 1, 3 and 8](#definition-of-done) |
| 5. Review | One independent reviewer, by default of the other vendor | A formal verdict on that head | The head is approved | [Roles](#roles), [item 3](#definition-of-done) |
| 6. QA walk | A QA agent that did not write the change, on the running product | Steps and screenshots on the issue | The walk passed; a change without a visible effect skips this step | [item 6](#definition-of-done) |
| 7. Merge | Gitea auto-merge, then one designated lane | The squash commit on `develop` and the synced local stack | `develop` is green; worktrees, temporary containers and scratch files are gone | [Merge](#merge), [Clean up](#design-first-reuse-models-clean-up-1355) |
| 8. Status | Product Owner | The closed issue and a short status to the stakeholder | The result is visible in the browser or via `curl` and ships with the next release cut | [Coordination](#coordination-between-lanes-499), [Weekly release train](#weekly-release-train-1554) |

A red check, a review that requests changes or a failed walk sends the package back to step 3. Findings that do not block an approved head become follow-up work. The release, the stop switch and the take-over run beside this flow ([Weekly release train](#weekly-release-train-1554), [Coordination](#coordination-between-lanes-499), [Roles](#roles)). The [picture of the factory](../docs/description/factory.md) shows the same flow in six stations and draws the checks side by side; the order of this table applies.

The steps use eight known agent patterns. Each one has a guard: a limit, a stop condition or an independent judge. Agents SHOULD use the simplest pattern that solves the task. A new agent, step or loop needs a reason on the issue.

| Pattern | Where this project uses it | Guard |
|---|---|---|
| Prompt chaining | Steps 1 to 7 | Each step ends with a deterministic check; a model's statement is not a check ([item 1](#definition-of-done)) |
| Routing | Model by task; reviewer by vendor and risk | The model table and the risk list decide. A choice that failed goes to the Product Owner and is not repeated unchanged ([Model by task](#design-first-reuse-models-clean-up-1355), [item 3](#definition-of-done)) |
| Parallelization | Lanes in different modules or foundations; two designers in a design challenge | The limit of open work and one lane per module or foundation ([Parallel work](#parallel-work-1554)) |
| ReAct (reason, act, observe) | Inside every developer session | The session measures its progress by the checks ([item 1](#definition-of-done)); a time limit and the resource gate end a session that does not converge ([tooling](../docs/tooling.md#environment-variables), [runbook](../docs/runbooks/agent-operations.md)) |
| Plan and execute | Design spec, audit of a structural refactoring, slices of a risk package | After each slice the lead checks whether the rest of the plan still holds ([item 8](#definition-of-done)) |
| Reflection (evaluator and optimizer) | Red checks and review findings return to the developer | The review starts when the work is finished. The judge is another vendor or session and judges by one list of blockers. After three rounds the Product Owner decides ([Roles](#roles), [item 3](#definition-of-done)) |
| Orchestrator and workers | The Product Owner session and its lanes | The orchestrator plans, decides and accepts; operations belong to agents with a bounded task ([Roles](#roles), [Work steps](#effort-and-scrum-581)) |
| Human in the loop | What waits for the stakeholder | A closed list; nothing else stops the work ([Decisions](#decisions)) |

Sources: [Building effective agents](https://www.anthropic.com/engineering/building-effective-agents) for chaining, routing, parallelization, orchestrator and workers, evaluator and optimizer and the rule of the simplest solution; [ReAct](https://arxiv.org/abs/2210.03629); [Plan-and-Solve](https://arxiv.org/abs/2305.04091) and [plan-and-execute agents](https://www.langchain.com/blog/planning-agents) for the re-planning step; [Reflexion](https://arxiv.org/abs/2303.11366); [why a model does not correct itself without outside feedback](https://arxiv.org/abs/2310.01798).

## Roles

| Role | Who | Responsibility |
|---|---|---|
| Product Owner | Claude Code steering session | **#2301** MUST plan, decide and accept work and assign operations to agents. Owns backlog order, issue goals, criteria and value, milestones, release table, architecture boundaries, parallel work and release readiness. |
| Developer | Codex or Claude Code (equals), or agy on assignment, one branch per issue, own worktree; the designer (model `fable`, skill `design-spec`) is the developer of design specs | Implementation with tests, `make check-fast` and `make check` green, PR, fixing findings; specs for new screens |
| Reviewer | read-only Codex, Claude or agy within the limits below; independence and routing: [agent operations](../docs/runbooks/agent-operations.md#review-independence-and-routing) | Report findings by severity under [Definition of done](#definition-of-done) |
| QA | sub-agent with Playwright and `curl`, never the author of the change | Writes the way to verify into the issue, walks the user path before the issue closes (Definition of done), files `type:bug` |
| Stakeholder | human | Decisions on proposal, tests only what QA passed, accepts each release once; no process steps (no approval comments, checklists, scripts or settings) |

**agy (#2298, #2994).** The Product Owner may assign Gemini models advice, development or independent formal review of feature and fix PRs into `develop`. Only PRs with a source model of `codex` or `claude` qualify for agy review. agy MUST NOT review a PR it opened or contributed to as author, committer or co-author. Releases, hotfixes, back-merges and all reviews into `main` stay with Codex and Claude. agy cannot run tests or merge. Auto-merge requires green CI and tests on the approved head. For sign-in and permissions, personal data, deployment, backup and restore, review and merge tools, or the checks that determine whether CI passes, an agy approval also needs Codex or Claude approval on that head. The Product Owner checks the first ten verdicts and reports on #2994.

Reviewers MUST have neither written nor driven the change. Prefer the other vendor; when the other vendor is unavailable, a session of the same vendor that is not the author's MAY review (**fallback**). Routing and commands: [agent operations](../docs/runbooks/agent-operations.md#review-independence-and-routing).

**Take-over (#2301).** After more than two days of vendor unavailability the other vendor MAY take over. The lead MUST document the transfer on the issue and link the closed and replacement PRs both ways. The new author MUST write a fresh PR from the issue and recorded decision, using the closed branch only for reference and cherry-picking nothing. The lead MUST choose a reviewer session that wrote neither PR. A fresh session from the first vendor MAY review the replacement.

**Local models (#2301).** Until the decision on #2235, local models MAY advise but MUST NOT gate work or make decisions. The primary reviewer owns the formal verdict.

## Effort and Scrum (#581)

Every agent asks before and during each task whether the effort is worth it: no gold plating, no side tracks, and no package so small that its frame costs more than the work (#576). Open work stays in Gitea milestone `backlog`, grouped by theme through a label or epic issue (e.g. #1455), with desired timing recorded in the epic. In refinement the Product Owner writes goal, acceptance criteria and a value statement; developers review. Story points 1/2/3/5/8/13 are estimated independently by at least one developer; coherent feature bundles may exceed 13 with an accepted forecast; technical layers or single controls are not separate packages (#914). Milestones are releases; weekly planning uses `sprint:<ISO week>` labels (#1554), replacing numbered "Sprint N" labels. P1 to P17 remain retired (#499). A release is accepted once by the stakeholder after a visible result.

**Work steps (#2301).** Agents MUST work in small verifiable steps, reuse verified results and delegate bounded tasks with only the necessary context to the smallest capable model at the lowest sufficient effort (see the model table). The lead MUST briefly report the result, checks and next step or blocker on the existing issue after each step. Required checks and independent reviews MUST remain intact.

A release milestone is created at the cut and holds only issues merged into `develop` and done (procedure and `bin/release-assign.sh`: [`docs/release.md`](../docs/release.md)). Large stories ship in usable slices; unfinished parts stay switched off or wait for a later release.

### Size of issues and pull requests; infrastructure

- Before an issue is written and before its development starts, ask whether the package is worth its frame (brief, rounds, review, full run, merge). Many small open items are bundled by theme into one package with a visible step, also items already written; a finding, a flake or a wording becomes a line of its area's package. One or two small items that a release still needs are simply done.
- **Progress (#2301).** The lead MUST name a concrete risk in the issue for any test-only package. Developers MUST NOT write code without a caller.
- Before starting lanes the Product Owner counts pull requests against the pipeline (about three merges an hour) and cuts the plan until it fits.
- Infrastructure (hosts, network, cabling, name resolution, runners, Git host, storage) belongs to DevOps, the people who run the servers. A suspicion is one message to them with time and symptom; no issue, no investigation and no reading of host logs by this project's agents. The product's own Docker, CI and deployment files stay with the project.

## Weekly release train (#1554)

Cadence: #1554, comment 37093; release rules: comments 37438 and 37490.

- **Tuesday evening:** review the last release on Stage, then plan the week: the Product Owner proposes, the stakeholder confirms, and the selected stories receive `sprint:<ISO week>`. The planning looks at four numbers of the past week: the share of pull requests with one formal verdict (target 80 % or more), repeated reviews of an unchanged head (target 0), merges without the required acceptance (target 0) and open pull requests older than two days.
- **Wednesday to Friday:** develop with independent reviews and auto-merge into `develop` (see Merge).
- **Monday evening: test tag (#2611).** The Product Owner sets `vX.Y.0-test.1` on `develop`. The build-outs adopt it and report before the cut; their findings go into `develop` as ordinary fixes.
- **Release cut (#2301, #2611).** Every Tuesday, regardless of outstanding PRs, the Product Owner MUST cut `release/vX.Y.0` at the newest `develop` commit with a completed successful full run, normally the nightly run, and record the SHA, the run and the time on the release issue. `bin/release-prepare.sh` selects that commit and prepares the branch. A red nightly run is repaired on the same morning, not at the release, and an issue in the current milestone exists for it before new work starts. Thematic cuts MAY use the same procedure at any time. From the cut to the tag a release takes about one hour.

The Product Owner paces the use of the models over the week so that enough remains for the release work. After the weekly release cut, work continues at reduced intensity: Codex develops, Claude orchestrates and reviews with cheaper models, and fewer leads run in parallel. Merges, reviews and releases continue every day; nothing waits for the next week.

A hand-over to Codex is allowed only as an emergency fallback (when Claude is not available) and requires a short hand-over note in Gitea; until Claude takes over again, Codex develops through PRs, reviews and merges Claude-authored PRs, reverts a red `develop` and makes no releases, while normal operation remains token pacing without a hand-over.

## Parallel work (#1554)

Every development assignment starts with an existing Gitea issue in this repository. Before assigning work to a person, a hosted agent or a local model, the lead selects the issue or creates it if missing. The assignment names its number. Delegated work, retries, model requests and responses, reviews and delivery carry that same issue number so resource use can be attributed to the sprint. An independent development assignment needs its own issue reference; several developers or model calls on the same assignment share the ticket. Historical activity with no verifiable link stays unassigned.

Developers work in parallel only in different modules or foundations, as defined in the [product glossary](90-reference/94-product-glossary.md), so their changes do not conflict; within one module or foundation one developer works at a time, and every branch stays compatible with `develop`. **Limit of open work (#2276, decision 1).** At most six pull requests into `develop` are open at a time, those with the label `parked` excluded, and at most one per module or foundation. Open work is finished before new work starts. Within this limit the Product Owner decides by token budget and module or foundation what runs now and what waits. The Product Owner counts before a lane starts; no tool enforces the limit yet (#2295).

## Git Flow

- `main` is production (release merges with tag `vX.Y.Z` and hotfixes only), `develop` is integration. No direct commits to `main`.
- `feature/<issue>-<short-name>` and `fix/<issue>-<short-name>` branch from `develop` (two to four lowercase words of the issue title) and merge into `develop` with a squash; the commit title is `type(scope): what changes for the product`, in English.
- **The release stays at its cut (#2611).** The [cut](#weekly-release-train-1554) is a commit of `develop` that a full run has tested (full E2E, all three databases, visual checks and build-out conformance). The run may belong to another commit with the same tree, because the tree is the content (#3068); this holds for a hotfix as well. The release branch adds release files only: the changelog, the upgrade notes, both chapter indexes, `docs/qa/vX.Y.0.md` and the plan row. The same code is not tested twice: the release pull request names the full run and runs what a release file can break. With any other changed file, or without a green full run of the cut, the complete pipeline MUST pass on the final release head before the reviewed merge into `main`. A defect found in release QA or in the stakeholder's review goes through `develop` as a normal PR; when the release cannot wait for the next train, its branch is rebased onto that commit (`--force-with-lease`) with a new full run. Then tag `vX.Y.0` (#2301). Releases use merge commits, never squash (#272). The release branch updates the `plan/README.md` release table (`bin/release.sh` gate, #1286); a release is finished only when its Gitea release exists (#610). Procedure: [`docs/release.md`](../docs/release.md).
- `hotfix/<issue>-<short-name>` branches from `main` for production-critical security defects, data loss or outages; it merges into `main` with the existing review rules and a merge commit, then gets a patch tag `vX.Y.Z`. A defect of a released starter tag that turns a required check red in a build-out, or stops `bin/starter-update.sh`, blocks build-out merge gates and counts as an outage under this rule: it receives a patch release. Missing options, visual defects and wishes go into `develop` and ship with the next train. The release notice classifies each reported defect so build-outs can choose between waiting for the patch and lifting an open update PR to the next release.
- After a release or hotfix, back-merge `main` into `develop` through a branch that merges `origin/main`, with a merge commit (#295). A mechanically verified back-merge needs green exact-head CI and no review round (#1554); its mechanical approval is described in [`docs/release.md`](../docs/release.md) step 5. Hand-resolved conflicts and semantic resolution edits stay listed in the PR body for the record.
- No logs, retrospectives or session notes in Git history. The agent log lives in `ai-log/` (ignored), written by hooks that `bin/agent-setup.sh` prepares from `.agents/templates/`; retrospectives go to `docs/retro/<issue>.md` (ignored).
- Mechanics (worktrees, rebase, identities, PR footer): skill `git`.

## Definition of done

For a feature or fix, plan one package, one issue, one branch, one PR, one squash and one full run. See [Size of issues and pull requests; infrastructure](#size-of-issues-and-pull-requests-infrastructure).

1. **Checks.** The developer runs `make check-fast` (changed files, about 30 seconds) and `make check` (full jobs of touched areas) before the PR; `make check-all` runs everything for releases (#627). Selection uses the merge-base with `origin/develop` plus staged, unstaged and untracked changes; a missing merge-base fails visibly. There are no Git hooks. CI calls the full job scripts and is the gate: all required contexts green on the exact head ([`docs/ci.md`](../docs/ci.md)).
2. The developer MUST meet the issue's acceptance criteria.
3. **Review (#2301).** The lead MUST obtain head approval except for verified back-merges (Git Flow). Every reviewer MUST apply [the review prompt](../.agents/codex/review-pr.md) for all blocking decisions. The Product Owner MUST count each formal review once per PR across publishers by inspecting the formal verdicts in Gitea (existing tool behaviour: the wrapper's counter in `bin/lib/review-rounds.sh` counts per publisher, so it can show fewer rounds than this rule). The initial reviewer MUST review the whole change. For security, sign-in, mail, data, migrations, merge gates or deployment the Product Owner MUST assign that deep review to the other vendor. Subsequent reviewers MUST review only the delta against prior findings. After three formal rounds the Product Owner MUST stop dispatch and record a decision on the issue to split, replace or approve with a follow-up issue.

   **Hand-over to the review (#2571).** A review starts when the work on the head is finished and its deterministic checks have run, never in parallel to the work. The pipeline of that head may still be running, so that review and pipeline cost their time only once (#2611); a required check that is red already is settled before a reviewer is called. Before a model is called the lead MUST check that the reviewer can open what it has to judge: the exact head, the relevant unchanged code, the check results with exit codes and the pictures. The lead MUST NOT send the same head with the same evidence and the same question to a review twice. For a package with fixed decisions or accepted remaining points the lead adds a boundary note of about ten lines: the fixed boundaries and each accepted remaining point with its follow-up issue. The note MUST NOT narrow what blocks under the review prompt: security, data loss and silent green always block.
4. **PR description (#2301).** Authors SHOULD keep goal, change and checks under 30 lines, give one evidence line per criterion and use `## Security` for affected controls (see the [security checklist](../.agents/skills/security/SKILL.md)).
5. **UI changes** name a reference page; a new screen follows its approved design spec (Design first).
6. **Done means QA-checked (#1554, comment 37490).** Before an issue with a visible change is closed, that is before its closing PR merges, and before the stakeholder tests it, a QA agent that did not write the change walks the user path in the browser on the running stack: light and dark, 390, 1024 and 1440 px (layout changes also 3840 px), the affected languages, against the reference page and `design/ui-checklist.md`. It records the steps and screenshots on the issue (files outside the repository). The stakeholder tests only what passed.
7. Flaky tests carry the label `quarantine` and do not block.
8. **Risk packages (#2301).** For parsers, guards, security, sign-in, mail, data and migrations the lead MUST put invariants and concrete negative cases in the issue before coding. Developers MUST use a platform or library parser where available and reject unsupported input with an explicit error. Authors MUST open the PR description with the invariants. Before formal review the lead MUST record the result of each negative case and one smoke check. At 400 changed lines excluding tests the lead MUST split the package or record the reason for an exception. After each slice of a split package the lead MUST check whether the rest of the plan still holds and record the result on the issue before the next slice starts (#2571).
9. **Upgrade note (#2611).** A PR that asks something of a build-out contains the complete note ([release fragments](../docs/release.md#release-fragments)), and the review tries its instructions. At the cut the notes are only assembled.
10. **Handbook (#2412).** A change to what an operator sees or does in the admin area (a label, step, state or setting, a new or removed function) updates the affected chapter of the [operator handbook](../docs/handbook/README.md) in the same PR, and the issue lists this as an acceptance criterion. Update the same sentences in all six translations in that PR. The build compares chapter structure and [CI checks the changed files](../docs/ci.md) (#2632). The handbook stays small: a chapter describes the tasks an operator performs, never the full feature list, and keeps the fixed sections Tasks, States, Mistakes, Related settings. A new function adds its tasks to the chapter; a changed function replaces the outdated text instead of adding to it. One chapter covers one closed topic (a module or a part of it), usually 800 to 2,500 words as in a classic software manual; each task is its own `###` section of at most 500 words and 7 steps, so the reader can scan it. A chapter above 2,500 words, or one that covers two unrelated topics, is split into a second chapter for a part of the module (for example campaigns and subscribers); no chapter is cut to make room for another. A task that needs more than a short paragraph of explanation is a sign that the screen is unclear: fix the screen (label or hint) first. The handbook test enforces the sections, the task limits and the 2,500-word limit (stakeholder decision 2026-12-19). A chapter may stay above the limit when developer and reviewer agree on a sound reason, recorded with the issue number in `handbook-budget.json`; the review checks that reason.

Files taken over whole from a reference source (configuration, scripts, Dockerfiles) are listed in the PR under "Adopted files"; the reviewer checks integration, security and correctness of the changes, not style.

## Design first, reuse, models, clean-up (#1355)

Stakeholder rule of 2026-11-17: "adapt the rule or adapt the action; nothing is rigid, but an adaptation needs a reason". A deviation from the rules below is written down with its reason on the issue.

- **Design gate for new screens.** A new screen or area (website, admin, e-mail) has an approved design spec from the designer (skill `design-spec`) before implementation: layout, reused components, states, 390/1024/1440 px, light and dark, copy. The Product Owner approves it with a `Design spec (approved):` line in the issue body. A larger new area runs a design challenge: Fable and Codex (`bin/ai-codex.sh draft`) design the same brief and the Product Owner judges against `design/principles.md` and `design/ui-checklist.md`. A new major screen (dashboard, editors, website and mail templates) is shown to the stakeholder as a mock first. Changes inside existing screens need no spec (#1554, comment 37490): they reuse the accepted patterns, and the review and the QA walk judge them against the same two documents.
- **Reuse before invent.** A new screen reuses accepted components and patterns (multi-language content editor, list with filter and pagination, status badges, action controls); a new pattern needs the designer's reason (skill `webdesign`, reuse lookup).
- **Codex as developer.** Codex is the default developer and reviewer. The Product Owner session starts and steers Codex instances through `bin/ai-codex.sh`. Well-specified packages go to `bin/ai-codex.sh develop`, driven by a lead who reviews the diff, commits and pushes; slots, the separate review lane and reviewer routing: [runbook](../docs/runbooks/agent-operations.md) (#1438). A Codex session takes Product Owner decisions only in the emergency hand-over of the [Weekly release train](#weekly-release-train-1554).
- **Model by task.** See [Effort and Scrum](#effort-and-scrum-581) and [Roles](#roles).

  | Task | Agent | Effort |
  |---|---|---|
  | Product Owner steering, decisions, reports to the stakeholder | Claude Fable | high; xhigh only for the weekly planning, judging design specs and architecture decisions |
  | Design specs, skill and process design | Claude Fable | high |
  | Deep review of Codex work and release review | Claude Opus | high |
  | Leads and QA walks in the browser | Claude Sonnet | medium |
  | Watchers, delta checks, mechanical checks | Claude Haiku | low |
  | Development, one instance per package in its own worktree | Codex developer (`bin/ai-codex.sh develop`) | high |
  | Review of a pull request | Codex reviewer (subject to Definition of done, item 3) | high |
  | Second designer in a design challenge | Codex (`bin/ai-codex.sh draft`) | high |
  | Inventory, triage, read-only analysis, fix rounds for a red check | Codex | medium |
  | Translation drafts, test data, demo content and images, `bin/ci-why.sh` | Ollama (`bin/ai-ollama.sh`), CrewAI (`bin/ai-crew.py`) | none |

  **Roles by depth of thinking (#2571).** Four roles group the rows of the table. The architect plans at high effort: Product Owner steering, design specs, skill and process design. The auditor answers questions about the whole repository and runs only on request: the audit of a structural refactoring, the improvement round, inventory and read-only analysis. The builder carries out the plan with the smallest change: development and fix rounds. The verifier runs the checks and returns the errors to the builder: leads, watchers, delta and mechanical checks. Reviewer and QA judge the result and stay outside these four ([Roles](#roles)). The same four roles will describe a local factory. Until #2235 is decided, local models advise ([Roles](#roles)).

  Local models (Ollama, mflux, CrewAI) serve images, demo content and translation drafts; one large local model machine-wide, announced to the build-out session first.
- **Clean up.** When its PR merges or is abandoned, every agent removes its worktrees (with `node_modules` and `vendor`), temporary containers and scratch files; reviewers remove their temporary worktrees. Evidence and review shots go to a folder outside the repository, never `.cache`. The Product Owner checks the `.cache` size at every heartbeat (alarm above 10 GB). Reason: `.cache` grew past 50 GB and blocked backups.
- **Extend, never reduce (2026-12-19).** A change request extends what exists. Every brief for a change to an existing screen or module lists what is there today and says that it stays; removing, merging or hiding an existing feature needs the stakeholder's explicit yes. A pull request that touches a screen carries a before/after list of its elements, and the Product Owner looks at the screen (390 and 1440 px) before the merge.
- **Structural refactoring (#2393).** A refactoring across modules or layers starts with an audit, not with code:
  1. *Complete findings.* Every finding comes with its full list of occurrences (file and line), produced by a search command that is written above the list so anyone can re-run it and check completeness.
  2. *Coverage check.* Per pattern the count of hits equals the count of listed rows; each row is assigned to a package, to "correct as is", to "deferred" with a reason, or named as open. Nothing is left out silently.
  3. *Target pattern first.* The audit defines the target from the best existing example and standard practice ([module pattern](90-reference/92-architecture.md#module-pattern-2393)); no invention.
  4. *Packages.* Large, behaviour-neutral packages (size limits may be exceeded for this kind of work with the stakeholder's yes); each names the findings it closes and the must-not-change list (URLs, API shapes, permissions, stored data, translation values, visuals); each leaves `develop` green.
  5. The audit lives outside the repository (summary, detailed findings, file manifest, the generator script).
- **Improvement round.** Next to the main stream, review agents (Codex for code, Fable for UI and UX) periodically review the project and return a prioritised backlog of refactoring, optimisation and fix measures; the Product Owner plans it as a round of its own.

## Lean tests (#1064)

Tests are code: the same protection with fewer tests, fewer lines and less runtime is better. A test earns its place by protecting own logic, a contract, a security rule or a flow that no other test protects; duplicates are merged. A PR that merges or removes tests lists each behaviour with its remaining test; the reviewer checks that list, not the count. Dropping a behaviour needs the Product Owner's decision on the issue. Guards check risk areas and time budgets, never a minimum count; a tier over budget is refactored, not given more budget. A pull request pipeline over five minutes is refactored as well (#1056).

## Merge

Feature/fix PRs into `develop` (#576) merge by Gitea auto-merge (`bin/pr-automerge.sh`, #715/#716) after approval and green CI on the exact head, without conflicts. Back-merges: see Git Flow. Every PR into `main` keeps its existing review rules. No merge windows, no go per merge, no rebase just because `develop` moved; only on a conflict the branch runs `git rebase develop`. See [branch protection](../docs/ci.md#branch-protection-and-merge-style). If `develop` CI turns red after a merge, the last merger fixes forward or reverts within 30 minutes and nothing else lands meanwhile, except for the following build-out case. For a build-out blocked by a confirmed starter-test defect, keep one project issue linking the starter issue and known cases; unrelated PRs remain blocked unless their own runs add no failures and the human owner explicitly extends the exception to each named PR ([update procedure](../UPGRADING.md#a-required-check-is-red)). For CI scope see [triggers](../docs/ci.md#triggers-and-stages). For release and hotfix merges use `bin/pr-merge.sh` (also available for stricter checks).

**After auto-merge (#2301).** Once Gitea confirms a scheduled merge, one designated lane MUST run `make sync`, inspect the local stack and report migration or health check failures separately, outside the merge gate.

### Goals for security fixes

Internal goals from the report of a weakness to the released fix. They order our work and are no promise to anybody outside; [`SECURITY.md`](../SECURITY.md) says what a reporter can expect.

| Severity | Goal |
|---|---|
| Critical | 48 hours |
| High | 7 days |
| Medium and low | the next release |

## Coordination between lanes (#499)

During a freeze the [listed entry points](../bin/lib/factory-stop-entry-points.txt) refuse new factory work and model calls across all worktrees of the checkout with exit 7, recheck after long waits and still allow approved green heads to merge.
The switch is neither a security boundary nor a transaction lock, so work already in preparation may complete and manual release, image and merge commands remain available.
Set it with `bin/factory-stop.sh on "<reason>"`, inspect it with `bin/factory-stop.sh status` and clear it with `bin/factory-stop.sh off` (#2294).
Whoever starts runs (a session, a script or a schedule) MUST read the stop switch of its area before every start; `bin/factory-stop.sh` is the switch of this repository.

Lanes are parallel streams of work (Claude sessions, Codex sessions, Ollama under a session, humans).

1. **Gitea is the durable record.** Cross-session messages between Product Owners are a working channel, including between the starter and its build-outs; every resulting decision is recorded on the relevant Gitea issue the same day and before dependent work starts. After a restart, read the issues rather than relying on session addresses or missing messages. Other lane hand-offs are at most a three-line pointer (done, link, next owner).
2. **Fixed places.** The release issue holds queue and lane status, each epic its lane, each PR its review rounds, `type:decision` issues the decisions. One comment per PR; the release issue gets at most one comment an hour.
3. **Every lane reads all new and updated issues, PRs and comments** since its last check, without a lane filter (Codex at each turn start; the PO watcher within about 10 minutes). Interactive Codex sessions poll Gitea and CI within the turn after a hand-off (every 60 seconds, up to 30 minutes) instead of ending it to wait.
4. **The first line of a hand-off** is exactly one of `Ready for review:`, `Ready for approval:`, `Ready for merge:`, `PO action:`, `Question:`, `Blocked:`.
5. **Stakeholder instructions** are written to the epic or decision issue by the receiving session before anything is built on them ("Stakeholder instruction, DATE"), naming what they replace. A superseding decision says so on both issues and lists the fate of the packages built on the old one.
6. Tokens and passwords are never printed or written to chat, issues, `ai-log/` or versioned files.

## Decisions

The Product Owner decides within a release. The stakeholder decides on proposal on scope, architecture boundaries, dependencies outside the version matrix, operations and costs. When the stakeholder cannot answer the Product Owner decides these as well, by experience and industry standards, records the decision where it is applied and goes on. Force pushes on own feature branches, migrations, dependency updates within the version matrix and CI changes need no question.

**What always waits for the stakeholder (#2571)** is a closed list, without exception: money; keys and credentials; legal questions; publication and go-live; irreversible deletion of data, such as the data of a deployed environment; changes on machines of other owners; and what a rule in this document ties to the stakeholder's yes, such as the removal of an existing feature ([Extend, never reduce](#design-first-reuse-models-clean-up-1355)). These wait for an explicit word, and work is arranged so that nothing else waits for them. Decisions are recorded as `type:decision` issues or comments on the affected issue, never restated in files. Nothing waits for the human within a package.

## Technology rules

- Stack and quality rules: skills `backend`, `frontend`, `docker`, [`90-reference/97-stack-conventions.md`](90-reference/97-stack-conventions.md); versions only from [`docs/versions.md`](../docs/versions.md); no new dependency without the Product Owner's decision. Security rules: [`docs/security.md`](../docs/security.md).
- Follow the [code style and clean-code rules for Node.js tooling](../docs/code-style-mjs.md). Keep application concerns separate and test core behavior with domain unit tests, functional endpoint tests, and Jest and Playwright for critical flows. Skip framework and empty tests.
- The [product glossary](90-reference/94-product-glossary.md) defines the terms used in plans, rules and briefs.
- Everything in the repository is English: code, comments, documentation, commit messages, issues and pull requests. The language of a chat with an agent is free; nothing of it goes into the repository.
- Website, admin and e-mail templates are available in English (default), German, Polish, French, Spanish, Dutch and Italian; visitors are redirected by the browser's Accept-Language when it is one of the seven, otherwise to English, and a manual choice is remembered.
- Managed editorial Pages reuse the existing content editor and one Pages structure with dynamic routes; Blog and News are listing sections. Existing application and legal pages remain Angular components. No website builder, arbitrary page-layout editor or new CMS framework. The Pages consolidation (#914) targets fresh installations without a legacy-data upgrade path; coordinate environment resets and keep synthetic account registries private.
- **Binary files** belong in the repository only as source or test material (brand assets, fonts, fixture media, Playwright reference screenshots); runtime and generated data never (uploads, derivatives, build output, test reports, backups, database files). Each binary file stays under 2 MB (raised from 1 MB, #941); demo media is high-quality JPEG or WebP, at most 40 MB per demo set. Guards: `bin/tests/no-binaries.test.sh`, `bin/tests/fixtures-size.test.sh`.
- The control room `mcr/` is a separate tool and no design source. Tools under `bin/` exist; new tools only for a concrete product need.
