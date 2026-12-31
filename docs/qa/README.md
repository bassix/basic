# QA: Test Definitions

A test definition `docs/qa/vX.Y.0.md` is the script of the QA sub-agent for the release `vX.Y.0` and its patch releases. After `release.yml` has rolled the tag out to stage (`docs/release.md`), the sub-agent works through it on stage and reports. There are no result journals and no checklist for the human: a finding becomes an issue (fixed on `develop`, shipped as the next patch tag), and the stakeholder sees the result in the sprint review (`plan/00-way-of-working.md`, section Release).

`bin/release.sh` refuses a release without the test definition of its milestone. The file reaches `main` only through a pull request with an approve from `codex-bot`, so whoever is tested does not change the rules.

Released QA documents keep the Stage address used for their run.

Rules:

- A test definition lets a person accept the release alone. It has four parts: **where things are in the code** (a table per area with address, frontend, backend and tests), **interface acceptance** on stage (screenshots at 390 px and 1440 px, light and dark scheme), **API acceptance** with the collection `docs/api/http/` (one `.http` file per endpoint, run with `bin/http-check.sh`), and the automated evidence per acceptance criterion (AK).
- Interface acceptance starts where a person starts: at the start page, by clicking. A case fails when its page can only be reached by typing the address (AK-32-09, lesson of 2026-11-01).
- Automated evidence is cited with the CI job or test name and is not repeated by hand. Every mandatory AK of the release has an entry; Codex checks completeness in the pull request.
- Test cases carry consecutive identifiers `T-NN` per test definition; an identifier is never reassigned, a removed case leaves a gap.
- Patch releases `vX.Y.Z` use the test definition `vX.Y.0.md`; the sub-agent runs the affected cases and the "Regression" list.
- Credentials never belong in a test definition, an issue or a screenshot. Stage runs the demo data (`app:seed`, later the demo fixtures); no real person or address appears.

## Template `docs/qa/vX.Y.0.md`

```markdown
# Test Definition vX.Y.0 · <Name of the stage>

Release issue: #<n> · Environment: stage `https://…` (DOCKER_MODE=staging)

## Part A · Where Things Are in the Code

| Area | Address | Frontend | Backend | Tests |
|---|---|---|---|---|

## Part B · Interface Acceptance on Stage

Preparation: current Chromium, 390 px and 1440 px, light and dark scheme; every case starts at the start page.

### T-10 · <Title>  (AK-21-01)

- Steps: <what to open and do>
- Expected: <concrete, observable result>
- Evidence: screenshot | console output

## Part C · API Acceptance

`bin/http-check.sh stage` runs the [HTTP collection](../api/http/README.md) and reports counts and passed/failed case names grouped by `[smoke]`, `[write]`, `[negative]`, `[budget]` and `[replay]`. For one group, run its named request sections in PhpStorm after the prerequisites in that guide; complete each write/replay chain. Per endpoint: `| Endpoint | File | What the file proves |`.

Writes require an exact success status and GET read-back, then restore and GET-check the original mutable value. Runs create QA accounts/mails and a contact request (deleted by the cleanup chain); account lifecycle changes are retained. Only the explicit `[budget]` probes accept 429. Negative cases require their exact refusal and problem type/code; replay requires 410 `link_invalid`, a fresh link/form and free IP budget, and runs before budget probes. Empty results or failed cases fail the runner.

## Regression (Patch Releases)

- T-10, T-11 (smoke test: home page, health)

## Automated Evidence (Do Not Repeat)

| AK | Evidence |
|---|---|
| AK-14-01 | CI jobs `backend-quality`, `frontend-quality` green for the merged pull request |
```
