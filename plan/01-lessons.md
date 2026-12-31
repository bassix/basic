# Lessons learned

Lessons from this project that still apply, one line each; MCR reads the table below (date and source). Older lessons live in Git history.

## From this project

| Date | Source | Lesson |
|---|---|---|
| 2026-12-16 | #720, #499/25037, #1626 | Superseded admin override and fallback instructions and older wrappers led to different assumptions across lanes. See [agent operations](../docs/runbooks/agent-operations.md) for current procedures. |
| 2026-11-27 | #1883 | Overlapping deployment and CI overloaded the Git server with fetches. Shared retry timing and repeated base fetches amplified the peak. API scope selection reduced ordinary PR Git operations from at least 35 to 20. |
| 2026-11-25 | #1741 | Full clones per job overloaded the Git server and the runners. Shallow checkouts reduced load. |
| 2026-11-13 | #1057, #1067, #1241 | The smoke run took about 3.5 minutes warm and 6–8 minutes cold. Setup costs justified measuring cache misses and using prebuilt job images. |
| 2026-11-12 | #1057 | Release checks caught contact card, admin line length and MariaDB collation defects outside ordinary PR coverage. |
| 2026-10-25 | Repository figures (`plan/00-way-of-working.md`, section Lesson) | Process grows with every rule that is individually justifiable; only the product justifies process. Measure progress in visible features, see [package sizing](00-way-of-working.md#size-of-issues-and-pull-requests-infrastructure) |
| 2026-10-25 | PR #4 and PR #14, 7 and 8 rounds respectively | Repeated findings exposed the cost of patching the same defect. See [Definition of done](00-way-of-working.md#definition-of-done). |
| 2026-10-25 | Log `ai-log/` in the repository | Logs do not belong in the product repository; Git history tells the product, not the process |
| 2026-10-25 | `docs/retro/2.md`, PR #4 rounds 1 to 7 | Build checks over text from humans or models (approvals, revocations, secrets) fail-closed as an allowlist from the start. See [risk packages](00-way-of-working.md#definition-of-done) |
| 2026-10-24 | `docs/retro/7.md`, Agent log | Independence depends on role and session, not on the agent; word rules accordingly |
| 2026-10-24 | Client | Transparency about visitors and client errors belongs in the first admin release, but cookieless, aggregated and with cleanup periods, no analytics clone |
| 2026-10-24 | `docs/audit/2026-10-24-users-invitations-permissions/report.md` | Multi-user capability belongs in the first admin release; permissions are actions per profile, not login; status and security version instead of a Boolean |
| 2026-10-24 | Client | After security and design, Communication is the third sacred part: accounts in the admin area, sent copy, outbox with state chain, bounce reconciliation, no tracking pixel but honest evidence and delivery confirmation |
| 2026-10-24 | `docs/audit/2026-10-24-operator-mail-abuse/report.md` (Codex audit, 21 identifiers) | A security audit with a threat model is its own step before every release with a public entry point; checks observe side effects (records, send intents, sessions), not status codes; defaults are safe (confirmation off) |
| 2026-10-24 | Agent log | A concept is only mature after a review by a second strong model with source references; our own "matters of course" are the most expensive errors |
| 2026-10-24 | Claude Code session, look at an earlier prototype | No second orchestrator next to the main agent; control only via hooks, wrappers, Gitea |
| 2026-10-24 | Planning version 2, scope up to v1.0.0 | The plan fixes only what is expensive to change; the step decides the rest at the start in the design alignment; scope per release verifiable and small |
| 2026-10-24 | Agent log | Never adopt Ollama findings unchecked; but misreadings reliably show **where a text is ambiguous** and are therefore valuable as a comprehensibility check |
| 2026-10-24 | Claude Code session, review run | Wrappers close stdin (`< /dev/null`) and set a time limit |
| 2026-10-24 | Agent log | A plan needs the review of a second strong model **before** implementation; effort ~25 min of Codex versus days of rework |
| 2026-10-24 | Agent log | Have technical details that I only "know" checked by Codex with a source reference before they are written down |
