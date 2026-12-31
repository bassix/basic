# Tooling

This document describes the local tooling: one-time setup, Graphify, the agent log, the Codex and Ollama wrappers, PR merge, the check chain, release and environment variables. Versions are in `docs/versions.md`.

## Setup by the Human

One-time steps:

1. **Working identity `claude-bot`:** enter its token (`repository`, `issue`) as `GITEA_TOKEN` and `GITEA_TOKEN_CLAUDE` in `.env`, and the login of the human as `MCR_APPROVERS`. Keep no token of the human in `.env`. Check: `bin/pr-merge.sh --dry-run <nr> <sha>` reports `ok Merge identity claude-bot`.
2. **Gitea user `codex-bot`:** create it as a normal user, add it to the repository as collaborator with write permission, create a token with exactly the scopes `repository` and `issue`, enter it in `.env` as `GITEA_TOKEN_CODEX=`. `.env` is gitignored, `.env.dist` stays without values.
3. **Gitea CLI:** configure the hosting URL and a non-admin project token privately. Prefer the repository wrappers, which read `GITEA_URL` and keep tokens out of process arguments. Never paste a token into a command line.
4. **Local agent settings:** `bin/agent-setup.sh` creates missing `.claude/` and `.codex/` configuration from `.agents/templates/` and links the skills. Both directories are ignored; existing files and symlinks are kept. The only addition to an existing JSON hook file is the Graphify prompt hook (with a timestamped `.bak-` copy); symlinked or non-JSON files stay untouched. Afterwards it runs `bin/graphify.sh ensure`. Run it in each manual worktree (`make worktree` and the workbench do it automatically; `make setup` includes it and removes a stale `core.hooksPath`). There are no Git hooks: run `make check` before the PR. When pulling a change that stops tracking these directories, back up both local directories first, because Git may remove or reject unchanged formerly tracked files; restore missing files afterwards and run `bin/agent-setup.sh`.
5. **Check tools:** `make doctor` (it checks the tools and tokens of the software factory only when `GITEA_URL` or a Gitea token is set, and says so in one line); for every `MISSING` or `MISMATCH` line run the named Homebrew command until all are `OK`.
6. **Trust Codex hooks:** start `codex`, call `/hooks` and approve `.codex/hooks.json`. Trust applies only to the approved state and must be granted again after every change to that file (also after `bin/agent-setup.sh` added the Graphify hook); the agent reports this as H3.
7. **Claude Code hooks** are in `.claude/settings.json` and run in every session without further approval.

## Starter boundary

