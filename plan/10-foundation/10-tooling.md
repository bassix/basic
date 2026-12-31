# 10 · Tooling

This file states the binding requirements of the agent log, the agent wrappers, the local check chain and the Gitea automation; operations details live in `docs/tooling.md` and `docs/ci.md`.

## Log

- **R-10-01** Every message between the client and an agent, or between agents, MUST be stored as its own file `ai-log/YYYY/MM/DD/YYYYMMDD-hhmmss-<sender>-<recipient>.md` (local time Europe/Berlin), in the folder of its day; references name it `ai-log/<name>` without the folder. Where Codex does not deliver the task it hands to its sub-agents in plain text, the wrapper logs "not available" with the cause and the Codex version.
- **R-10-02** A file MUST contain a header line, a YAML block (`session`, `turn`, `issue` from `AI_ISSUE` or the branch name, `event` of `prompt|answer|subagent-prompt|subagent-answer|review`, `answers`, `seq`) and the verbatim text; answers MAY append a `## Log note`.
- **R-10-03** One file per message, timestamp to the second, suffix `-2` on collision; two agents never write to the same file.
- **R-10-04** `bin/ai-log.sh <agent> <event>` MUST read the hook JSON from stdin and write the file; it runs with Bash 3.2 and `jq` and aborts with a hint if `jq` is missing.
- **R-10-05** The ignored local `.claude/settings.json`, created from `.agents/templates/claude-settings.json` by `bin/agent-setup.sh`, MUST hook `UserPromptSubmit`, `Stop`, `SubagentStop` and `PreToolUse` (matcher `Agent`) to `bin/ai-log.sh claude-code <event>`.
- **R-10-06** The ignored local `.codex/hooks.json`, created from `.agents/templates/codex-hooks.json` without replacing existing configuration, MUST attach the same events to `bin/ai-log.sh codex <event>`; hook trust is granted once with `/hooks` and again after every hook change (`docs/tooling.md`).
- **R-10-07** `bin/ai-codex.sh <role> <prompt-file> [paths]` MUST call `codex exec --sandbox read-only --json` with closed stdin and a 30 minute limit and log all events of the JSONL stream. Entries are unique by `(agent, session, turn, event, seq)`, so firing hooks create no duplicates. Roles: `review`, `review-pr`, `develop`. Each run holds one of at most `AI_CODEX_LOCK_SLOTS` (default 2) machine-wide lock slots under `<main copy>/.cache/codex.lock*`; a run without a free slot waits `AI_CODEX_LOCK_WAIT` (default 40 minutes) and aborts, a lock is released on every exit path and never taken over automatically (#463). `develop <issue> <worktree> <prompt-file>` runs `--sandbox workspace-write` in a linked worktree under `<main copy>/.cache/worktrees/` whose branch belongs to the issue, network off, no `GITEA_*` token in the environment, limit `AI_CODEX_DEVELOP_TIMEOUT` (default 60 minutes); it never commits, pushes or opens a PR (the driving lead does, as `codex-bot` with the trailer `Co-Authored-By: Codex <noreply@openai.com>`).
- **R-10-08** `bin/ai-ollama.sh <role> <prompt-file> [file]` MUST call the local Ollama chat API (model and context size as set in the script), log prompt and answer, and abort on inputs above 24,000 tokens instead of truncating. Roles: `review-doc`, `translate`, `commit-check`, `testdata`.
- **R-10-09** Ollama MUST run with `OLLAMA_NO_CLOUD=1`; the script checks `GET /api/version` and aborts with the hint `ollama serve`; an unreachable Ollama is noted in the PR and never blocks.

## Retrospective and lessons

- **R-10-10** `bin/ai-retro.sh <issue>` MUST create `docs/retro/<issue>.md` from the template and prefill it from the issue's `ai-log` files (prompts per sender, sessions, agents, reviews, review rounds, waiting time).
- **R-10-11** `bin/ai-log-stats.sh [--since <date>]` MUST output per issue prompts, sessions, reviews, review rounds and whether a retro exists.
- **R-10-12** A retro lesson other than "none" MUST be carried into `plan/01-lessons.md` or the affected plan document before the issue is closed.

## Review and merge via Gitea

- **R-10-13** `bin/gitea-issue.sh` MAY create issues through the REST API (`GITEA_URL`, `GITEA_TOKEN` from the environment); the standard way is `tea`.
- **R-10-14** The labels `step:foundation`, `step:design`, `step:features`, `step:starter`, `type:bug`, `type:decision`, `type:flaky`, `type:lesson` and the release milestones MUST exist; `bin/gitea-bootstrap.sh` creates what is missing idempotently, sets repository settings and branch protection and reads everything back; it changes branch protection only with the human's token.
- **R-10-15** A PR that changes code paths MUST carry a footer `AI-Log: ai-log/<file>` naming an existing file; otherwise the job `ai-log` fails.
- **R-10-16** `bin/tests/ai-log.test.sh`, `bin/tests/check.test.sh` and `bin/tests/pr-merge.test.sh` MUST test the log scripts with example JSON, `run.sh` with an empty and a complete repository image, and the abort cases of `pr-merge.sh` against a stubbed API.
- **R-10-17** `bin/ai-codex.sh review-pr <nr>` MUST review the head read-only and publish a formal Gitea verdict as `codex-bot`. See [Definition of done](../00-way-of-working.md#definition-of-done) for rounds, [the review prompt](../../.agents/codex/review-pr.md) for blockers and [tooling](../../docs/tooling.md#wrappers-for-codex-and-ollama) for wrapper checks. Each finding carries a `finding_id` (`<identifier>@<path>`). The review lists blocker IDs, thread ID, PR, head SHA and answer file. The log records the result and `reviewed_at` in UTC. After `REQUEST_CHANGES` the author fixes or rejects each blocker with justification and refactors repeated defects.
- **R-10-18** `bin/pr-merge.sh <nr> <head-sha>` MUST check status, independent approval on the exact head, review trail, title, identity and permissions (the configured merger, `claude-bot` by default, verified via `GET /api/v1/user`, without instance or repository admin rights, outside `MCR_APPROVERS` and with a token distinct from `GITEA_TOKEN_CODEX`), then recheck the head immediately before merging. See [Merge](../00-way-of-working.md#merge), [the review prompt](../../.agents/codex/review-pr.md) and [script checks](../../docs/tooling.md#pull-request-and-merge).
- **R-10-21** `bin/release.sh <vX.Y.Z>` checks that local `main` equals `origin/main`, that no issue of the milestone other than the release issue is open, that `CHANGELOG.md` has a dated section for the version and that `docs/qa/<vX.Y.0>.md` exists; then it sets the annotated tag on `origin/main` and pushes it. `release.yml` does the rest (`docs/ci.md`).

## Local check chain

- **R-10-19** `bin/check/run.sh [--fast|--audit]` and one script `bin/check/<job>.sh` per CI job (`docs/ci.md`). Every script MUST check that its subject exists, otherwise print `SKIP <job>: <reason>` and exit 0; `run.sh` lists green, red and skipped. `make check` = `run.sh`; `make check-fast` = changed-file checks; `make check-audit` = network-dependent audits.
- **R-10-20** `make doctor` MUST check tools and capabilities and name the Homebrew command for anything missing: `php` 8.5 (extensions `gd` with WebP and AVIF, `pdo_sqlite`, `intl`, `mbstring`, `sodium`, `imap`), `composer`, `node` 24 and `npm`, `vips` (webp, jpeg, png, svg), `ffmpeg` and `ffprobe` (encoders `libx264`, `aac`), `gitleaks`, `jq`, `tea`, `git`; `symfony` and `smtp4dev` are `OPTIONAL`. Versions come from `.tool-versions`. Capabilities only Docker needs are not checked.
- **R-10-22** The repository has no Git hooks (#389). Developers run `make check` before the PR; CI is the gate. `make setup` sets no `core.hooksPath` and removes a value pointing to `.githooks`.

## Skills and conventions

- **R-10-24** Agent skills under `.agents/skills/` are derived from the rules of this repository so an agent can follow them without external sources; each stays at most 250 lines and cites the configuration file that enforces each rule.
- **R-10-25** The Docker convention is the skill `.agents/skills/docker/SKILL.md` (one Compose file per service, dev overlays, networks, health checks, read-only roots, secrets via env files, modes of `bin/docker-up.sh`).
- **R-10-26** The plan, docs, configuration, scripts and code comments never name a project outside the repository; where a reference carried a rule, the rule itself is stated. Files taken over from a reference source are listed in the PR under "Adopted files".

## Specifications

- Scripts under `bin/` are Bash 3.2 compatible with `set -u`; runtime dependencies are only `jq`, `curl`, `git`; check scripts and wrappers may call the tool dependencies of `docs/versions.md`. Tests live under `bin/tests/`.
- `.agents/ollama/<role>.md` (at most 40 lines) and `.agents/codex/<role>.md` hold the role prompts; `ai-log/README.md` documents the format; nothing is rewritten, corrections are new files.
- `.env.dist` holds `GITEA_TOKEN_CODEX=` (empty) immediately after `GITEA_USER`; `.env` is line-identical.

## Acceptance

- **AK-10-01** A client prompt in Claude Code produces one `…-adam-claude-code.md`; the end of the turn produces a `…-claude-code-adam.md` with an `answers` reference.
- **AK-10-02** An Agent tool call produces `subagent-prompt` and `subagent-answer` entries.
- **AK-10-03** `bin/ai-codex.sh review prompt.md plan/` produces a review file and log entries including a sub-agent call, without duplicates.
- **AK-10-04** `bin/ai-ollama.sh review-doc` returns an answer and two entries; it aborts on a 200 KB file and exits 2 with a hint when Ollama is stopped.
- **AK-10-05** `bin/ai-retro.sh 12` creates `docs/retro/12.md` and `bin/ai-log-stats.sh` shows the line.
- **AK-10-06** `bin/tests/run.sh` is green; `make check` reports the available jobs green and the rest as `SKIP`; `make doctor` reports all tools green.
- **AK-10-07** On a test PR verify formal publication under R-10-17, refusal on missing approval or a changed SHA and a single squash commit for a valid feature PR under R-10-18. See [script checks](../../docs/tooling.md#pull-request-and-merge) for the description checks.
- **AK-10-08** `bin/gitea-bootstrap.sh` reports all labels and milestones present; `make setup` leaves `core.hooksPath` unset.
- **AK-10-09** `bin/tests/release.test.sh` shows against a stubbed API that `bin/release.sh` aborts with an open issue, a missing or undated CHANGELOG section, a missing test definition or a diverging `main`, tags exactly `origin/main` otherwise, and that `--dry-run` tags nothing.
- **AK-10-10** The skills of R-10-24 and R-10-25 name the enforcing file per rule, and a search for names of external reference projects finds nothing.