| File | Purpose |
|---|---|
| `.starter.json` | Machine-readable build-out and additive path globs; every other path belongs to the starter |
| `bin/starter-check.sh [--root <dir>]` | Checks committed, staged, unstaged and untracked paths against the starter commit `upstreamCommit` of `.starter.lock` (offline, from the build-out's own history); skips without `.starter.lock` |

CI runs it as the PR-only `Starter guard` step ([ci.md](ci.md)).

## Graphify code navigation

Optional local tool for every agent role (#508); entry point `bin/graphify.sh`, skill `.agents/skills/graphify/SKILL.md`. Leads pass bounded query results to workers without shell access.

```bash
bin/graphify.sh ensure                        # install if nothing is installed, build if missing or stale
bin/graphify.sh setup                         # explicit network install; uv and Python >=3.10
bin/graphify.sh build                         # local AST extraction, no LLM/API credentials
bin/graphify.sh query "ProblemJsonListener"    # symbols and source locations
bin/graphify.sh path "<symbol A>" "<symbol B>" # relationship hints
bin/graphify.sh status                        # checks only; fails for a missing/stale index
```

`setup` installs exactly `graphifyy==0.9.102` (two trailing `y`; the CLI is `graphify`) into `.cache/graphify/tool/` of the main copy, leaving global installations unchanged; it requires uv, which finds a Python >=3.10. Upstream `graphify install`, `update`, hook, watch or cloud commands are not used: their `graphify-out/` layout does not implement this checkout's freshness and input boundaries. Graphify is neither an application dependency nor a CI service. License and version: [versions.md](versions.md).

Every checkout has a current index (#517): `make graphify` (`bin/graphify.sh ensure`) installs if missing, builds if missing or stale, and fails when the build fails. It is mandatory after every clone, checkout and pull, and runs without Git hooks through:

- **Scripted checkouts:** `make setup`, `make worktree ARGS="<issue> <short-name>"`, `make sync`, `make tidy`, `bin/ai-codex.sh develop` and `review-pr`, `bin/agent-setup.sh`. `make setup` installs and builds it only when `.env` names a Gitea server with a token, and says so in one line otherwise. A failed build only warns; `BASIC_GRAPHIFY=0` skips it (tests).
- **Agent prompt hooks** (`.agents/templates/`) run `ensure --quiet --hook` before every Claude and Codex prompt. A stale index is rebuilt in the background (log `.cache/graphify/ensure.log`), a busy checkout is skipped, code whose build failed is not retried by the hook (`.cache/graphify/failed.json`), the hook never installs and never blocks the prompt.
- **Lookups** (`query`, `path`) rebuild a stale index themselves when the tool is installed and the cache is writable.

A manual `git checkout`, `switch`, `pull` or `worktree add` is followed by `make graphify`. The tool (about 240 MB) is installed into the main copy only (serialized by `install.lock`; complete installation marked `tool.ok`); linked worktrees use it and keep their own index. `ensure --root <checkout>` serves a checkout whose own files must not run: the tool is never taken from it and a checkout tracking files under `.cache/` is refused.

`build` copies tracked working-copy code from `backend/src`, `backend/tests`, `frontend/apps`, `frontend/libs`, `frontend/e2e`, `frontend/scripts`, `frontend/tools` and `bin` into a temporary snapshot (PHP, TS/TSX, JS/MJS/CJS, Python, shell). Hidden paths, symlinks, secrets, dependencies, uploads and generated directories are excluded; `.env`, `.accounts.json`, logs, documents and media are never inputs. Extraction uses `--code-only --no-cluster` with two workers and no LLM calls; the child gets an isolated HOME and no API credentials. Graph data stays under ignored `.cache/graphify/` and must not be published. Freshness compares checkout path, HEAD, tool version and content of tracked code; untracked code is absent until staged. Build and query are locked per checkout (retry up to two minutes).

Queries request about 1000 tokens and output is capped at 4000 characters. Use symbol names, then read the named source lines; use `rg` for literal text. A missing edge does not prove two components unrelated (framework wiring, Angular templates, dependency injection and dynamic PHP calls may be absent). Parser warnings are in `.cache/graphify/build.log`.

## Prompt Log

Format, names and rules: `ai-log/README.md`.

A new entry lies in the folder of its day, `ai-log/YYYY/MM/DD/<name>`; `README.md` and `ollama-crew.jsonl` stay at the top. The name is the identity: footers, reviews, markers and event ids name `ai-log/<name>` without the day folder. Every reader also finds an entry at the top of `ai-log/` (`journal_path` and `journal_list` in `bin/lib/journal.sh`, `bin/lib/journal_paths.py`, `mcr/server/log-directory.mjs`), so an older log keeps working. `bin/ai-log-sort.sh` shows what it would move into the day folders; `bin/ai-log-sort.sh --apply --backup <copy of ai-log>` moves only names the job `ai-log` accepts, after it compared every file with the backup by checksum; it never overwrites and compares number, size and checksum afterwards (manifests in `.cache/ai-log-sort/`). A file that is replaced while it moves goes back to the top; one that cannot go back stays in `ai-log/.receipt-staging/sort-*/`, and the run names it and ends non-zero. `ai-log` and `.cache` themselves may be links (a log folder on another volume); the rule is for what lies below them. A staged name that is not a log entry, or not a regular file, stays there in the same way. A folder of the logger or the sort (`.receipt-staging`, day folders, `.cache/ai-log`, `.cache/ai-log-sort`) that is a link, or not yours, is never written through; the sort and a receipt end with a message, and a receipt puts an entry for a linked day folder at the top. With a linked or unusable `.cache/ai-log` or `keys`, or a marker that is not a regular file holding an entry name, the log still writes the entry, without a marker and with a warning; the hooks then keep no turn counters or session notes. A symbolic link is never an entry: no reader opens or adopts one.

| Source | Writes | Events |
|---|---|---|
| Claude Code, hooks in `.claude/settings.json` | `bin/ai-log.sh claude-code <event>` | `UserPromptSubmit` → `prompt`, `Stop` → `answer`, `PreToolUse` (agent) → `subagent-prompt`, `SubagentStop` → `subagent-answer` |
| Codex interactive, hooks in `.codex/hooks.json` | `bin/ai-log.sh codex <event>` | `UserPromptSubmit`, `Stop`, `SubagentStop` |
| Codex via the wrapper | `bin/ai-codex.sh` | prompt, every agent message, delegations, last answer with `## History` |
| Ollama via the wrapper | `bin/ai-ollama.sh` | prompt and answer |

- Claude Code sub-agents are paired via `tool_use_id` (PreToolUse) and `toolUseId` in `agent-<id>.meta.json`; without a provable link the answer carries `mapping: unresolved`. Even an explicit prompt or turn ID can belong to the parent. It cannot distinguish submissions without a tool ID or unresolved replies without an agent ID. The hook records each such delivery separately, including retries. Untyped internal helper agents and inserted notifications already present as `subagent-answer` are not logged.
- Codex hooks fire under `codex exec` only after approval. The wrapper logs by itself and uses no bypass flag; the key `(agent, session, turn, event, seq)` prevents duplicates. Codex stores sub-agent assignments encrypted, so they are logged as "not available in plain text".
- Hooks, wrappers and GPU receipts publish through `bin/lib/journal-receipt.py` (Python 3). A process lock covers counters, pairing and publication. A marker names the intended entry before the writer links the complete file into place. A retry checks the header for the message key, including the turn, sequence and subagent. The check reads through the closing YAML fence even for long descriptions. Empty markers never block a retry. Old receipts can also prove their identity by session and event. Replaying a different kind of old entry without the key may log it again.
- For a regular prompt without a prompt ID or turn ID, the hook reserves the next turn before publication. An interruption can leave a gap in the numbering. A regular answer without an ID uses the last prompt only if its turn matches the counter. If the hook cannot reserve a turn or pair a regular answer safely, it records the message with a null turn and no marker.
- Several prompts to one Codex child can share a parent turn. The hook keeps that turn in the entry and records each prompt without a prompt ID or turn ID separately. Before publishing a new prompt, the hook records its intended filename and key. If the session cannot store the pairing, the hook reserves it in the shared keys directory under a digest of the session and child IDs. If both directories refuse the write, the hook reserves the pair under the same digest in the private log folder `ai-log/.receipt-staging/`. A pair there takes precedence over shared keys, and shared keys take precedence over the session, even after permissions recover. When no pairing location is writable, the hook logs the reply as unresolved and skips deduplication. A reply can use that pairing only when the file contains the matching prompt. Replaying a known prompt leaves the current pairing in place. With a prompt or turn ID, the hook distinguishes assignments by message text as well. Identical submissions to the same child with the same ID count as retries. Replies use the message text and the latest verified prompt filename so that two assignments can receive the same answer. Without a verified pairing, the hook records each child reply separately because the ID may belong to the parent.
- Before every write the rules in `bin/lib/journal.sh` replace values of secret keys from `.env` and the environment and known token patterns with `[REDACTED]` (`redacted: true`); the wrapper masks Codex's JSONL stream line by line. State lives under ignored `.cache/ai-log/` except for the emergency child pairing described above.
- If entry assembly, secret collection or masking fails, the journal reports the missing entry so the same event can be retried immediately. Claude and Codex withhold the verdict if the masked review text is unavailable or blank.

## Wrappers for Codex and Ollama

| Call | Purpose | Exit |
|---|---|---|
| `bin/ai-codex.sh review <prompt-file> [paths…]` | check documents, output file on stdout | 0, otherwise 1 |
| `bin/ai-codex.sh draft <prompt-file> [paths…]` | design alignment at the start of a step | 0, otherwise 1 |
| `bin/ai-codex.sh review-pr <nr>` | formal Gitea review as `codex-bot` | 0 APPROVED, 3 REQUEST_CHANGES, 4 H3, 1 error |
| `bin/ai-codex.sh develop <issue> <worktree> <prompt-file>` | Codex as developer in one worktree under `.cache/worktrees/`; prints changed paths; the lead commits and pushes | Codex exit code, otherwise 1 |
| `bin/ai-claude-review.sh review-pr <nr> <head-sha> <APPROVED\|REQUEST_CHANGES> <body-file>` | formal review as `claude-bot` for Codex-developed PRs | 0, 3, 4, 1 as above |
| `bin/ai-ollama.sh <role> <prompt-file> [file]` | small tasks (`review-doc`, `translate`, `commit-check`, `testdata`, `summarize-log`, `triage`) | 0, 1 error or too large, 2 unavailable or browser suite active |

For reviewer selection see [Roles](../plan/00-way-of-working.md#roles) and [routing](runbooks/agent-operations.md#review-independence-and-routing). Standard commands follow. Claude-developed PRs get `bin/ai-codex.sh review-pr`; Codex-developed PRs (Codex runs `develop`; the lead commits as `codex-bot` with trailer `Co-Authored-By: Codex <noreply@openai.com>` and pushes with `GITEA_TOKEN_CODEX`) get the Claude review: the agent reads `git diff origin/develop...<head>`, writes the review text with a `Blocker IDs:` line and posts it with `bin/ai-claude-review.sh`. `develop` has no network, no write access outside the worktree and no `GITEA_*` token, but a workspace-write sandbox can still read `.env` through the worktree link: the prompt forbids it, the journal redacts known secrets, and the lead reads the diff before committing. Development runs (`develop`, `draft`) lock their canonical worktree under `AI_CODEX_LOCK_ROOT` (default `<main copy>/.cache/codex-worktrees/<sha256-path>.lock`); two runs in one worktree wait, while different worktrees proceed independently. `AI_CODEX_LOCK_SLOTS` is an optional hardware safety ceiling (default 12, positive overrides allowed, 0 disables); the resource gate also checks native `codex exec` processes across projects before development starts. The per-main-copy capacity locks remain `.cache/codex.lock[.N]` (`AI_CODEX_LOCK` overrides the base); this is never a work-in-progress rule. Reviews retain one separate lane, `.cache/codex-review.lock` (`AI_CODEX_REVIEW_LOCK`), because temporary review worktrees would defeat review serialization. Dead PID owners are reclaimed with one log line; unknown owners are left intact. Python 3 advisory guards serialize acquisition and stale cleanup; persistent empty `*.guard` files hold no capacity and must not be deleted while wrappers run. `AI_CODEX_LOCK_HELD=1` is for a caller holding all required locks. Codex runs in its own process group; after every exit the wrapper ends the whole group (SIGTERM, then SIGKILL after `AI_CODEX_KILL_GRACE`) before releasing the lock (#474).

For formal rounds see [Definition of done](../plan/00-way-of-working.md#definition-of-done) and for verdicts see [the review prompt](../.agents/codex/review-pr.md).

1. Existing tool behaviour (`bin/ai-codex.sh:81–89,651–652,675–698`) — `review-pr` requires an issue reference, checks out the exact head and prefers the prompt and schema from `origin/<base>`. Each review fetch of a pull request head uses a temporary ref under `refs/reviews/<pr>/`. The wrapper checks it against the expected commit and removes it immediately, so another fetch cannot change the result.
2. Existing tool behaviour (`bin/lib/review-rounds.sh:4–5,28–71`, `bin/ai-codex.sh:760–769`) — the wrapper matches each publisher's counter comments to that publisher's submitted reviews across the issue's unmerged PRs, defaults to a ten-round safety limit and escalates a blocker ID repeated in three consecutive rounds.
3. Existing tool behaviour (`bin/review-independent.sh:131`) — the separate executor forbids tools, names only security and data loss as blockers and also directs rejection for insufficient evidence.
4. On a Codex error or timeout, or if the head changed during the review, no review is submitted.
5. The review names the Codex thread ID and the log file in `AI_LOG_DIR`.

`bin/ai-ollama.sh` works only against loopback with local models. It reads each model's `model_info.*.context_length` through `POST /api/show` on every call; one quarter of the context is reserved for the response, oversized input is rejected, not truncated (`--input-limit <role>` prints the byte budget; callers chunk through `bin/lib/ollama-helpers.sh`). Missing metadata returns exit 2.

## Local Ollama Server

`make ollama` (`bin/ollama.sh`) starts `ollama serve` in the background with the settings from `.env` (environment wins; `.env.dist` holds defaults).

| Command | What it does |
|---|---|
| `make ollama` | start; a server already answering, a foreign process on the port or the Ollama menu-bar app (which ignores these settings) is only reported |
| `make ollama ARGS=status` | version, process, bind address, loaded and installed models |
| `make ollama ARGS=logs` | follow `~/.ollama/logs/serve.log` (rotated above 10 MB at start) |
| `make ollama ARGS=pull` | pull the models of `OLLAMA_PULL_MODELS` not yet installed |
| `make ollama ARGS=stop` | stop the server started this way (pid file) or the `ollama serve` on the configured port |

A launchd-run server (for example `brew services start ollama`) uses its own settings and restarts at once; `make ollama` names it and does not stop it. Run `brew services stop ollama` once, then `make ollama`.

| Setting | Default | Meaning |
|---|---|---|
| `OLLAMA_HOST` | `127.0.0.1:11434` | bind address; `0.0.0.0:11434` serves the network **without authentication**, only on a trusted network |
| `OLLAMA_NO_CLOUD` | `1` | no cloud models, no web search |
| `OLLAMA_CONTEXT_LENGTH` | `32768` | server default |
| `OLLAMA_BASE_URL` | `http://localhost:11434` | helper API, loopback only |
| `OLLAMA_MODEL` | `gemma4:12b` | default for `translate`, `testdata`, `commit-check`, `summarize-log`, `triage` |
| `OLLAMA_MODEL_REVIEW_DOC` | `qwen3-coder-next:q4_K_M` | opt-in document review model |
| `OLLAMA_KEEP_ALIVE` | `5m` | sent by helper requests |
| `OLLAMA_FLASH_ATTENTION`, `OLLAMA_KV_CACHE_TYPE` | `1`, `q8_0` | roughly halve K/V cache memory |
| `OLLAMA_MODELS` | empty | model directory; empty keeps `~/.ollama/models` |
| `OLLAMA_PULL_MODELS` | `gemma4:12b qwen3-coder-next:q4_K_M qwen2.5vl:7b` | models for `pull` |

The wrapper refuses calls with exit 2 while a Playwright/e2e process is active; stop resident models before browser tests (`make ollama ARGS=stop`). Exit 2 leaves translations unchanged, leaves triage to the delegate and uses the CI text fallback. `summarize-log` and `triage` require `.agents/ollama/summarize-log.md` and `.agents/ollama/triage.md`; a missing file prints `System prompt missing` and callers degrade. [Local model reference](ai/local-llm-models.json) is unverified and read by no tool.

### Local-model workbench (#946)

For local model responsibilities see [Roles](../plan/00-way-of-working.md#roles). All four tools take the machine-wide lock `.cache/ollama.lock` (a `mkdir` lock in the main copy; `AI_OLLAMA_LOCK_WAIT` s, default 2400, then exit 2; `AI_OLLAMA_LOCK_HELD=1` for a holder), unload their model with `keep_alive: 0` at the end (a large coding model and an image model rarely fit into memory together), talk to loopback Ollama only, send no secrets and write only inside the repository.

| Call | What it does |
|---|---|
| `bin/ai-ollama.sh translate-set [--overwrite] <…/en/file.json> [de,pl,…]` | one `translate` call per locale into the sibling `<lang>/` directory; accepted only with valid JSON, the same key set, no empty value and the same `{{x}}`/`{x}` placeholders; one retry with problems fed back, otherwise that locale stays untouched (exit 1); existing files are kept |
| `bin/ai-images [--list] [--force NAME…] [--all] [--dry-run] [--backend mflux\|ollama] [--format webp\|jpeg] [--quality Q] [--max-bytes N]` | renders `fixtures/demo/images/plan.json` (`{"images": [{"name", "subject", "width", "height"}]}`) with the brief's `## STYLE SUFFIX` and `## NEGATIVE PROMPT` blocks into `<name>.webp` (or `.jpg`; below 2 MB by default); usable files are skipped; resident Ollama models are unloaded first (`--keep-models` skips). Backend `mflux` (default, `AI_IMAGES_BACKEND`) runs `.cache/mflux/.venv/bin/mflux-generate-z-image-turbo -q 8 --steps 9` (`AI_MFLUX_BIN` overrides; about 67 s and 26 GB per image) because Ollama 0.40 refuses image models; `--backend ollama` keeps the `x/z-image-turbo` path. Next to each image `<name>.<ext>.json` records prompt, seed, size, model, backend, tool version, format, quality and byte limit |
| `bin/ai-demo.py --plan fixtures/demo/<set>/plan.json [--validate-only]` | the pages and posts of a data set (#941): one prompt per item and language to `gemma4:12b`, validated (length, no URL, no date, only the set's e-mail address), written to `fixtures/demo/<set>/content/<id>.<locale>.md`; texts are cached in `.cache/demo/<set>/` |
| `bin/demo.sh --set NAME [--overwrite]` | loads a demo set (`make demo`) and ensures the role accounts; see [operations](operations.md#load-a-demo-set) |
| `bin/ensure-role-accounts.sh --environment ENV [--stack NAME] [--repair]` | one active account per role in a non-production environment, registered in `.accounts.json` (`make accounts`); the stack is `--stack`, `DEPLOY_STACK_<ENV>` or `<APP_NAME>-<env>`, never a default; run from the main checkout against dev or stage with `DOCKER_HOST=ssh://user@host:22 bin/ensure-role-accounts.sh --environment dev` |
| `bin/ai-demo.py [--set NAME] [--posts N] [--validate-only]` | one prompt per blog post to `gemma4:12b` through `bin/ai-ollama.sh testdata`, validated in plain Python (all locales, kebab slugs, known category and image keys, no dates, URLs or real-looking addresses), one retry; writes `fixtures/demo/<set>/blog.yaml` and `blog/NN-<slug>.<locale>.md`; sections cached in `.cache/demo/<set>/` |
| `bin/ai-crew.py <issue> <task.md>` | one qwen3-coder-next agent (tools `read_file`, `write_file`, `edit_file`) in `.cache/worktrees/ollama-<issue>` for tasks up to 3 SP and 5 files (format of `task.md` in the script header); runs `make check-fast` plus the named test, at most 3 rounds of 40 failure lines, a repeated failure or 20 minutes stop it; green gives an unpushed `ollama-bot` commit plus `.cache/ollama-crew/<issue>/result.md` and `diff.patch` for Claude's review, stuck gives no commit; each run appends a metrics line to `ai-log/ollama-crew.jsonl` |

`bin/ai-crew.py` re-executes itself with `.cache/crewai/.venv` (Python 3.13, CrewAI 1.15) with telemetry off. The gate runs with a scrubbed environment (PATH, locale and a temporary HOME; `AI_CREW_REAL_HOME=1` accepts the risk). A task whose `## Files` names `Makefile`, `bin/check/*`, `bin/lib/*`, `.env*` or `.accounts*` is refused, the same (case-insensitive, also for the resolved target) for every write and before `git add`; a path with a symlink component is refused (these paths may be read-only under `## Context`). A checkout without a change is never green; a gate timeout or coder crash still ends in `result.md`, the metrics line and exit 3 (#951). Below about 50% first-try green over the first 10 tasks, the investment stops. Every run writes the ai-log pair with a `tokens:` block (`bin/lib/ollama-journal.sh`). Self-tests: `bin/tests/run.sh translate-set ai-images ai-demo ai-crew`.

### Advisory helper commands

- `bin/i18n-fill.sh` finds string keys missing or equal to English in `frontend/libs/*/i18n/{de,pl,fr,es,nl,it}/*.json`, calls `translate` per value, preserves existing translations, verifies `{{placeholders}}` and stages all output before writing. Review the diff; the i18n completeness check stays the gate.
- `bin/ci-why.sh <pr|sha>` is the first diagnostic on a red CI: it resolves the PR head, finds the newest Actions run, fetches failed job logs with read-only `gitea_api` GET requests (needs the normal `GITEA_URL`, `GITEA_OWNER`, `GITEA_REPO`, `GITEA_TOKEN` settings) and calls `summarize-log`; output is capped at ten lines, with a redacted grep/tail fallback.
- `bin/ollama-triage.sh <comment-file|->` returns `yes` or `no` plus one line for stakeholder attention or a needed decision; large comments are chunked, any `yes` wins, invalid output is discarded; it posts nothing.
- Synthetic fixture text: call `testdata` once per language (`en de pl fr es nl it`) with small prompts into ignored `.cache/testdata/`, and review all drafts before copying them into fixtures.

Self-tests: `bin/tests/run.sh ai-ollama i18n-fill ci-why ollama-triage` (stubbed); server lifecycle: `bin/tests/ollama.test.sh`.

## Pull Request and Merge

Template: `.gitea/PULL_REQUEST_TEMPLATE.md`. For review criteria see [the review prompt](../.agents/codex/review-pr.md).

Existing tool behaviour (`bin/pr-merge.sh:146–230`) — the script checks the issue reference, existing `AI-Log` footer file and Conventional Commit title (72 characters maximum, scope required for `feat`, `fix`, `refactor` and `test`) and requires `## Evidence` with evidence and result per applicable issue and pinned plan AK, plus `## Security` with nonempty `### Threats` and `### Countermeasures` and a populated `Security-R | Test | Evidence` table where every row needs a valid identifier and `n/a because <reason>` can replace only the test and evidence.

Existing tool behaviour (`bin/pr-merge.sh:407–427`) — after rechecking the target and head, posting the SHA-bound merge and verifying the result, the script calls `bin/sync.sh` for the base. After a merge into `develop` it attempts `bin/git-tidy.sh` even if sync fails; after a merge into `main` it only reminds of `make tidy`, because the tag is due (#3068).

Existing tool behaviour (`bin/pr-merge.sh:117–141,233–280,283–318`) — the script merges only an open, unmerged PR to `develop` or `main` whose head equals the expected SHA and has no conflict; requires the merge token to belong to `MERGE_LOGIN` (default `claude-bot`), not to be an administrator or an approver from `MCR_APPROVERS` and to differ from `GITEA_TOKEN_CODEX`; when branch protection of `main` lists required contexts it requires exactly those to be `success` on the exact head, otherwise every reported status must be `success` (stage 2 expects the protection to list contexts); decides the reviewer from authorship (`claude-bot` for Codex-authored work, otherwise `codex-bot`), refuses a PR with work of both models, and requires that reviewer's latest review to be an undismissed `APPROVED` on the exact head.

Existing tool behaviour (`bin/pr-automerge.sh:26–27,43–59,71–75`) — the script accepts only an open, conflict-free `feature/` or `fix/` PR (or a `chore/<issue>-backmerge-v*` PR) to `develop`; refuses while a pending review owns the head or an independent review of the issue runs; for a verified back-merge (`:49–55`) it requires no `REQUEST_CHANGES` and only prints a note when no approval exists, since Gitea still requires one; for every other PR it requires an approval on the exact head that is not by the author or an unverified independent execution, and no `REQUEST_CHANGES`; for an MCR change also the designated approver; requires the exact-head status to be `success`, where a skipped context is accepted only if `.agents/codex/ci-contexts.txt` on `origin/develop` does not require it; rechecks head, base and conflict state before it requests the merge.

Existing tool behaviour (`bin/ai-codex.sh:7–9,656,754`, `bin/ai-claude-review.sh:9,55,71`, `bin/lib/review-authors.sh:224–239`) — a review wrapper refuses a PR that the reviewing model opened or has commits in: `bin/ai-codex.sh review-pr` refuses Codex-authored work, `bin/ai-claude-review.sh review-pr` Claude-authored work, with exit 5. Exceptions: verified back-merges and starter updates are judged by their verified evidence instead of the opener. Verified releases into `main` count the opener and every commit after the cut. Inherited commits do not determine the reviewer. A primary review that the dispatcher starts for the control room (`AI_REVIEW_DISPATCH=1`, `AI_REVIEW_MCR=1`, `codex-bot`, no fallback) is exempt from the guard (`bin/lib/review-authors.sh:230–234`). `bin/review-independent.sh:174–175` refuses to publish as the PR's own author.

Existing tool behaviour, routes with an instruction of their own about what blocks (aligned with the review prompt by #2313; until then the review prompt `.agents/codex/review-pr.md` is the one home only for documents and for `bin/ai-codex.sh review-pr`, which loads it from the base branch at `:684`): `bin/review-independent.sh:132` gives its reviewer a hard-coded instruction (security and data loss prevent approval; insufficient evidence is rejected) and does not load the prompt; `bin/lib/claude-review.md:4–6` (read by `bin/review-dispatch.sh:100`) says only security and data-loss blockers prevent approval (#576) and that pending CI does not prevent approval; `bin/lib/local-pr-review.py:33–37` (the advisory local comparison) asks for security and data-loss blockers only. `bin/ai-codex.sh review-pr` hands its reviewer the title, base, head SHA, issue, round, description, issue text, diff and CI facts, not the PR's creation date.

For scheduled merges see [Merge](../plan/00-way-of-working.md#merge). For cleanup preview use `make tidy ARGS=--dry-run`.

## Check Chain

Local checks follow affected files (#627): both targets select committed changes since the merge-base with `origin/develop` plus staged, unstaged and untracked files; renames and deletions select their areas; a missing merge-base is an error; untouched areas print one `SKIP` line.

| Command | Content |
|---|---|
| `make check` | `bin/check/run.sh`: full jobs of touched areas, before the PR; summary green, red, skipped |
| `make check-fast` | affected-file checks in seconds (about 30 s on a warm cache); no shell self-tests |
| `make check-all` | everything once, including licenses, frontend build, e2e and visual; releases and on demand; no file filter |
| `make check-audit` | network-dependent audits |
| `make doctor` | tools, capabilities and required configuration |

Fast checks scan selected files for secrets; run `bash -n` and, when on PATH, shellcheck on changed shell files (missing shellcheck prints a note); run cached PHP-CS-Fixer and PHPStan on changed PHP; run ESLint, Biome, Stylelint, Prettier and Jest `--findRelatedTests` on changed frontend files; and lint changed Markdown with offline links. The fast path uses CI's ESLint configuration, type information and cache; `tokens:build` runs first, and missing ignored generated files are the usual cause of a local-only lint difference. For `make check`, shell self-tests map `bin/X.sh` to `bin/tests/X.test.sh`. Selecting `backup` also selects `backup-retention`. Each suite runs once even when several changed files select it. Changes to `bin/lib/*` run all suites. CI calls the job scripts directly.

The jobs: `scripts` (syntax under Bash 3.2 and `bin/tests/run.sh`), `docs-lint` (markdownlint-cli2 with `.markdownlint-cli2.jsonc` and lychee offline; absolute paths into home directories are evidence references, not repository links), `secret-scan` (gitleaks over history, staged, changed and unversioned files; rules in `.gitleaks.toml`, confirmed false positives in `.gitleaksignore`), `ai-log` (name pattern and footer).

## Retrospective and Metrics

- `bin/ai-retro.sh [--fresh] <issue>` creates `docs/retro/<issue>.md` from `docs/retro/_template.md` with figures from `ai-log/`; it never overwrites.
- `bin/ai-log-stats.sh [--since <date>] [--no-gitea] [--fresh]` shows prompts, sessions, reviews, rounds, tokens and retrospective per issue.

Both commands use Node.js and the same AWK parser. They read today, yesterday and files at the top on every run. They skip entries with an interrupted or unclosed YAML header. For earlier days they keep only report fields from the header and file name in `.cache/ai-log-stats/`. A changed folder stamp, count or set of names invalidates the day. After editing an old file in place, use `--fresh` to rebuild from the log. Missing or damaged files are rebuilt automatically.

The control room sets `AI_LOG_STATS_ROOT` to its checked working directory so its copy stays under `TMPDIR`. The report runs without the store if the root, `.cache` or `ai-log-stats` is a link, belongs to another user or allows group or other users to write, or if the store is unavailable.

## Gitea and Release

The Git and Gitea setup (identities, branch protection, runners, review and merge flow) is in [setup/git-gitea.md](setup/git-gitea.md).

- `bin/gitea-bootstrap.sh` creates labels and milestones idempotently, compares repository settings (changed only with `--apply`) and reads branch protection. Writing protection needs `--protection <stage> --decision <issue>`, the project repository-settings token in `GITEA_BOT_TOKEN` exported explicitly by the PO session or human (environment only), a closed `type:decision` issue and a terminal confirmation. For one release the legacy `GITEA_ADMIN_TOKEN` is a fallback with a warning; review-token reuse is refused for both. Rename the `.env` key and use the project bot token from DevOps ([upgrade instructions](../UPGRADING.md#project-gitea-token-1989)).
- `bin/release-prepare.sh <vX.Y.0> [--run <id>] [--goal "<text>"] [--dry-run]` prepares the release branch at the newest commit of `develop` with a green full run ([release.md](release.md#the-cut), #2611): changelog, upgrade notes, release table, draft of the test definition and text of the pull request. It commits, pushes and opens nothing.
- `bin/changelog-assemble.sh <vX.Y.Z> [--date YYYY-MM-DD] [--dry-run]` assembles the changelog fragments of `changelog.d/` into the dated `CHANGELOG.md` section at the release cut (#1075), with a generated line "This release changes build-out paths" when the release touches any (#1089). It also prepends any `upgrading.d/` notes to `UPGRADING.md` and rebuilds the extension and API indexes. `bin/check/changelog-fragment.sh` warns about missing fragments, missing upgrade instructions or direct edits to either history.
- `bin/release.sh <vX.Y.Z> [--dry-run]` is the whole release for the Product Owner ([release.md](release.md)). It checks that local `main` equals `origin/main`, that apart from the release issue "Release vX.Y.0" no issue of the milestone is open, that `CHANGELOG.md` has the dated heading `## [X.Y.Z] - YYYY-MM-DD` that `docs/qa/vX.Y.0.md` exists and, for minor releases, that the `plan/README.md` release table already marks `vX.Y.0` released, then pushes the annotated tag `vX.Y.Z`; `release.yml` does the rest. `--dry-run` prints the git commands.

## Environment Variables

In `.env` or the environment; never versioned, never printed.

| Variable | Where | Purpose |
|---|---|---|
| `GITEA_TOKEN` | `.env` | token of `claude-bot`: issues, PRs, merge; never a token of the human |
| `GITEA_TOKEN_CODEX` | `.env` | reviews and round counters (`review-pr`); push and PR of Codex-developed work |
| `GITEA_BOT_TOKEN` | `.env`; PO session or human exports it for bootstrap | `basic-bot`, repository admin on this project only; scopes `write:repository`, `read:organization`, `read:user`; Codex and sub-agents MUST NOT receive or use it |
| `NATIVE_PUBLIC_PORT`, `NATIVE_ADMIN_PORT`, `NATIVE_MAILER_WEB_PORT`, `NATIVE_MAILER_SMTP_PORT`, `NATIVE_MAILER_IMAP_PORT` | `.env` (optional) | ports of `make dev-native` (defaults 10252, 10253, 10250, 10251, 10254); the Docker dev stack keeps `PUBLIC_DEV_PORT`, `ADMIN_DEV_PORT`, `MAILER_*_PORT`, so both run together. `bin/check/e2e.sh` tests the native stack by default (`E2E_BASE_URL`, `E2E_MAILER_URL` override) |
| `MCR_APPROVERS` | environment or `.env` | stakeholder logins: waiting times in the control room and `bin/ai-log-stats.sh` count their comments; `bin/pr-merge.sh` refuses their tokens |
| `MCR_PROBE_HOST`, `MCR_PROBE_MODE` | `.env` | MCR health probes: host (Docker service: `host.docker.internal`) and `native` (default) or `docker` mode; missing service-link configuration appears as unknown, never a guessed address |
| `DOZZLE_URL`, `OPEN_WEBUI_URL` | `.env` | optional link tiles of the Services page (http:// or https://) |
| `AI_ISSUE`, `AI_LOG_PEER` | environment | issue number if the branch carries none; counterpart in the log (default `adam` for hooks, `claude-code` for wrappers) |
| `AI_CODEX_TIMEOUT`, `AI_CODEX_DEVELOP_TIMEOUT`, `AI_CODEX_LOCK_WAIT`, `AI_CODEX_LOCK_POLL` | environment | Codex timeout (1800 s), `develop` limit (3600 s), wait per lock (2400 s), poll (30 s) |
| `AI_CODEX_EFFORT` | environment | Reasoning effort for `codex exec`, passed as `-c model_reasoning_effort=<value>`; unset or empty keeps the Codex configuration |
| `AI_CODEX_LOCK_ROOT`, `AI_CODEX_LOCK`, `AI_CODEX_LOCK_SLOTS`, `AI_CODEX_REVIEW_LOCK` | environment | worktree lock directory (`<main copy>/.cache/codex-worktrees`), hardware capacity base (`<main copy>/.cache/codex.lock`), emergency capacity and machine-wide native process ceiling (12; any positive override; 0 disables), separate review lane (`<main copy>/.cache/codex-review.lock`); not work-in-progress limits |
| `RESOURCE_GATE_LOAD_PER_CORE`, `RESOURCE_GATE_MIN_MEMORY_GB`, `RESOURCE_GATE_MIN_DISK_GB` | environment | Shared resource thresholds (1.5 load/core, 8 GiB available RAM, 50 GiB free disk); macOS pressure must be normal and swap-outs stable |
| `RESOURCE_GATE_MAX_WAIT`, `RESOURCE_GATE_POLL`, `RESOURCE_GATE_SWAP_SAMPLE` | environment | Admission deadline (1800 s), wait polling (10 s), initial swap sampling (1 s); threshold and probe details: [resource admission runbook](runbooks/agent-operations.md) |
| `RESOURCE_GATE_WORKTREES_WARN` | environment | Warn at 40 repository worktrees and offer `make tidy`; 0 disables; Claude sub-agent emergency ceiling 8 is an overridable PO orchestration rule |
| `AI_CODEX_LOCK_HELD` | environment | `1` skips acquisition and release only when the caller holds all required locks |
| `AI_CODEX_WORK` | environment | wrapper working directory (default `.cache/ai-codex`); masked files, deleted after success |
| `OLLAMA_BASE_URL`, `OLLAMA_MODEL`, `OLLAMA_MODEL_REVIEW_DOC` | `.env` or environment | local Ollama (see above) |
| `DEPLOY_BASSLAB_HOST`, `_USER`, `_PORT`, `_PATH_DEV`, `_URL_DEV`, `_KEEP` | `.env` or environment | manual `bin/deploy.sh dev` ([cd.md](cd.md)); stage is deployed by `release.yml` only, with Gitea variables |

Instance administration (other repositories, users, organisations and global runners) belongs to DevOps.
The PO session or human may use the project token for repository settings; Codex and sub-agents MUST NOT receive or use it.
Agents never use the legacy instance admin token.
